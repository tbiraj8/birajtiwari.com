import { Component, ElementRef, Input, OnChanges, OnDestroy, inject, signal } from '@angular/core';
import { Drive, Entry } from './drive';
import { inlineExtensions, localPreview } from './preview';

export async function thumbnail(drive: Drive, owner: string, item: Entry, signal: AbortSignal) {
  // Only opt-in, visible cards may read originals. Keep large media manual.
  if (!item.size || item.size > 8 * 1024 ** 2 || item.expires) return;
  const ext = item.name.split('.').pop()!.toLowerCase();
  const inline = inlineExtensions.has(ext);
  signal.throwIfAborted();
  const file = await drive.call<{url: string}>(inline ? 'preview' : 'download', { owner, id: item.id });
  signal.throwIfAborted();
  const url = inline ? file.url : (await localPreview(item, ext, file.url, signal)).url;
  if (!url) return;
  const video = ['mp4','mov','webm'].includes(ext);
  const media = video ? document.createElement('video') : new Image();
  if (media instanceof HTMLVideoElement) {
    media.muted = true;
    media.playsInline = true;
  }
  media.crossOrigin = 'anonymous';
  try {
    await new Promise<void>((resolve, reject) => {
      signal.onabort = () => reject(signal.reason);
      media.onerror = () => reject(new Error('Preview unavailable'));
      media.onload = media.onloadeddata = () => resolve();
      media.src = url;
    });
    const canvas = document.createElement('canvas');
    const [w,h] = media instanceof HTMLVideoElement ? [media.videoWidth,media.videoHeight] : [media.naturalWidth,media.naturalHeight];
    const scale = Math.min(1, 384 / Math.max(w,h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext('2d')!.drawImage(media, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', .8);
  } finally {
    signal.onabort = null;
    media.removeAttribute('src');
    if (media instanceof HTMLVideoElement) media.load();
  }
}

// Limit simultaneous original downloads and decoders across visible cards.
let running = 0;
const queue = new Set<() => void>();
function drain() {
  while (running < 2 && queue.size) {
    const next = queue.values().next().value!;
    queue.delete(next);
    next();
  }
}

@Component({
  selector: 'drive-thumbnail',
  template: `@if (src()) { <img [src]="src()" alt=""> } @else { <ng-content/> }`,
  styles: [`:host {display:grid;place-items:center;width:100%;height:132px}
    img {width:100%;height:132px;object-fit:contain;border-radius:12px}`]
})
export class ThumbnailComponent implements OnChanges, OnDestroy {
  @Input({required:true}) item!: Entry;
  @Input({required:true}) owner!: string;
  @Input({required:true}) drive!: Drive;
  readonly src = signal('');
  private host = inject(ElementRef);
  private observer?: IntersectionObserver;
  private controller?: AbortController;
  private start = () => {
    running++;
    this.observer?.disconnect();
    const controller = this.controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    thumbnail(this.drive, this.owner, this.item, controller.signal)
      .then(url => { if (url && !controller.signal.aborted) this.src.set(url); })
      .catch(() => { /* Keep the file icon on unsupported media or network failure. */ })
      .finally(() => { clearTimeout(timer); running--; drain(); });
  };

  ngOnChanges() {
    this.stop();
    this.src.set('');
    this.observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) queue.add(this.start);
        else queue.delete(this.start);
      }
      drain();
    });
    this.observer.observe(this.host.nativeElement);
  }

  private stop() {
    queue.delete(this.start);
    this.observer?.disconnect();
    this.controller?.abort();
  }
  ngOnDestroy() { this.stop(); }
}
