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

  async function sample() {
    const result = await setup();
    const c = result.fixture.componentInstance;
    const first = {kind:'file' as const, name:'A.jpg', id:'a', parent:'', modified:1700000000, size:2000000};
    const second = {...first, name:'B.jpg', id:'b'};
    const folder = {...first, id:'folder', kind:'folder' as const, name:'Photos', size:undefined};
    c.data = {admin:false, quota:0, owner:'me', email:'me', more:false, revision:1, bytes:7000000, binBytes:1000000,
      items:[first, second, folder, {...first,id:'nested',parent:'folder'}, {...first,id:'trash',expires:42,size:1000000}]};
    result.fixture.detectChanges();
    return {...result,c,first,second};
  }

  it('navigates only visible photos and releases gallery on close', async () => {
    const {c,first,second,run,fixture} = await sample();
    spyOn(Drive.prototype,'call').and.resolveTo({url:document.createElement('canvas').toDataURL(),mime:'image/png'});
    c.open(first);
    await run.calls.mostRecent().returnValue;
    fixture.detectChanges();
    expect(c.photoCount).toBe(2);
    fixture.nativeElement.querySelector('dialog').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));
    await run.calls.mostRecent().returnValue;
    expect(c.selected).toBe(second);
    c.step(1);
    expect(c.selected).toBe(second);
    c.close();
    expect(c.photoCount).toBe(0);
  });

  it('combines filters and invalidates the cache when scope or catalog changes', async () => {
    const {c} = await sample();
    c.filter = {type:'file-image',min:2,from:'2023-01-01',until:'2023-12-31',here:false};
    expect(c.entries.length).toBe(3);
    expect(c.entries).toBe(c.entries);
    c.filter.here = true;
    expect(c.entries.length).toBe(2);
    c.search = 'b.JPG';
    expect(c.entries.map(i => i.id)).toEqual(['b']);
    c.filter.min = 3;
    expect(c.entries).toEqual([]);
    c.clearFilters();
    c.data = {...c.data!,items:[]};
    expect(c.entries).toEqual([]);
  });

  it('counts trash once and attributes nested files to their top folder', async () => {
    const {c} = await sample();
    expect(c.breakdown?.categories).toEqual([['Photos',6000000],['Recycle bin',1000000]]);
    expect(c.breakdown?.folders[1]).toEqual({id:'folder',name:'Photos',bytes:2000000});
  });

  it('copies a selected folder before its children and uses the copied parent', async () => {
    const {c} = await sample();
    const calls = spyOn(Drive.prototype, 'call').and.resolveTo({id:'new'});
    spyOn(Drive.prototype, 'list').and.resolveTo(c.data!);
    c.checked.add('folder');
    c.copy();
    c.askPaste();
    await c.paste();
    expect(calls.calls.allArgs()).toEqual([['copy',{id:'folder',parent:''}],['copy',{id:'nested',parent:'new'}]]);
    expect(c.jobs[0].failures).toEqual([]);
    expect(c.clipboard).toEqual([]);
  });

  it('confirms a drag move, then allows undo to the original folder', async () => {
    const {c,first,run} = await sample();
    const moved = {...first,parent:'folder'};
    const calls = spyOn(Drive.prototype,'call').and.resolveTo({});
    spyOn(Drive.prototype,'list').and.resolveTo({...c.data!,items:[moved,c.data!.items[2]]});
    const event = new DragEvent('drop',{dataTransfer:new DataTransfer()});
    c.startMove(event,first);
    c.dropInto(event,c.data!.items[2]);
    expect(c.action).toBe('Move');
    expect(calls).not.toHaveBeenCalled();
    c.confirm();
    await run.calls.mostRecent().returnValue;
    c.undo();
    await run.calls.mostRecent().returnValue;
    expect(calls.calls.allArgs()).toEqual([['move',{id:'a',parent:'folder'}],['move',{id:'a',parent:''}]]);
  });

  it('keeps keyboard selection scoped to visible items and out of text inputs', async () => {
    const {c,fixture} = await sample();
    const key = () => new KeyboardEvent('keydown',{key:'a',metaKey:true,bubbles:true,cancelable:true});
    fixture.nativeElement.querySelector('input[type=search]').dispatchEvent(key());
    expect(c.checked.size).toBe(0);
    document.dispatchEvent(key());
    expect(c.checked.size).toBe(3);
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
    expect(c.checked.size).toBe(0);
  });

  it('limits traffic to enabled admins and clears it on logout', async () => {
    const {c,fixture,run} = await sample();
    const days = Array.from({length:14}, (_,i) => ({
      date:'2026-12-' + String(i+1).padStart(2,'0'), requests:i ? 2 : null, downloaded:0
    }));
    const calls = spyOn(Drive.prototype,'call').and.resolveTo({days});
    for (const flags of [{analytics:true,admin:false},{analytics:false,admin:true}]) {
      c.data = {...c.data!, ...flags};
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).not.toContain('Website traffic');
      c.show('analytics');
      await run.calls.mostRecent().returnValue;
      expect(calls).not.toHaveBeenCalled();
    }
    c.data = {...c.data!,analytics:true,admin:true};
    c.show('analytics');
    await run.calls.mostRecent().returnValue;
    fixture.detectChanges();
    expect(calls).toHaveBeenCalledWith('analytics');
    expect(fixture.nativeElement.textContent).toContain('14 requests');
    expect(fixture.nativeElement.textContent).toContain('Previous 7 days —');
    c.logout();
    expect(c.traffic).toEqual([]);
  });

  it('loads the signed-in owner’s access history and clears it on sign-out', async () => {
    const {c,fixture,run} = await sample();
    const calls = spyOn(Drive.prototype,'call').and.resolveTo({events:[
      {date:1234,id:'event',actor:'admin',action:'download',item:'abc'}
    ]});
    c.show('audit');
    await run.calls.mostRecent().returnValue;
    fixture.detectChanges();
    expect(calls).toHaveBeenCalledWith('audit');
    expect(fixture.nativeElement.textContent).toContain('Download link');
    c.logout();
    expect(c.events).toEqual([]);
  });

  it('only allows an administrator to set a member quota and converts GB to bytes', async () => {
    const {c,run} = await sample();
    const calls = spyOn(Drive.prototype,'call').and.resolveTo({});
    c.ask('Set storage limit');
    c.value = '1.5';
    c.confirm();
    expect(calls).not.toHaveBeenCalled();
    c.data = {...c.data!,admin:true,owner:'other'};
    spyOn(Drive.prototype,'list').and.resolveTo(c.data!);
    c.confirm();
    await run.calls.mostRecent().returnValue;
    expect(calls).toHaveBeenCalledWith('quota',{email:'other',quota:1500000000});
  });

  it('opens a search result’s folder and rebuilds the index on refresh', async () => {
    const {c,fixture} = await sample();
    c.search = 'A.jpg';
    fixture.detectChanges();
    const buttons: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('[title="Open containing folder"]'));
    buttons.find(b => b.textContent?.includes('Photos'))!.click();
    expect(c.entries.map(i => i.id)).toEqual(['nested']);
    expect(c.path('folder')[0].name).toBe('Photos');
    c.data = {...c.data!, items:[]};
    expect(c.path('folder')).toEqual([]);
    expect(c.entries).toEqual([]);
  });

  it('keeps the drive usable during a rolling backend deployment', async () => {
    const {c,fixture} = await sample();
    c.data = {...c.data!,quota:undefined};
    c.grid = true;
    c.checked.add('a');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('main').textContent).not.toContain('Access history');
    expect(fixture.nativeElement.querySelector('main').textContent).not.toContain('Thumbnails');
    c.copy();
    expect(c.clipboard).toEqual([]);
    expect(c.entries.length).toBe(3);
  });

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
