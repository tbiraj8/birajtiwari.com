import type { SafeResourceUrl } from '@angular/platform-browser';
import type { Entry } from './drive';

export interface Preview {
  url?: string;
  mime?: string;
  pdf?: SafeResourceUrl;
  text?: string;
  note?: string;
}

export const inlineExtensions = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'pdf', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'm4a'
]);

// Only request the bytes needed for text or embedded images. S3 signs the
// original download, but fetch keeps the content inside the preview dialog.
async function read(url: string, limit: number, signal: AbortSignal) {
  const response = await fetch(url, {
    signal, cache: 'no-store', headers: { Range: 'bytes=0-' + (limit - 1) }
  });
  if (!response.ok || Number(response.headers.get('Content-Length')) > limit) {
    throw new Error('Unable to load preview.');
  }
  return response.arrayBuffer();
}

function decodeHeic(buffer: ArrayBuffer, signal: AbortSignal): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker('/preview/heic.worker.js', { type: 'module' });
    const stop = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      worker.terminate();
    };
    const cancel = () => { stop(); reject(signal.reason); };
    const fail = () => { stop(); reject(new Error('Cannot decode this photo.')); };
    const timeout = setTimeout(fail, 45_000);
    signal.addEventListener('abort', cancel);
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      if (!data) return fail();
      stop();
      resolve(data);
    };
    worker.postMessage(buffer, [buffer]);
  });
}

// DNGs can contain several JPEGs, including a thumbnail and a larger preview.
// Skip length-prefixed JPEG metadata and ignore lossless RAW sensor strips.
function embeddedPhoto(buffer: ArrayBuffer): Blob | undefined {
  const bytes = new Uint8Array(buffer);
  let best: Blob | undefined;
  for (let i = 0; i < bytes.length - 3; i++) {
    if (bytes[i] !== 255 || bytes[i + 1] !== 216 || bytes[i + 2] !== 255) continue;
    const start = i;
    let displayable = false;
    i += 2;
    while (i < bytes.length - 1) {
      if (bytes[i++] !== 255) continue;
      const marker = bytes[i++];
      if (marker === 216) { i -= 3; break; }
      if (marker === 217) {
        if (displayable && i - start > (best?.size || 0)) {
          best = new Blob([bytes.subarray(start, i)], { type: 'image/jpeg' });
        }
        i--;
        break;
      }
      if (marker === 0 || (marker >= 208 && marker <= 215)) continue;
      if (marker === 255) { i--; continue; }
      if (marker === 192 || marker === 194) displayable = true;
      const length = bytes[i] * 256 + bytes[i + 1];
      if (length < 2 || i + length > bytes.length) break;
      i += length;
    }
  }
  return best;
}

async function photoUrl(blob: Blob, signal: AbortSignal, heic: boolean) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    if (!heic) throw new Error('Unsupported image.');
    const pixels = await decodeHeic(await blob.arrayBuffer(), signal);
    bitmap = await createImageBitmap(pixels);
  }
  try {
    signal.throwIfAborted();
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.9);
  } finally {
    bitmap.close();
  }
}

export async function localPreview(item: Entry, ext: string, url: string, signal: AbortSignal): Promise<Preview> {
  const size = item.size ?? 0;
  if (size === 0) return { note: 'This file is empty.' };
  if (['heic', 'heif', 'hif', 'dng', 'tif', 'tiff'].includes(ext)) {
    const heic = ['heic', 'heif', 'hif'].includes(ext);
    const limit = 32 * 1024 * 1024;
    if (heic && size > limit) return { note: 'This photo is too large for an in-browser preview.' };
    const bytes = await read(url, limit, signal);
    const photo = heic ? new Blob([bytes], { type: 'image/heic' }) : embeddedPhoto(bytes);
    if (!photo) return { note: 'No embedded JPEG preview was found for this RAW image.' };
    return { url: await photoUrl(photo, signal, heic), mime: 'image/jpeg' };
  }

  const limit = 128 * 1024;
  const bytes = await read(url, limit, signal);
  const text = new TextDecoder().decode(bytes, { stream: size > limit });
  if (/[\x00-\x08\x0B\x0E-\x1F\uFFFD]/.test(text)) {
    return { note: 'A preview is unavailable for this file type.' };
  }
  const notes = [];
  if (ext === 'aae') notes.push('This Apple file contains photo edits. Open the matching photo to view the image.');
  if (size > limit) notes.push('Showing the first 128 KB.');
  return { text, note: notes.join(' ') };
}
