import { Component, ElementRef, NgZone, ViewChild, inject, OnInit, OnDestroy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer } from '@angular/platform-browser';
import { Drive, Entry, Listing, Member } from './drive';
import { inlineExtensions, localPreview, Preview } from './preview';

type Panel = 'files' | 'bin' | 'people';
type Action = 'New folder' | 'Rename' | 'Move' | 'Move to bin' | 'Revoke access' | 'Preview';

@Component({
  selector: 'app-storage',
  imports: [FormsModule, DatePipe],
  templateUrl: './storage.component.html',
  styleUrl: './storage.component.scss'
})
export class StorageComponent implements OnInit, OnDestroy {
  @ViewChild('google', { static: true }) google!: ElementRef<HTMLElement>;
  @ViewChild('modal', { static: true }) modal!: ElementRef<HTMLDialogElement>;
  private zone = inject(NgZone);
  private sanitizer = inject(DomSanitizer);
  private drive = new Drive(() => {
    this.close();
    this.data = undefined;
    this.members = [];
    this.reset('files');
    this.invite = '';
  });

  data?: Listing;
  members: Member[] = [];
  panel: Panel = 'files';
  parent = '';
  search = '';
  grid = false;
  drag = false;
  invite = '';
  busy = false;
  error = '';
  progress = '';
  action?: Action;
  selected?: Entry;
  revoke = '';
  value = '';
  preview?: Preview;
  private previewRequest?: AbortController;

  ngOnInit() {
    void this.run(() => this.drive.init(this.google.nativeElement, () =>
      this.zone.run(() => this.run(() => this.load('')))));
  }

  ngOnDestroy() { this.logout(); }
  logout() { this.drive.logout(); this.error = ''; }

