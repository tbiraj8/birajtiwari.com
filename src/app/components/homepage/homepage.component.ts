import { GithubComponent } from '../github.component';
import { AskComponent } from '../../ask/ask.component';
import { horizon } from './horizon';
import { FormsModule, NgForm } from '@angular/forms';
import { Component, ElementRef, NgZone, OnDestroy, AfterViewInit, ViewChild } from '@angular/core';
import { isAxiosError } from 'axios';
import { ApiService } from '../../../service/api.service';

interface Turnstile {
  render(container: HTMLElement, options: {
    sitekey: string;
    action: string;
    size: string;
    callback: (token: string) => void;
    'expired-callback': () => void;
    'error-callback': () => void;
  }): string;
  reset(id: string): void;
  remove(id: string): void;
}

declare global {
  interface Window { turnstile?: Turnstile }
}

@Component({
  selector: 'app-homepage',
  standalone: true,
  imports: [FormsModule, AskComponent, GithubComponent],
  templateUrl: './homepage.component.html',
  styleUrls: ['../public-nav.scss', './homepage.component.scss', './story.scss', '../folder.scss']
})
export class HomepageComponent implements AfterViewInit, OnDestroy {
  @ViewChild('sky') sky!: ElementRef<HTMLCanvasElement>;
  @ViewChild('motion') motion!: ElementRef<HTMLButtonElement>;
  private stopMotion?: () => void;
  @ViewChild('challenge') challenge!: ElementRef<HTMLElement>;
  formData = { name: '', email: '', message: '', website: '' };
  isLoading = false;
  feedback = '';
  readonly year = new Date().getFullYear();
  readonly siteKey = document.querySelector<HTMLMetaElement>('meta[name="turnstile-site-key"]')?.content.trim();
  token = '';
  private widget?: string;
  private script?: HTMLScriptElement;

  constructor(private apiService: ApiService, private zone: NgZone) {}

  ngAfterViewInit() {
    this.stopMotion = this.zone.runOutsideAngular(() => horizon(this.sky.nativeElement, this.motion.nativeElement));
    const sitekey = this.siteKey;
    if (!sitekey) return;
    const failed = () => this.zone.run(() => {
      this.token = '';
      this.feedback = 'Verification could not load. Refresh the page or use the email link.';
    });
    const render = () => {
      if (!window.turnstile) return failed();
      this.widget = window.turnstile.render(this.challenge.nativeElement, {
        sitekey, action: 'contact', size: 'compact',
        callback: token => this.zone.run(() => { this.token = token; if (this.feedback.startsWith('Verification')) this.feedback = ''; }),
        'expired-callback': () => this.zone.run(() => { this.token = ''; }),
        'error-callback': failed
      });
    };
    if (window.turnstile) return render();
    const script = this.script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.onload = render;
    script.onerror = failed;
    document.head.append(script);
  }

  ngOnDestroy() {
    this.stopMotion?.();
    if (this.widget) window.turnstile?.remove(this.widget);
    if (this.script) {
      this.script.onload = this.script.onerror = null;
      this.script.remove();
    }
  }

  async onSubmit(form: NgForm) {
    if (form.invalid || this.isLoading || (this.siteKey && !this.token)) return;
    if (!/\p{L}/u.test(this.formData.message)) {
      this.feedback = 'Please include a few words about your inquiry.';
      return;
    }
    this.isLoading = true;
    this.feedback = '';
    try {
      const response = await this.apiService.callApi({ ...this.formData, turnstile: this.token });
      form.resetForm({ name: '', email: '', message: '', website: '' });
      const id = response.data?.reference;
      this.feedback = 'Thanks! Your message has been sent.' + (id ? ' Reference ' + id : '');
    } catch (error) {
      const response = isAxiosError(error) ? error.response : undefined;
      this.feedback = response?.status === 429
        ? 'Too many attempts. Please wait a minute and try again.'
        : response?.data?.message || 'Your message could not be sent. Please try again or use the email link.';
    } finally {
      this.isLoading = false;
      if (this.widget) {
        this.token = '';
        window.turnstile?.reset(this.widget);
      }
    }
  }
}
