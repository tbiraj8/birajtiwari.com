import { TestBed } from '@angular/core/testing';
import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js';
import { Drive, Entry } from './drive';
import { archiveEntries, downloadZip, Job, roots } from './operations';
import { StorageComponent } from './storage.component';
import { UploadBatch } from './uploads';

describe('File management', () => {
  const entries: Entry[] = [
    { id: 'd', kind: 'folder', name: 'Docs', parent: '', modified: 100 },
    { id: 'a', kind: 'file', name: 'file.txt', parent: 'd', modified: 101, size: 3 },
    { id: 'b', kind: 'file', name: 'file.txt', parent: 'd', modified: 102, size: 3 },
    { id: 'e', kind: 'folder', name: 'Empty', parent: 'd', modified: 100 },
    { id: 't', kind: 'file', name: 'trash', parent: '', modified: 1, expires: 123 }
  ];
  const [folder, first, second] = entries;

  it('preserves folders, disambiguates names and skips selected descendants', () => {
    expect(roots(entries, [first, folder])).toEqual([folder]);
    expect(archiveEntries(entries, [folder, first]).map(r => r.path)).toEqual([
      'Docs', 'Docs/file.txt', 'Docs/file (2).txt', 'Docs/Empty'
    ]);
  });

  it('round trips a streamed ZIP including empty directories', async () => {
    const drive = new Drive(() => {});
    spyOn(drive, 'call').and.resolveTo({ url: '/example' });
    spyOn(window, 'fetch').and.callFake(async () => new Response('abc'));
    const chunks: BlobPart[] = [];
    const picker = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async () => ({
      createWritable: async () => new WritableStream({ write: chunk => { chunks.push(chunk); } })
    }) });
    try {
      const job = new Job('ZIP', 1);
      await downloadZip(drive, 'owner', entries, [folder], job);
      expect(job.done).toBe(4);
      const reader = new ZipReader(new BlobReader(new Blob(chunks)), { useWebWorkers: false });
      const rows = await reader.getEntries();
      expect(rows.map(row => row.filename)).toEqual(['Docs/', 'Docs/file.txt', 'Docs/file (2).txt', 'Docs/Empty/']);
      if (!rows[1].directory) expect(await rows[1].getData(new TextWriter())).toBe('abc');
      await reader.close();
    } finally {
      if (picker) Object.defineProperty(window, 'showSaveFilePicker', picker);
      else Reflect.deleteProperty(window, 'showSaveFilePicker');
    }
  });

  it('uploads only missing chunks on a retry', async () => {
    const drive = new Drive(() => {});
    const calls = spyOn(drive, 'call').and.returnValues(
      Promise.resolve({ id: 'r', done: [1] }),
      Promise.resolve({ urls: [{ url: '/part', checksum: 'digest' }] }),
      Promise.resolve({ name: 'big' }), Promise.resolve({})
    );
    const send = spyOn(XMLHttpRequest.prototype, 'send').and.callFake(function(this: XMLHttpRequest) {
      Object.defineProperty(this, 'status', { value: 200 });
      this.dispatchEvent(new ProgressEvent('loadend'));
    });
    const file = new File([new Uint8Array(16 * 1024 * 1024), 'end'], 'big');
    const batch = new UploadBatch(drive, [file], '');
    await batch.start();
    expect(calls.calls.argsFor(1)).toEqual(['parts', { id: 'r', numbers: [2] }]);
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.calls.first().args[0] as Blob).size).toBe(3);
    expect(batch.rows[0].status).toBe('uploaded');
  });

  it('selects extra copies, confirms trash, and keeps the oldest file', async () => {
    spyOn(Drive.prototype, 'init').and.resolveTo();
    const fixture = TestBed.createComponent(StorageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const component = fixture.componentInstance;
    const data = { email: 'owner', owner: 'owner', admin: false, revision: 1, more: false, bytes: 6, items: entries };
    component.data = data;
    const calls = spyOn(Drive.prototype, 'call').and.resolveTo({ groups: [['b','a']], revision: 1 });
    spyOn(Drive.prototype, 'list').and.resolveTo(data);
    await component.scan();
    fixture.detectChanges();
    component.selectCopies();
    expect(component.savings).toBe(3);
    expect(component.selection).toEqual([second]);
    component.askBulk('Move to bin');
    expect(calls).toHaveBeenCalledTimes(1);
    await component.bulk('trash');
    expect(calls.calls.argsFor(1)).toEqual(['trash', { id: 'b', parent: '' }]);
    expect(component.jobs[0].done).toBe(1);
  });
});
