import type { Entry } from './drive';
import { localPreview } from './preview';

describe('Private file previews', () => {
  const signal = new AbortController().signal;
  const item: Entry = { name: 'sample.dng', kind: 'file', parent: '', id: '1', modified: 1, size: 1024 };

  it('renders a JPEG embedded in a RAW file', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 12;
    const photo = await new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b!), 'image/jpeg'));
    const body = new Blob([new Uint8Array(20), photo, new Uint8Array(10)]);
    spyOn(window, 'fetch').and.resolveTo(new Response(body, { status: 206 }));
    const preview = await localPreview(item, 'dng', '/test', signal);
    const image = new Image();
    image.src = preview.url!;
    await image.decode();
    expect([image.naturalWidth, image.naturalHeight]).toEqual([24, 12]);
  });

  it('explains when there is no embedded RAW photo', async () => {
    spyOn(window, 'fetch').and.resolveTo(new Response(new Uint8Array(64)));
    const preview = await localPreview(item, 'dng', '/test', signal);
    expect(preview.note).toContain('No embedded JPEG');
    expect(preview.url).toBeUndefined();
  });

  it('avoids fetching a large HEIC into browser memory', async () => {
    const request = spyOn(window, 'fetch');
    const preview = await localPreview({ ...item, size: 64 * 1024 * 1024 }, 'heic', '/test', signal);
    expect(preview.note).toContain('too large');
    expect(request).not.toHaveBeenCalled();
  });
});
