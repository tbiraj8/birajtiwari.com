import { Drive } from './drive';

export interface UploadResult {
  path: string;
  status: 'queued' | 'checking' | 'uploading' | 'finishing' | 'uploaded' | 'skipped' | 'failed' | 'cancelled';
  detail: string;
}

export interface Transfer extends UploadResult {
  file: File;
  percent: number;
  speed?: number;
  seconds?: number;
}

export interface ReportPage {
  parts: { batch: string; rows: UploadResult[] }[];
  cursor?: string;
}

const chunkSize = 16 * 1024 * 1024;

interface Receipt {
  done?: number[];
  id: string;
  url: string;
  name?: string;
  compare?: boolean;
  skipped?: boolean;
}

export function summary(rows: UploadResult[]) {
  const counts = { uploaded: 0, skipped: 0, failed: 0, cancelled: 0 };
  let done = 0;
  for (const { status } of rows) {
    if (status === 'uploaded' || status === 'skipped' || status === 'failed' || status === 'cancelled') {
      counts[status]++;
      done++;
    }
  }
  return { ...counts, done, total: rows.length };
}

async function checksum(file: File, signal: AbortSignal) {
  // S3 checks each chunk. Keep the whole-file digest for matching older uploads.
  const { md5 } = await import('@noble/hashes/legacy');
  const { bytesToHex } = await import('@noble/hashes/utils');
  const hash = md5.create();
  const parts: string[] = [];
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    signal.throwIfAborted();
    const bytes = new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer());
    hash.update(bytes);
    if (file.size > chunkSize) parts.push(bytesToHex(md5(bytes)));
  }
  return { digest: bytesToHex(hash.digest()), parts: parts.length ? parts : undefined };
}

function put(url: string, row: Transfer, signal: AbortSignal, blob: Blob = row.file, completed = 0, checksum?: string) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    const cancel = () => request.abort();
    request.open('PUT', url);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    if (checksum) request.setRequestHeader('Content-MD5', checksum);
    else request.setRequestHeader('If-None-Match', '*');
    const start = performance.now();
    request.upload.onprogress = e => {
      row.percent = Math.floor((completed + e.loaded) / Math.max(row.file.size, 1) * 100);
      const elapsed = (performance.now() - start) / 1000;
      if (elapsed > .3 && e.loaded) {
        row.speed = e.loaded / elapsed;
        row.seconds = Math.ceil((row.file.size - completed - e.loaded) / row.speed);
      }
    };
    request.onloadend = () => {
      signal.removeEventListener('abort', cancel);
      if (request.status === 200) resolve();
      else reject(signal.aborted ? signal.reason : request.status === 0 || request.status === 429 || request.status >= 500
        ? new Interrupted('Transfer interrupted. Retry this file.') : new Error('Upload rejected. Retry this file.'));
    };
    signal.addEventListener('abort', cancel);
    request.send(blob);
  });
}

class Interrupted extends Error {}

export class UploadBatch {
  private paused = new Map<Transfer, () => void>();
  isPaused(row: Transfer) { return this.paused.has(row); }

  togglePause(row: Transfer) {
    const resume = this.paused.get(row);
    if (resume) {
      this.paused.delete(row);
      resume();
    } else if (!this.signal.aborted && ['queued','checking','uploading'].includes(row.status)) {
      this.paused.set(row, () => {});
    }
  }

  private async checkpoint(row: Transfer) {
    this.signal.throwIfAborted();
    while (this.isPaused(row)) {
      await new Promise<void>(resolve => {
        const wake = () => {
          this.signal.removeEventListener('abort', wake);
          resolve();
        };
        this.paused.set(row, wake);
        this.signal.addEventListener('abort', wake, {once:true});
      });
      this.signal.throwIfAborted();
    }
  }


  readonly rows: Transfer[];
  readonly id = Date.now() + '-' + crypto.randomUUID();
  readonly cancel = new AbortController();
  private readonly folders = new Map<string, Promise<string>>();
  private readonly signal: AbortSignal;
  private readonly session: AbortSignal;
  private metadata = Promise.resolve();
  running = true;
  warning = '';

  constructor(private drive: Drive, files: File[], readonly root: string, readonly parallel = 4) {
    this.session = drive.signal;
    this.signal = AbortSignal.any([this.session, this.cancel.signal]);
    this.rows = files.map(file => ({
      path: file.webkitRelativePath || file.name, file, status: 'queued', percent: 0, detail: ''
    }));
  }

  // The catalog uses optimistic revisions. Order only its writes, leaving the
  // much larger S3 transfers free to run concurrently.
  private write<T>(action: string, fields: object): Promise<T> {
    const result = this.metadata.then(() => {
      this.session.throwIfAborted();
      if (action !== 'complete') this.signal.throwIfAborted();
      return this.drive.call<T>(action, fields);
    });
    this.metadata = result.then(() => undefined, () => undefined);
    return result;
  }

