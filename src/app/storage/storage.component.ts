import { Component, ElementRef, NgZone, ViewChild, inject, OnInit, OnDestroy, HostListener } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer } from '@angular/platform-browser';
import { Drive, Entry, Listing, Member } from './drive';
import { inlineExtensions, localPreview, Preview } from './preview';
import { ReportPage, summary, UploadBatch, UploadResult } from './uploads';

type Panel = 'files' | 'bin' | 'people' | 'history' | 'starred' | 'recent';
type Action = 'New folder' | 'Rename' | 'Move' | 'Move to bin' | 'Revoke access' | 'Preview' | 'Delete forever';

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
  private downloads = new Set<string>();
  readonly pending = new Map<string, string>();
  private cleanupTimer?: number;
  private drive = new Drive(() => this.zone.run(() => {
    this.close();
    this.downloads.clear();
    this.pending.clear();
    clearTimeout(this.cleanupTimer);
    this.data = undefined;
    this.members = [];
    this.batch = undefined;
    this.reports = [];
    this.notice = '';
    this.reset('files');
    this.invite = '';
  }));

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
  batch?: UploadBatch;
  reports: { date: number; rows: UploadResult[]; counts: ReturnType<typeof summary> }[] = [];
  sort = 'name';
  notice = '';
  resultFilter = '';
  readonly outcomes = ['uploaded', 'skipped', 'failed', 'cancelled'] as const;
  private readonly labels = {
    files: 'My files', bin: 'Recycle bin', starred: 'Starred', recent: 'Recent',
    people: 'Access', history: 'Upload history'
  };

  get heading() { return this.labels[this.panel]; }
  get uploadCounts() { return summary(this.batch?.rows || []); }
  get resultRows() {
    return this.batch?.rows.filter(row => !this.resultFilter || row.status === this.resultFilter);
  }

  @HostListener('window:beforeunload', ['$event'])
  warnOnLeave(event: BeforeUnloadEvent) {
    if (this.batch?.running || this.pending.size) {
      event.preventDefault();
      event.returnValue = true;
    }
  }
  action?: Action;
  selected?: Entry;
  revoke = '';
  value = '';
  preview?: Preview;
  private previewRequest?: AbortController;

  ngOnInit() {
    void this.run(() => this.drive.init(this.google.nativeElement, () =>
      this.zone.run(() => this.run(async () => {
        try { await this.load(''); }
        catch (error) {
          // A transient list error must not leave the login button unresponsive.
          if (!this.drive.signal.aborted) this.drive.logout(false);
          throw error;
        }
      }))));
  }

  ngOnDestroy() { this.drive.destroy(); }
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
    finally { this.busy = false; }
  }

  get mine() { return this.data?.email === this.data?.owner; }
  get editable() { return this.mine && this.panel === 'files'; }
  get entries() {
    const query = this.search.trim().toLowerCase();
    const recent = Date.now() / 1000 - 30 * 86400;
    return (this.data?.items ?? []).filter(item => {
      if (!item.name.toLowerCase().includes(query)) return false;
      if (this.panel === 'bin') return !!item.expires;
      if (item.expires) return false;
      if (this.panel === 'starred') return item.starred;
      if (this.panel === 'recent') return item.kind === 'file' && item.modified >= recent;
      return !!query || item.parent === this.parent;
    }).sort((a, b) => {
      if (this.sort === 'date') return b.modified - a.modified;
      if (this.sort === 'size') return (b.size || 0) - (a.size || 0);
      return b.kind.localeCompare(a.kind) || a.name.localeCompare(b.name, undefined, { numeric: true });
    });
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

  private async load(owner = this.data?.owner || '', background = false) {
    const page = await this.drive.list(owner);
    // A slow update in another panel must never switch the selected drive.
    if (background && this.data?.owner !== page.owner) return;
    if (this.data?.owner === page.owner && page.revision < this.data.revision) return;
    const finished = this.data?.owner === page.owner && this.data.cleanupItems && !page.cleanupItems;
    this.data = page;
    if (!this.data.items.some(i => i.id === this.parent && !i.expires)) this.parent = '';
    if (finished) this.notice = 'Background deletion complete.';
    this.watchCleanup();
  }

  private watchCleanup(delay = 4000) {
    clearTimeout(this.cleanupTimer);
    const page = this.data;
    if (!page?.cleanupItems) return;
    this.cleanupTimer = window.setTimeout(async () => {
      if (!document.hidden && !this.busy) {
        try { await this.load(page.owner, true); }
        catch { /* Keep the last confirmed totals and retry while signed in. */ }
      }
      if (this.data?.owner === page.owner && this.data.cleanupItems === page.cleanupItems) {
        this.watchCleanup(Math.min(delay * 2, 120000));
      }
    }, delay);
  }

  reset(panel: Panel, parent = '') {
    if (panel !== this.panel) this.sort = panel === 'recent' ? 'date' : 'name';
    this.panel = panel;
    this.notice = '';
    this.parent = parent;
    this.search = '';
    this.error = '';
  }

  show(panel: Panel, owner = '') {
    void this.run(async () => {
      if (panel === 'people') await this.users();
      else if (panel === 'history') await this.history();
      else await this.load(owner);
      this.reset(panel);
    });
  }

  refresh() {
    void this.run(() => this.panel === 'people' ? this.users() : this.load());
  }

  private async history() {
    const byBatch = new Map<string, UploadResult[]>();
    let cursor: string | undefined;
    do {
      const page: ReportPage = await this.drive.call('history', { cursor });
      for (const { batch, rows } of page.parts) {
        const items = byBatch.get(batch) || [];
        // The API reads the newest part first.
        items.unshift(...rows);
        byBatch.set(batch, items);
      }
      cursor = page.cursor;
    } while (cursor);
    this.reports = Array.from(byBatch, ([id, rows]) => ({
      date: Number(id.slice(0, 13)), rows, counts: summary(rows)
    }));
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
      case 'Delete forever':
        this.mutate('delete', { id, confirm: true, expires: this.selected!.expires });
        break;
      case 'Move to bin': this.mutate('trash', { id }); break;
      case 'Revoke access': void this.run(async () => { await this.users(this.revoke); this.close(); }); break;
    }
  }

  private async background(id: string, status: string, task: () => Promise<void>) {
    if (this.pending.has(id)) return;
    this.pending.set(id, status);
    this.error = '';
    const signal = this.drive.signal;
    try { await task(); }
    catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      this.error = err instanceof Error ? err.message : 'Please retry.';
    } finally {
      if (signal === this.drive.signal) this.pending.delete(id);
    }
  }

  mutate(action: string, fields: { id?: string; [key: string]: unknown }) {
    const status: Record<string, string> = {
      delete: 'Requesting deletion…', trash: 'Moving to bin…', restore: 'Restoring…', star: 'Saving…'
    };
    if (fields.id && status[action] && this.data && this.mine) {
      const owner = this.data.owner;
      if (this.action) this.close();
      this.notice = '';
      void this.background(fields.id, status[action], async () => {
        await this.drive.call(action, fields);
        if (this.data?.owner !== owner) return;
        if (action === 'delete') this.notice = 'Deletion accepted. You can close this tab.';
        await this.load(owner, true);
      });
      return;
    }
    void this.run(async () => {
      await this.drive.call(action, fields);
      this.notice = '';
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
    if (this.downloads.has(item.id) &&
        !window.confirm('You already requested “' + item.name + '” in this tab. Download it again?')) return;
    void this.background(item.id, 'Preparing download…', async () => {
      const { url } = await this.drive.call<{ url: string }>('download', { id: item.id, owner: this.data!.owner });
      const link = document.createElement('a');
      link.href = url;
      link.rel = 'noreferrer';
      link.click();
      this.downloads.add(item.id);
    });
  }

  drop(event: DragEvent) {
    event.preventDefault();
    this.drag = false;
    if (event.dataTransfer?.files.length) this.upload(event.dataTransfer.files);
  }

  upload(files: FileList | null) {
    if (!files?.length || !this.editable || this.busy || this.batch?.running) return;
    void this.startBatch(Array.from(files), this.parent);
  }

  retry() {
    const last = this.batch;
    if (!last || last.running) return;
    const files = last.rows.filter(row => row.status === 'failed' || row.status === 'cancelled');
    if (files.length) void this.startBatch(files.map(row => row.file), last.root);
  }

  private async startBatch(files: File[], root: string) {
    this.error = this.notice = this.resultFilter = '';
    const batch = this.batch = new UploadBatch(this.drive, files, root);
    await batch.start();
    if (!this.data || batch !== this.batch) return;
    if (this.panel === 'history') this.show('history');
    else if (this.mine && this.panel !== 'people') this.refresh();
  }
}
