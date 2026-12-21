import { Drive } from './drive';

export interface UploadResult {
  path: string;
  status: 'queued' | 'checking' | 'uploading' | 'finishing' | 'uploaded' | 'skipped' | 'failed' | 'cancelled';
  detail: string;
}

export interface Transfer extends UploadResult {
  file: File;
  percent: number;
}

export interface ReportPage {
  parts: { batch: string; rows: UploadResult[] }[];
  cursor?: string;
}

interface Receipt {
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
  // Match the ETag of an existing single-PUT object, only on name and size conflicts.
  const { md5 } = await import('@noble/hashes/legacy');
  const { bytesToHex } = await import('@noble/hashes/utils');
  const hash = md5.create();
  const chunk = 2 * 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += chunk) {
    signal.throwIfAborted();
    hash.update(new Uint8Array(await file.slice(offset, offset + chunk).arrayBuffer()));
  }
  return bytesToHex(hash.digest());
}

function put(url: string, row: Transfer, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    const cancel = () => request.abort();
    request.open('PUT', url);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    request.setRequestHeader('If-None-Match', '*');
    request.upload.onprogress = e => row.percent = Math.round(e.loaded / Math.max(row.file.size, 1) * 100);
    request.onloadend = () => {
      signal.removeEventListener('abort', cancel);
      if (request.status === 200) resolve();
      else reject(signal.aborted ? signal.reason : new Error('Transfer interrupted. Retry this file.'));
    };
    signal.addEventListener('abort', cancel);
    request.send(row.file);
  });
}

export class UploadBatch {
  readonly rows: Transfer[];
  readonly id = Date.now() + '-' + crypto.randomUUID();
  readonly cancel = new AbortController();
  private readonly folders = new Map<string, Promise<string>>();
  private readonly signal: AbortSignal;
  private readonly session: AbortSignal;
  private metadata = Promise.resolve();
  running = true;
  warning = '';

  constructor(private drive: Drive, files: File[], readonly root: string) {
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

  private async transfer(row: Transfer) {
    row.status = 'checking';
    if (row.file.size > 5_000_000_000) throw new Error('File exceeds 5 GB.');
    let parent = this.root;
    for (const name of row.path.split('/').slice(0, -1)) parent = await this.folder(parent, name);
    const request = { parent, name: row.file.name, size: row.file.size, deduplicate: true };
    let receipt = await this.write<Receipt>('upload', request);
    if (receipt.compare) {
      const digest = await checksum(row.file, this.signal);
      receipt = await this.write<Receipt>('upload', { ...request, digest });
    }
    if (!receipt.skipped) {
      row.status = 'uploading';
      await put(receipt.url, row, this.signal);
      // A successful PUT still needs to be committed, even if the user just cancelled.
      row.status = 'finishing';
      receipt = await this.write<Receipt>('complete', { id: receipt.id });
    }
    row.percent = 100;
    row.status = receipt.skipped ? 'skipped' : 'uploaded';
    if (receipt.skipped) row.detail = 'Already uploaded as ' + receipt.name;
    else if (receipt.name && receipt.name !== row.file.name) row.detail = 'Saved as ' + receipt.name;
  }

  async start() {
    let next = 0;
    const worker = async () => {
      while (next < this.rows.length && !this.signal.aborted) {
        const row = this.rows[next++];
        try {
          await this.transfer(row);
        } catch (error) {
          if (this.signal.aborted && row.status !== 'finishing') row.status = 'cancelled';
          else {
            row.status = 'failed';
            row.detail = error instanceof Error ? error.message : 'Upload failed.';
          }
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(4, this.rows.length) }, worker));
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
      this.running = false;
    }
  }
}
