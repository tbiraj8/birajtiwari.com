import type { Entry, Listing } from './drive';

export const types = {
  folder:'Folders', 'file-image':'Photos', 'file-video':'Videos', 'file-audio':'Audio',
  'file-pdf':'PDFs', 'file-lines':'Other files'
};

export function icon(entry: Entry): keyof typeof types {
  if (entry.kind === 'folder') return 'folder';
  const ext = entry.name.split('.').pop()?.toLowerCase() || '';
  if (['jpg','jpeg','png','webp','gif','heic','heif','hif','dng','tif','tiff'].includes(ext)) return 'file-image';
  if (['mp4','webm','mov'].includes(ext)) return 'file-video';
  if (['mp3','wav','m4a'].includes(ext)) return 'file-audio';
  if (ext === 'pdf') return 'file-pdf';
  return 'file-lines';
}

export function usage(data: Listing) {
  const categories = new Map<string, number>();
  const folders = new Map<string, number>();
  const index = new Map(data.items.map(i => [i.id, i]));
  const roots = new Map<string,string>();
  for (const file of data.items) {
    if (file.expires || file.kind !== 'file') continue;
    const type = types[icon(file)];
    categories.set(type, (categories.get(type) || 0) + (file.size || 0));
    let root = file.parent;
    const path: string[] = [];
    while (root && index.get(root)?.parent && !roots.has(root)) {
      path.push(root);
      root = index.get(root)!.parent;
    }
    root = roots.get(root) ?? root;
    for (const id of path) roots.set(id, root);
    folders.set(root, (folders.get(root) || 0) + (file.size || 0));
  }
  if (data.binBytes) categories.set('Recycle bin', data.binBytes);
  const sorted = (map: Map<string,number>) => [...map].sort((a,b) => b[1]-a[1]);
  return {categories: sorted(categories), folders: sorted(folders).map(([id,bytes]) =>
    ({id,bytes,name:index.get(id)?.name ?? 'Top-level files'}))};
}

export function filters() {
  return {type:'', min:null as number|null, from:'', until:'', here:false};
}

export function matches(item: Entry, f: ReturnType<typeof filters>) {
  if (f.type && icon(item) !== f.type) return false;
  if (f.min && (item.kind !== 'file' || (item.size || 0) < f.min * 1e6)) return false;
  if (f.from && item.modified * 1000 < Date.parse(f.from + 'T00:00:00')) return false;
  if (f.until && item.modified * 1000 > Date.parse(f.until + 'T23:59:59.999')) return false;
  return true;
}
