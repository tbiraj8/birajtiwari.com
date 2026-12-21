import { Drive, Entry } from './drive';
import { thumbnail } from './thumbnail';

describe('Media thumbnails', () => {
  const drive = new Drive(() => {});
  const item: Entry = {name:'test.png', kind:'file', id:'one', parent:'', modified:1, size:1024};
  it('downscales a real image in Chrome', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 512;
    spyOn(drive, 'call').and.resolveTo({ url: canvas.toDataURL() });
    const result = await thumbnail(drive, 'owner', item, new AbortController().signal);
    const image = new Image();
    image.src = result!;
    await image.decode();
    expect([image.width, image.height]).toEqual([384,256]);
    expect(drive.call).toHaveBeenCalledWith('preview', {owner:'owner', id:'one'});
  });

  it('does not sign large files or deleted files', async () => {
    spyOn(drive, 'call');
    for (const file of [{...item, size:9000000},{...item,expires:1}]) {
      expect(await thumbnail(drive,'owner',file,new AbortController().signal)).toBeUndefined();
    }
    expect(drive.call).not.toHaveBeenCalled();
  });
});
