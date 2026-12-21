import { Drive } from './drive';

describe('Drive sessions', () => {
  const config = { apiId: 'test', bucket: 'test', clientId: '1-sessiontest.apps.googleusercontent.com' };
  const key = 'biraj-storage-' + config.clientId;
  const target = document.createElement('div');
  const previous = window.google;
  let drive: Drive;
  let submit: (result: { credential: string }) => void;
  const credential = (seconds: number) =>
    'test.' + btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds })) + '.test';

  beforeEach(() => {
    sessionStorage.removeItem(key);
    window.google = { accounts: { id: {
      initialize: options => submit = options.callback,
      renderButton: () => {}, disableAutoSelect: () => {}
    } } };
    drive = new Drive(() => {});
  });
  afterEach(() => {
    drive.destroy();
    sessionStorage.removeItem(key);
    window.google = previous;
  });

  it('saves only after verification, restores on refresh and clears on sign-out', async () => {
    const request = spyOn(window, 'fetch').and.callFake(async url => new Response(
      JSON.stringify(url === '/storage.json' ? config : { items: [], more: false })));
    const signedIn = jasmine.createSpy();
    await drive.init(target, signedIn);
    const token = credential(3600);
    submit({ credential: token });
    expect(sessionStorage.getItem(key)).toBeNull();
    await drive.list('');
    const saved = sessionStorage.getItem(key)!;
    expect(JSON.parse(saved).token).toBe(token);
    drive.destroy();
    sessionStorage.setItem(key, saved);
    drive = new Drive(() => {});
    const restored = new Promise<void>((resolve, reject) => {
      drive.init(target, () => {
        drive.list('').then(() => resolve(), reject);
      }).catch(reject);
    });
    await restored;
    expect(request.calls.mostRecent().args[1]?.headers).toEqual({
      Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'
    });
    drive.logout();
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('restarts pagination when background cleanup invalidates a listing', async () => {
    const request = spyOn(window, 'fetch').and.returnValues(
      Promise.resolve(new Response(JSON.stringify(config))),
      Promise.resolve(new Response(JSON.stringify({ items: [{ id: 'old' }], revision: 1, more: true }))),
      Promise.resolve(new Response(JSON.stringify({ error: 'Drive changed.' }), { status: 409 })),
      Promise.resolve(new Response(JSON.stringify({ items: [{ id: 'new' }], revision: 2, more: false })))
    );
    await drive.init(target, () => {});
    submit({ credential: credential(3600) });
    expect((await drive.list('')).items.map(item => item.id)).toEqual(['new']);
    expect(JSON.parse(String(request.calls.mostRecent().args[1]?.body))).toEqual({ action: 'list', owner: '' });
  });

  it('discards expired or corrupt saved sessions', async () => {
    spyOn(window, 'fetch').and.callFake(async () => new Response(JSON.stringify(config)));
    const signedIn = jasmine.createSpy();
    for (const token of [credential(-1), 'invalid']) {
      drive = new Drive(() => {});
      sessionStorage.setItem(key, JSON.stringify({ token, session: 'test' }));
      await drive.init(target, signedIn);
      await new Promise(resolve => setTimeout(resolve));
      expect(signedIn).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(key)).toBeNull();
      drive.destroy();
    }
  });
});
