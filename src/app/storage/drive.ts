export interface Entry {
  id: string;
  name: string;
  kind: 'file' | 'folder';
  size?: number;
  parent: string;
  modified: number;
  expires?: number;
  starred?: boolean;
  sourceName?: string;
}

export interface Member { email: string; enabled: boolean }
export interface Listing {
  items: Entry[];
  email: string;
  owner: string;
  admin: boolean;
  analytics?: boolean;
  bytes: number;
  quota?: number;
  reserved?: number;
  binBytes?: number;
  cleanupBytes?: number;
  cleanupItems?: number;
  cleanupTotal?: number;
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

class ListingChanged extends Error {}

export class Drive {
  private token = '';
  private endpoint = '';
  private bucket = '';
  private expiry?: number;
  private abort = new AbortController();
  private channel?: BroadcastChannel;
  private session = '';
  private verified = false;
  private expiresAt = 0;
  private sessionKey = '';

  get signal() { return this.abort.signal; }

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
    this.sessionKey = 'biraj-storage-' + config.clientId;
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
    const signIn = (credential: string, session: string) => {
      if (this.token || !credential || !session) return;
      // This timer only clears the UI. The API verifies every credential and allowlist entry.
      try {
        const payload = credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        this.expiresAt = JSON.parse(atob(payload)).exp * 1000;
      } catch { return; }
      if (!Number.isFinite(this.expiresAt) || this.expiresAt <= Date.now()) return;
      this.token = credential;
      this.session = session;
      this.abort = new AbortController();
      this.expiry = window.setTimeout(() => this.logout(false), this.expiresAt - Date.now());
      signedIn();
      return true;
    };
    google.initialize({
      client_id: config.clientId,
      callback: ({ credential }) => signIn(credential, crypto.randomUUID())
    });
    google.renderButton(target, { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with' });
    // Run after the component finishes setting up the login button. Restoring
    // from this tab still requires a successful authenticated list request.
    try {
      const saved = sessionStorage.getItem(this.sessionKey);
      if (saved) {
        const { token, session } = JSON.parse(saved);
        window.setTimeout(() => {
          if (!this.signal.aborted && !this.token && !signIn(token, session)) this.forgetSession();
        });
      }
    } catch { this.forgetSession(); }
    // Only an already verified tab responds.
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = this.channel = new BroadcastChannel(this.sessionKey);
      const request = crypto.randomUUID();
      const until = Date.now() + 3000;
      channel.onmessage = ({ data }) => {
        if (data?.type === 'request' && this.verified && this.expiresAt > Date.now()) {
          channel.postMessage({ type: 'session', request: data.request, token: this.token, session: this.session });
        } else if (data?.type === 'session' && data.request === request && Date.now() < until && !this.abort.signal.aborted) {
          signIn(data.token, data.session);
        } else if (data?.type === 'logout' && this.session && this.session === data.session) {
          this.logout(false);
        }
      };
      window.setTimeout(() => {
        if (this.channel === channel && !this.token) channel.postMessage({ type: 'request', request });
      });
    }
  }

  private forgetSession() {
    try { sessionStorage.removeItem(this.sessionKey); } catch { /* Storage disabled. */ }
  }

  destroy() {
    this.channel?.close();
    this.channel = undefined;
    this.logout(false);
  }

  logout(notify = true) {
    this.forgetSession();
    if (notify && this.session) this.channel?.postMessage({ type: 'logout', session: this.session });
    this.session = '';
    this.verified = false;
    clearTimeout(this.expiry);
    this.abort.abort();
    this.token = '';
    window.google?.accounts.id.disableAutoSelect();
    this.ended();
  }

  async call<T>(action: string, fields: object = {}, attempt = 0): Promise<T> {
    const signal = this.signal;
    signal.throwIfAborted();
    const response = await fetch(this.endpoint, {
      method: 'POST', signal,
      headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...fields })
    });
    signal.throwIfAborted();
    if (response.status === 401 || response.status === 403) {
      // Logout cancels the response body, so handle authorization from the status alone.
      this.logout();
      throw new Error(response.status === 403
        ? 'You are not authorized to access File Storage. Please contact the site owner for access.'
        : 'You are not authorized to access File Storage. Please sign in again or contact the site owner for access.');
    }
    const result = await response.json();
    signal.throwIfAborted();
    if (action === 'list' && response.status === 409 && 'offset' in fields) {
      // A worker may have advanced the revision. Retrying this offset would
      // keep requesting the same obsolete snapshot.
      throw new ListingChanged(result.error);
    }
    if (attempt < 4 && (response.status === 429 ||
        (response.status === 409 && result.error?.startsWith('Drive changed')))) {
      await new Promise(resolve => setTimeout(resolve, 200 * 2 ** attempt + Math.random() * 150));
      signal.throwIfAborted();
      return this.call<T>(action, fields, attempt + 1);
    }
    if (!response.ok) throw new Error(result.error || 'Please sign in again or retry.');
    for (const file of result.urls ?? (result.url ? [result] : [])) {
      if (new URL(file.url).origin !== this.bucket) throw new Error('Unexpected storage URL.');
    }
    return result;
  }

  async list(owner: string, attempt = 0): Promise<Listing> {
    const signal = this.signal;
    const page = await this.call<Listing>('list', { owner });
    try {
      while (page.more) {
        signal.throwIfAborted();
        const next = await this.call<Listing>('list', {
          owner, revision: page.revision, offset: page.items.length
        });
        page.items.push(...next.items);
        page.more = next.more;
      }
    } catch (err) {
      signal.throwIfAborted();
      if (err instanceof ListingChanged && attempt < 2) return this.list(owner, attempt + 1);
      throw err;
    }
    signal.throwIfAborted();
    this.verified = true;
    try {
      sessionStorage.setItem(this.sessionKey, JSON.stringify({ token: this.token, session: this.session }));
    } catch { /* Keep this session in memory if the browser blocks storage. */ }
    return page;
  }

}
