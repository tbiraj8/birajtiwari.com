// Use the self-hosted decoder from heic-to so the site can keep its strict script policy.
// A fresh worker per preview isolates the decoder and releases its memory on termination.
import buildLibheif from './libheif-without-unsafe-eval.js';

self.onmessage = async ({ data }) => {
  try {
    const lib = buildLibheif();
    const frames = new lib.HeifDecoder().decode(data);
    const frame = frames.find(image => image.is_primary()) || frames[0];
    const width = frame.get_width();
    const height = frame.get_height();
    if (width * height > 52_000_000) throw new Error('Image too large');
    const pixels = new ImageData(width, height);
    const result = await new Promise(resolve => frame.display(pixels, resolve));
    if (!result) throw new Error('No image');
    self.postMessage(result, [result.data.buffer]);
  } catch {
    self.postMessage(null);
  }
};
