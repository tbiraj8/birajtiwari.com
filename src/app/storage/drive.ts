export interface Entry {
  id: string;
  name: string;
  kind: 'file' | 'folder';
  size?: number;
  parent: string;
  modified: number;
  expires?: number;
}

export interface Member { email: string; enabled: boolean }
export interface Listing {
  items: Entry[];
  email: string;
  owner: string;
  admin: boolean;
  bytes: number;
  more: boolean;
  revision: number;
}

interface GoogleIdentity {
  initialize(settings: { client_id: string; callback: (result: { credential: string }) => void }): void;
  renderButton(target: HTMLElement, options: Record<string, string>): void;
  disableAutoSelect(): void;
}

declare global {
  interface Window { google?: { accounts: { id: GoogleIdentity } } }
}

export class Drive {
  private token = '';
  private endpoint = '';
  private bucket = '';
  private expiry?: number;
  private abort = new AbortController();

  constructor(private ended: () => void) {}

  async init(target: HTMLElement, signedIn: () => void) {
    const config = await (await fetch('/storage.json', { cache: 'no-store' })).json();
    if (!/^[a-z0-9]+$/.test(config.apiId || '') ||
        !/^[a-z0-9-]+$/.test(config.bucket || '') ||
        !/^\d+-[\w-]+\.apps\.googleusercontent\.com$/.test(config.clientId || '')) {
      throw new Error('File Storage is awaiting Google sign-in and AWS setup.');
    }
    this.endpoint = 'https://' + config.apiId + '.execute-api.us-east-1.amazonaws.com/drive';
    this.bucket = 'https://' + config.bucket + '.s3.us-east-1.amazonaws.com';
    if (!window.google?.accounts?.id) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Google sign-in could not load. Refresh to retry.'));
        document.head.appendChild(script);
      });
    }
    const google = window.google!.accounts.id;
    google.initialize({
      client_id: config.clientId,
      callback: ({ credential }) => {
        // The expiry timer clears the UI. API Gateway independently verifies the token.
        const payload = credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        this.token = credential;
        this.abort = new AbortController();
        clearTimeout(this.expiry);
        this.expiry = window.setTimeout(() => this.logout(), JSON.parse(atob(payload)).exp * 1000 - Date.now());
        signedIn();
      }
    });
    google.renderButton(target, { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with' });
  }

  logout() {
    clearTimeout(this.expiry);
    this.abort.abort();
    this.token = '';
    window.google?.accounts.id.disableAutoSelect();
    this.ended();
  }

  async call<T>(action: string, fields: object = {}): Promise<T> {
    const response = await fetch(this.endpoint, {
      method: 'POST', signal: this.abort.signal,
      headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...fields })
    });
    if (response.status === 401 || response.status === 403) {
      // Logout cancels the response body, so handle authorization from the status alone.
      this.logout();
      throw new Error(response.status === 403
        ? 'You are not authorized to access File Storage. Please contact the site owner for access.'
        : 'You are not authorized to access File Storage. Please sign in again or contact the site owner for access.');
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Please sign in again or retry.');
    if (result.url && new URL(result.url).origin !== this.bucket) throw new Error('Unexpected storage URL.');
    return result;
  }

  async list(owner: string) {
    const page = await this.call<Listing>('list', { owner });
    while (page.more) {
      const next = await this.call<Listing>('list', {
        owner, revision: page.revision, offset: page.items.length
      });
      page.items.push(...next.items);
      page.more = next.more;
    }
    return page;
  }

  async upload(file: File, parent: string, progress: (percent: number) => void) {
    if (file.size > 5_000_000_000) throw new Error(file.name + ' exceeds the 5 GB limit.');
    const { id, url } = await this.call<{ id: string; url: string }>('upload', {
      parent, name: file.name, size: file.size
    });
    const signal = this.abort.signal;
    await new Promise<void>((resolve, reject) => {
      const request = new XMLHttpRequest();
      const cancel = () => request.abort();
      request.open('PUT', url);
      request.setRequestHeader('Content-Type', 'application/octet-stream');
      request.setRequestHeader('If-None-Match', '*');
      request.upload.onprogress = e => progress(Math.round(e.loaded / Math.max(file.size, 1) * 100));
      request.onloadend = () => {
        signal.removeEventListener('abort', cancel);
        if (request.status === 200) resolve();
        else reject(new Error('Upload failed for ' + file.name + '. Please retry.'));
      };
      signal.addEventListener('abort', cancel);
      request.send(file);
    });
    await this.call('complete', { id });
  }
}