  private folder(parent: string, name: string) {
    const key = parent + '/' + name;
    let pending = this.folders.get(key);
    if (!pending) {
      pending = this.write<{ id: string }>('folder', { parent, name, reuse: true }).then(result => result.id);
      this.folders.set(key, pending);
    }
    return pending;
  }

  private async multipart(row: Transfer, id: string, done: number[]) {
    const total = Math.ceil(row.file.size / chunkSize);
    const remaining = Array.from({ length: total }, (_, i) => i + 1).filter(n => !done.includes(n));
    let completed = row.file.size - remaining.reduce((sum, n) =>
      sum + Math.min(chunkSize, row.file.size - (n - 1) * chunkSize), 0);
    row.percent = Math.floor(100 * completed / row.file.size);
    if (done.length) row.detail = 'Resuming · ' + done.length + ' of ' + total + ' chunks saved';
    while (remaining.length) {
      await this.checkpoint(row);
      const numbers = remaining.splice(0, 16);
      const { urls } = await this.drive.call<{ urls: { url: string; checksum: string }[] }>('parts', { id, numbers });
      for (const [i, n] of numbers.entries()) {
        if (this.isPaused(row)) {
          remaining.unshift(...numbers.slice(i));
          break; // Request fresh links after a pause.
        }
        const blob = row.file.slice((n - 1) * chunkSize, n * chunkSize);
        row.detail = 'Chunk ' + n + ' of ' + total;
        for (let attempt = 0; ; attempt++) {
          try {
            await put(urls[i].url, row, this.signal, blob, completed, urls[i].checksum);
            break;
          } catch (error) {
            if (!(error instanceof Interrupted) || attempt >= 2) throw error;
            row.detail = 'Retrying chunk ' + n;
            await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
          }
        }
        completed += blob.size;
      }
    }
    row.detail = '';
  }

  private async transfer(row: Transfer) {
    await this.checkpoint(row);
    row.status = 'checking';
    if (row.file.size > 5_000_000_000) throw new Error('File exceeds 5 GB.');
    let parent = this.root;
    for (const name of row.path.split('/').slice(0, -1)) parent = await this.folder(parent, name);
    const request = { parent, name: row.file.name, size: row.file.size, deduplicate: true };
    const hashes = row.file.size > chunkSize ? await checksum(row.file, this.signal) : {};
    await this.checkpoint(row);
    let receipt = await this.write<Receipt>('upload', { ...request, ...hashes });
    if (receipt.compare) {
      const { digest } = await checksum(row.file, this.signal);
      receipt = await this.write<Receipt>('upload', { ...request, digest });
    }
    if (!receipt.skipped) {
      row.status = 'uploading';
      if (receipt.done) await this.multipart(row, receipt.id, receipt.done);
      else await put(receipt.url, row, this.signal);
      // A successful PUT still needs to be committed, even if the user just cancelled.
      row.status = 'finishing';
      receipt = await this.write<Receipt>('complete', { id: receipt.id });
    }
    row.percent = 100;
    row.status = receipt.skipped ? 'skipped' : 'uploaded';
    if (receipt.skipped) row.detail = 'Already uploaded as ' + receipt.name;
    else if (receipt.name && receipt.name !== row.file.name) row.detail = 'Saved as ' + receipt.name;
  }

  get progress() {
    let total = 0;
    let finished = 0;
    for (const row of this.rows) {
      const weight = Math.max(row.file.size, 1);
      total += weight;
      finished += weight * row.percent;
    }
    return total ? Math.floor(finished / total) : 0;
  }

  async start() {
    let next = 0;
    const worker = async () => {
      while (next < this.rows.length && !this.signal.aborted) {
        const row = this.rows[next++];
        try {
          await this.transfer(row);
        } catch (error) {
          if (this.signal.aborted && row.status !== 'finishing') {
            row.status = 'cancelled';
            if (row.file.size > chunkSize) row.detail = 'Retry within 24 hours to reuse saved chunks.';
          }
          else {
            row.status = 'failed';
            row.detail = error instanceof Error ? error.message : 'Upload failed.';
          }
        } finally { this.paused.delete(row); }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.max(1, Math.min(this.parallel, 4, this.rows.length)) }, worker));
      for (const row of this.rows) if (row.status === 'queued') row.status = 'cancelled';
      for (let i = 0; i < this.rows.length; i += 25) {
        this.session.throwIfAborted();
        const rows = this.rows.slice(i, i + 25).map(({ path, status, detail }) =>
          ({ path: path.slice(-1024), status, detail: detail.slice(0, 384) }));
        await this.drive.call('report', { batch: this.id, part: i / 25, rows });
      }
    } catch {
      this.warning = 'Could not save the full report. You can still review the results here.';
    } finally {
      this.paused.clear();
      this.running = false;
    }
  }
}