  async run(task: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.error = '';
    try { await task(); }
    catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      this.error = err instanceof Error ? err.message : 'Please retry.';
    }
    finally { this.busy = false; this.progress = ''; }
  }

  get mine() { return this.data?.email === this.data?.owner; }
  get editable() { return this.mine && this.panel === 'files'; }
  get entries() {
    const query = this.search.trim().toLowerCase();
    return (this.data?.items ?? []).filter(item =>
      (this.panel === 'bin' ? !!item.expires : !item.expires && (!!query || item.parent === this.parent))
      && item.name.toLowerCase().includes(query)
    ).sort((a, b) => b.kind.localeCompare(a.kind) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  path(id: string) {
    const parts: Entry[] = [];
    while (id) {
      const node = this.data?.items.find(i => i.id === id);
      if (!node) break;
      parts.unshift(node);
      id = node.parent;
    }
    return parts;
  }

  get destinations() {
    return this.data?.items.filter(i => !i.expires && i.kind === 'folder' &&
      !this.path(i.id).some(n => n.id === this.selected?.id))
      .map(i => ({ id: i.id, name: this.path(i.id).map(n => n.name).join(' / ') }));
  }

  size(bytes = 0) {
    const unit = Math.max(0, Math.min(4, Math.floor(Math.log10(bytes || 1) / 3)));
    return +(bytes / 1000 ** unit).toFixed(1) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit];
  }

  icon(entry: Entry) {
    if (entry.kind === 'folder') return 'folder';
    const ext = entry.name.split('.').pop()?.toLowerCase() || '';
    if (['jpg','jpeg','png','webp','gif','heic','heif','hif','dng','tif','tiff'].includes(ext)) return 'file-image';
    if (['mp4','webm','mov'].includes(ext)) return 'file-video';
    if (['mp3','wav','m4a'].includes(ext)) return 'file-audio';
    if (ext === 'pdf') return 'file-pdf';
    return 'file-lines';
  }

  private async load(owner = this.data?.owner || '') {
    this.data = await this.drive.list(owner);
    if (!this.data.items.some(i => i.id === this.parent && !i.expires)) this.parent = '';
  }

  reset(panel: Panel, parent = '') {
    this.panel = panel;
    this.parent = parent;
    this.search = '';
    this.error = '';
  }

  show(panel: Panel, owner = '') {
    void this.run(async () => {
      if (panel === 'people') await this.users();
      else await this.load(owner);
      this.reset(panel);
    });
  }

  refresh() {
    void this.run(() => this.panel === 'people' ? this.users() : this.load());
  }

  private async users(email = '', enabled = false) {
    const response = await this.drive.call<{ users: Member[] }>(email ? 'access' : 'users', { email, enabled });
    this.members = response.users;
    this.invite = '';
  }

  approve(email: string) { void this.run(() => this.users(email.trim(), true)); }

  ask(action: Action, item?: Entry, email = '') {
    this.error = '';
    this.action = action;
    this.selected = item;
    this.revoke = email;
    this.value = action === 'Rename' ? item!.name : action === 'Move' ? item!.parent : '';
    this.modal.nativeElement.showModal();
    setTimeout(() => this.modal.nativeElement.querySelector('input')?.select());
  }

  close() {
    this.previewRequest?.abort();
    this.previewRequest = undefined;
    this.modal.nativeElement.close();
    this.action = this.preview = this.selected = undefined;
    this.value = this.revoke = '';
  }

  confirm() {
    const id = this.selected?.id;
    const name = this.value.trim();
    switch (this.action) {
      case 'New folder': this.mutate('folder', { name, parent: this.parent }); break;
      case 'Rename': this.mutate('rename', { name, id }); break;
      case 'Move': this.mutate('move', { parent: this.value, id }); break;
      case 'Move to bin': this.mutate('trash', { id }); break;
      case 'Revoke access': void this.run(async () => { await this.users(this.revoke); this.close(); }); break;
    }
  }

  mutate(action: string, fields: object) {
    void this.run(async () => {
      await this.drive.call(action, fields);
      this.close();
      await this.load();
    });
  }

  open(item: Entry) {
    if (item.kind === 'folder') return this.reset('files', item.id);
    void this.run(async () => {
      const ext = item.name.split('.').pop()?.toLowerCase() || '';
      const inline = inlineExtensions.has(ext);
      this.previewRequest = new AbortController();
      const { signal } = this.previewRequest;
      this.preview = {};
      this.ask('Preview', item);
      const file = await this.drive.call<{ url: string; mime?: string }>(inline ? 'preview' : 'download',
        { id: item.id, owner: this.data!.owner });
      if (signal.aborted) return;
      if (inline) {
        this.preview = { ...file, pdf: file.mime === 'application/pdf'
          ? this.sanitizer.bypassSecurityTrustResourceUrl(file.url) : undefined };
        return;
      }
      try {
        const result = await localPreview(item, ext, file.url, signal);
        if (!signal.aborted) this.preview = result;
      } catch {
        if (!signal.aborted) this.previewFailed();
      }
    });
  }

  previewFailed() {
    if (this.preview) this.preview = { note: 'This browser could not display the file. The original is available to download.' };
  }

  download(item: Entry) {
    void this.run(async () => {
      const { url } = await this.drive.call<{ url: string }>('download', { id: item.id, owner: this.data!.owner });
      const link = document.createElement('a');
      link.href = url;
      link.rel = 'noreferrer';
      link.click();
    });
  }

  drop(event: DragEvent) {
    event.preventDefault();
    this.drag = false;
    if (event.dataTransfer?.files.length) this.upload(event.dataTransfer.files);
  }

  upload(files: FileList | null) {
    if (!files?.length || !this.editable) return;
    const queue = Array.from(files);
    const root = this.parent;
    void this.run(async () => {
      const folders = new Map<string, string>();
      try {
        for (const [index, file] of queue.entries()) {
          let parent = root;
          let path = '';
          for (const name of file.webkitRelativePath.split('/').slice(0, -1)) {
            path += '/' + name;
            if (!folders.has(path)) {
              const result = await this.drive.call<{ id: string }>('folder', { name, parent });
              folders.set(path, result.id);
            }
            parent = folders.get(path)!;
          }
          const report = (percent: number) => this.progress =
            (index + 1) + ' of ' + queue.length + ' · ' + file.name + ' · ' + percent + '%';
          report(0);
          await this.drive.upload(file, parent, report);
        }
      } finally {
        if (this.data) await this.load();
      }
    });
  }
}
