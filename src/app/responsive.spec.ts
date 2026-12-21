import { RecruiterComponent } from './components/recruiter.component';
import { EvaluationComponent } from './labs/evaluation.component';
import { ArchitectureComponent } from './labs/architecture.component';
import { fakeAsync, tick, TestBed } from '@angular/core/testing';
import { HomepageComponent } from './components/homepage/homepage.component';
import { StorageProjectComponent } from './components/storage-project.component';
import { StorageComponent } from './storage/storage.component';
import { Drive } from './storage/drive';

function checkWidths(host: HTMLElement) {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    for (const sheet of Array.from(document.styleSheets)) {
      const style = doc.createElement('style');
      style.textContent = Array.from(sheet.cssRules).map(rule => rule.cssText).join('\n');
      doc.head.append(style);
    }
    expect(doc.defaultView!.getComputedStyle(doc.body).boxSizing).toBe('border-box');
    doc.body.append(host.cloneNode(true));
    for (const width of [320, 390, 768, 1280]) {
      frame.width = String(width);
      const root = doc.documentElement;
      const offenders = Array.from(doc.querySelectorAll('*')).filter(el => el.getBoundingClientRect().right > width + 1);
      expect(root.scrollWidth).withContext('page width ' + width + ' ' + offenders.map(el => el.className || el.tagName).join(',')).toBeLessThanOrEqual(root.clientWidth + 1);
    }
  } finally { frame.remove(); }
}

describe('Portfolio and drive layouts', () => {
  it('fits the homepage and links to the public project', () => {
    const fixture = TestBed.createComponent(HomepageComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a[href="/projects/storage"]')).toBeTruthy();
    checkWidths(fixture.nativeElement);
  });

  it('simulates resuming and explains the selected architecture step', () => {
    const fixture = TestBed.createComponent(StorageProjectComponent);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const slider = host.querySelector('input')!;
    slider.value = '5';
    slider.dispatchEvent(new Event('input'));
    host.querySelectorAll<HTMLButtonElement>('.steps button')[3].click();
    fixture.detectChanges();
    expect(host.querySelector('output')?.textContent).toContain('16 MiB left');
    expect(host.querySelector('.detail')?.textContent).toContain('directly to S3');
    checkWidths(host);
  });

  it('pauses, resumes and resets a local upload simulation', fakeAsync(() => {
    const fixture = TestBed.createComponent(StorageProjectComponent);
    fixture.detectChanges();
    const demo = fixture.componentInstance;
    demo.toggle();
    tick(850);
    demo.toggle();
    tick(1200);
    expect(demo.saved).toBe(5);
    demo.toggle();
    tick(850);
    expect(demo.saved).toBe(6);
    expect(demo.running).toBeFalse();
    demo.toggle();
    expect(demo.saved).toBe(0);
  }));

  it('fits an open drive with filters, analytics and long names', async () => {
    spyOn(Drive.prototype,'init').and.resolveTo();
    const fixture = TestBed.createComponent(StorageComponent);
    const c = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    checkWidths(fixture.nativeElement);
    c.data = {owner:'me', email:'me', admin:true, revision:1, more:false, bytes:200,
      items:[{id:'one',kind:'file',name:'photo'.repeat(36)+'.jpg',parent:'',size:200,modified:1}]};
    for (const grid of [false,true]) {
      c.grid = grid;
      fixture.detectChanges();
      for (const details of fixture.nativeElement.querySelectorAll('details')) details.open = true;
      checkWidths(fixture.nativeElement);
    }
  });
});

describe('Engineering portfolio', () => {
  it('fits both labs at mobile and desktop widths', () => {
    const evaluation = TestBed.createComponent(EvaluationComponent);
    evaluation.detectChanges();
    checkWidths(evaluation.nativeElement);
    const architecture = TestBed.createComponent(ArchitectureComponent);
    architecture.detectChanges();
    checkWidths(architecture.nativeElement);
  });

  it('shows role-specific experience and prints the selection', () => {
    const fixture = TestBed.createComponent(RecruiterComponent);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    checkWidths(host);
    expect(host.querySelector('a[href="/Biraj-Tiwari-Resume.pdf"]')).toBeTruthy();
    const options = host.querySelectorAll<HTMLButtonElement>('.filters button');
    options[1].click();
    fixture.detectChanges();
    expect(host.textContent).toContain('vgbench');
    expect(host.textContent).not.toContain('Caterpillar');
    options[2].click();
    fixture.detectChanges();
    expect(host.textContent).toContain('Caterpillar');
    expect(host.textContent).not.toContain('vgbench');
    checkWidths(host);
    const print = spyOn(window, 'print');
    host.querySelector<HTMLButtonElement>('.actions button')!.click();
    expect(print).toHaveBeenCalled();
  });
});
