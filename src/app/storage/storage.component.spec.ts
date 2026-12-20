import { TestBed } from '@angular/core/testing';
import { Drive } from './drive';
import { StorageComponent } from './storage.component';

describe('File Storage sign-in errors', () => {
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
});
