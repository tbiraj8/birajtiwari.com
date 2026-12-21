import { TestBed } from '@angular/core/testing';
import { Drive } from './drive';
import { StorageComponent } from './storage.component';

describe('File Storage', () => {
  async function setup() {
    spyOn(Drive.prototype, 'init').and.resolveTo();
    const fixture = TestBed.createComponent(StorageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const run = spyOn(fixture.componentInstance, 'run').and.callThrough();
    return { fixture, run };
  }

  for (const status of [401, 403]) {
    it(`shows the site owner's access instructions on HTTP ${status} even with an empty body`, async () => {
      const { fixture, run } = await setup();
      const request = spyOn(window, 'fetch').and.resolveTo(new Response(null, { status }));
      fixture.componentInstance.show('files');
      await run.calls.mostRecent().returnValue;
      fixture.detectChanges();

      const message = fixture.nativeElement.querySelector('.login [role="alert"]')?.textContent;
      expect(message).toContain('You are not authorized to access File Storage.');
      expect(message).toContain('contact the site owner for access.');
      expect(request.calls.mostRecent().args[1]?.signal?.aborted).toBeTrue();
      expect(fixture.nativeElement.querySelector('main')).toBeNull();
    });
  }

  it('keeps sign-out cancellation out of the error banner', async () => {
    const { fixture, run } = await setup();
    spyOn(window, 'fetch').and.callFake((_, options) => new Promise((_, reject) => {
      options?.signal?.addEventListener('abort', () => reject(options.signal?.reason));
    }));
    fixture.componentInstance.show('files');
    fixture.componentInstance.logout();
    await run.calls.mostRecent().returnValue;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });

  it('closes confirmation immediately, keeps navigation usable and reports a failed delete', async () => {
    const { fixture } = await setup();
    const component = fixture.componentInstance;
    const owner = 'test@gmail.com';
    const item = { id: 'folder', kind: 'folder' as const, name: 'Photos', expires: 42, parent: '', modified: 1 };
    component.data = { admin: false, email: owner, owner, more: false, revision: 1, bytes: 0, items: [item] };
    component.panel = 'bin';
    fixture.detectChanges();
    let reject!: (err: Error) => void;
    const call = spyOn(Drive.prototype, 'call').and.returnValue(new Promise((_, fail) => reject = fail));
    component.ask('Delete forever', item);
    component.confirm();
    fixture.detectChanges();
    expect(component.busy).toBeFalse();
    expect(fixture.nativeElement.querySelector('dialog').open).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('Requesting deletion');
    component.mutate('restore', { id: item.id });
    expect(call).toHaveBeenCalledOnceWith('delete', { id: item.id, confirm: true, expires: 42 });
    reject(new Error('Refresh the bin'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(component.pending.size).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('Refresh the bin');
    expect(fixture.nativeElement.textContent).toContain('Restore');
  });

  it('previews Apple edits as plain text using the selected owner and a bounded request', async () => {
    const { fixture, run } = await setup();
    const owner = 'member@gmail.com';
    fixture.componentInstance.data = {
      admin: true, email: 'admin@gmail.com', owner, more: false, revision: 1, bytes: 100,
      items: [{ name: 'Edit.AAE', kind: 'file', id: '123', parent: '', modified: 1, size: 100 }]
    };
    const signing = spyOn(Drive.prototype, 'call').and.resolveTo({ url: '/sample' });
    const request = spyOn(window, 'fetch').and.resolveTo(new Response('<plist><img src="private"></plist>'));
    fixture.detectChanges();
    fixture.nativeElement.querySelector('button[aria-label="Preview Edit.AAE"]').click();
    await run.calls.mostRecent().returnValue;
    fixture.detectChanges();

    expect(signing).toHaveBeenCalledWith('download', { id: '123', owner });
    expect(request.calls.mostRecent().args[1]?.headers).toEqual({ Range: 'bytes=0-131071' });
    const dialog = fixture.nativeElement.querySelector('dialog');
    expect(dialog.querySelector('pre').textContent).toContain('<img src="private">');
    expect(dialog.querySelector('img')).toBeNull();
    expect(dialog.textContent).toContain('Download');
    fixture.componentInstance.close();
    expect(dialog.open).toBeFalse();
  });
});
