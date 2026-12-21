import { Drive } from './drive';
import { summary, UploadBatch } from './uploads';

describe('Upload queue', () => {
  const drive = () => new Drive(() => {});

  it('pauses before signing, resumes and cancels while paused', async () => {
    for (const cancel of [false,true]) {
      const api = drive();
      const calls = spyOn(api,'call').and.resolveTo({skipped:true,name:'photo.jpg'});
      const batch = new UploadBatch(api,[new File(['abc'],'photo.jpg')],'',1);
      batch.togglePause(batch.rows[0]);
      const task = batch.start();
      await Promise.resolve();
      expect(calls).not.toHaveBeenCalled();
      if (cancel) batch.cancel.abort();
      else batch.togglePause(batch.rows[0]);
      await task;
      expect(batch.rows[0].status).toBe(cancel ? 'cancelled' : 'skipped');
    }
  });

  it('checks content before skipping and saves only outcome metadata', async () => {
    const api = drive();
    const calls = spyOn(api, 'call').and.resolveTo({});
    calls.and.returnValues(
      Promise.resolve({ compare: true }),
      Promise.resolve({ skipped: true, name: 'photo.jpg' }),
      Promise.resolve({})
    );
    const batch = new UploadBatch(api, [new File(['abc'], 'photo.jpg')], 'photos');
    await batch.start();
    expect(calls.calls.argsFor(1)[1]).toEqual(jasmine.objectContaining({
      parent: 'photos', digest: '900150983cd24fb0d6963f7d28e17f72'
    }));
    expect(calls.calls.argsFor(2)).toEqual(['report', {
      batch: batch.id, part: 0,
      rows: [{ path: 'photo.jpg', status: 'skipped', detail: 'Already uploaded as photo.jpg' }]
    }]);
    expect(summary(batch.rows).skipped).toBe(1);
  });

  it('reuses shared folders and continues after a failure', async () => {
    const api = drive();
    const first = new File(['x'], 'one.txt');
    const second = new File(['y'], 'two.txt');
    for (const file of [first, second]) {
      Object.defineProperty(file, 'webkitRelativePath', { value: 'folder/' + file.name });
    }
    const calls = spyOn(api, 'call').and.callFake(async <T>(action: string, fields?: object) => {
      if (action === 'folder') return { id: 'new' } as T;
      if (action === 'upload' && (fields as {name: string}).name === 'one.txt') throw new Error('Network error');
      return { skipped: true, name: 'two.txt' } as T;
    });
    const batch = new UploadBatch(api, [first, second], '');
    await batch.start();
    expect(calls.calls.allArgs().filter(([action]) => action === 'folder').length).toBe(1);
    expect(batch.rows.map(row => row.status)).toEqual(['failed', 'skipped']);
    expect(batch.running).toBeFalse();
  });

  it('cancels unstarted files and splits large reports into pages', async () => {
    const api = drive();
    const calls = spyOn(api, 'call').and.resolveTo({});
    const batch = new UploadBatch(api, Array.from({ length: 26 }, (_, i) => new File([], i + '.txt')), '');
    batch.cancel.abort();
    await batch.start();
    expect(summary(batch.rows).cancelled).toBe(26);
    expect(calls.calls.allArgs().map(([action]) => action)).toEqual(['report', 'report']);
  });

  it('does not save a report after sign-out', async () => {
    const api = drive();
    const calls = spyOn(api, 'call');
    const batch = new UploadBatch(api, [new File([], 'photo.jpg')], '');
    api.logout();
    await batch.start();
    expect(calls).not.toHaveBeenCalled();
  });
});
