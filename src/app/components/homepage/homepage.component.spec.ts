import { ComponentFixture, TestBed } from '@angular/core/testing';

import { HomepageComponent } from './homepage.component';

describe('HomepageComponent', () => {
  let component: HomepageComponent;
  let fixture: ComponentFixture<HomepageComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HomepageComponent]
    })
    .compileComponents();

    fixture = TestBed.createComponent(HomepageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('provides a keyboard-accessible animation toggle', () => {
    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('.motion');
    const state = toggle.getAttribute('aria-label');
    expect(toggle.hidden).toBeFalse();
    toggle.click();
    expect(toggle.getAttribute('aria-label')).toBe(state === 'Pause animation' ? 'Play animation' : 'Pause animation');
    toggle.click();
    expect(toggle.getAttribute('aria-label')).toBe(state);
  });

  it('expands individual roles and keeps the contact form reachable', () => {
    const host: HTMLElement = fixture.nativeElement;
    const roles = host.querySelectorAll('details');
    roles[1].querySelector('summary')!.click();
    expect(roles[1].open).toBeTrue();
    expect(roles[0].open).toBeFalse();
    expect(host.querySelector('#contact form')).toBeTruthy();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
