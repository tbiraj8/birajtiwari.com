import { Drive, Entry } from './drive';

export class Job {
  done = 0;
  running = true;
  failures: string[] = [];
  readonly cancel = new AbortController();

  constructor(readonly label: string, public total: number) {}
}

export function roots(items: Entry[], selected: Entry[]) {
  const ids = new Set(selected.map(item => item.id));
  const parents = new Map(items.map(item => [item.id, item.parent]));
  return selected.filter(item => {
    let parent = item.parent;
    while (parent) {
      if (ids.has(parent)) return false;
      parent = parents.get(parent) || '';
    }
    return true;
  });
}

function safeName(name: string) {
  const value = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().replace(/[. ]+$/, '');
  return /^(con|nul|prn|aux|com\d|lpt\d)(\.|$)/i.test(value) ? '_' + value : value || '_';
}

export function archiveEntries(items: Entry[], selected: Entry[]) {
  const children = new Map<string, Entry[]>();
  for (const item of items) {
    if (item.expires) continue;
    const siblings = children.get(item.parent) || [];
    siblings.push(item);
    children.set(item.parent, siblings);
  }
  const result: { path: string; item: Entry }[] = [];
  function add(entries: Entry[], prefix: string) {
    const used = new Set<string>();
    for (const item of entries) {
      const base = safeName(item.name);
      const dot = item.kind === 'file' ? base.lastIndexOf('.') : -1;
      const split = dot > 0 ? dot : base.length;
      let name = base;
      for (let i = 2; used.has(name.normalize().toLowerCase()); i++) {
        name = base.slice(0, split) + ' (' + i + ')' + base.slice(split);
      }
      used.add(name.normalize().toLowerCase());
      const path = prefix + name;
      result.push({ item, path });
      if (item.kind === 'folder') add(children.get(item.id) || [], path + '/');
    }
  }
  add(roots(items, selected), '');
  return result;
}

type SaveWindow = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
};

export async function downloadZip(drive: Drive, owner: string, items: Entry[], selected: Entry[], job: Job) {
  const signal = AbortSignal.any([drive.signal, job.cancel.signal]);
  const entries = archiveEntries(items, selected);
  job.total = entries.length;
  const filename = (selected.length === 1 ? safeName(selected[0].name) : 'Selected files') + '.zip';
  const handle = await (window as SaveWindow).showSaveFilePicker?.({ suggestedName: filename });
  if (!handle && entries.reduce((sum, row) => sum + (row.item.size || 0), 0) > 500_000_000) {
    throw new Error('For ZIPs over 500 MB use desktop Chrome or Edge, or select fewer files.');
  }
  const { ZipWriter, BlobWriter } = await import('@zip.js/zip.js');
  signal.throwIfAborted();
  const disk = await handle?.createWritable();
  try {
    const zip = new ZipWriter<Blob>(disk || new BlobWriter('application/zip'), {
      level: 0, useWebWorkers: false
    });
    for (const { item, path } of entries) {
      signal.throwIfAborted();
      if (item.kind === 'folder') {
        await zip.add(path + '/', undefined, { directory: true });
      } else {
        const { url } = await drive.call<{ url: string }>('download', { owner, id: item.id });
        const response = await fetch(url, { signal, cache: 'no-store' });
        if (!response.ok || !response.body) throw new Error('Could not download ' + item.name);
        await zip.add(path, response.body, { signal, lastModDate: new Date(item.modified * 1000) });
      }
      job.done++;
    }
    signal.throwIfAborted();
    const blob = await zip.close();
    if (!disk) {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }
  } catch (error) {
    await disk?.abort().catch(() => {});
    throw error;
  }
}
