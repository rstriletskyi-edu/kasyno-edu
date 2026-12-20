import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NavBar } from './nav-bar';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { of } from 'rxjs';
import { CurrentUserService } from '../../services/current-user.service';
import { FirebaseAuthService } from '../../services/firebase-auth.service';
import { FLASHCARD_STATE_STORAGE_KEY } from '../learning-section/display-cards/display-cards';
import { RESET_LEARNING_SESSION_EVENT } from '../learning-section/learning-section';
import { SoundEffectsService } from '../../services/sound-effects.service';

describe('NavBar', () => {
  let component: NavBar;
  let fixture: ComponentFixture<NavBar>;
  let signOut: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.spyOn>;
  const isSignedIn = signal(true);

  beforeEach(async () => {
    signOut = vi.fn().mockResolvedValue(undefined);
    isSignedIn.set(true);
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'home', children: [] },
          { path: 'dashboard', children: [] },
        ]),
        { provide: FirebaseAuthService, useValue: { signOut } },
        {
          provide: CurrentUserService,
          useValue: {
            credits: signal(0),
            isSignedIn,
            getMe: vi.fn().mockReturnValue(of({ profile: { credits: 0 } })),
            clearMe: vi.fn(),
          },
        },
      ],
      imports: [NavBar],
    }).compileComponents();

    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(NavBar);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => vi.restoreAllMocks());

  it('signs out from Firebase and redirects to login when clicked', async () => {
    fixture.nativeElement.querySelector('.logout-btn').click();
    await fixture.whenStable();
    expect(signOut).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith(['/auth/login'], { replaceUrl: true });
    expect(component.logoutError()).toBe('');
  });

  it('waits for Firebase sign-out and prevents duplicate submissions', async () => {
    let complete!: () => void;
    signOut.mockReturnValue(new Promise<void>((resolve) => (complete = resolve)));
    const pending = component.logout();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.logout-btn').disabled).toBe(true);
    await component.logout();
    expect(signOut).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();

    complete();
    await pending;
    expect(navigate).toHaveBeenCalledWith(['/auth/login'], { replaceUrl: true });
    expect(component.isLoggingOut()).toBe(false);
  });

  it('shows a safe error and allows retry if sign-out fails', async () => {
    signOut.mockRejectedValueOnce(new Error('sensitive SDK failure details'));
    await component.logout();
    await fixture.whenStable();
    expect(navigate).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(
      'Spróbuj ponownie',
    );
    expect(fixture.nativeElement.textContent).not.toContain('sensitive SDK failure details');
    expect(component.isLoggingOut()).toBe(false);

    await component.logout();
    expect(navigate).toHaveBeenCalledOnce();
    expect(component.logoutError()).toBe('');
  });

  it('clears saved flashcard state from sessionStorage and dispatches reset-learning-session event when clicking nav-logo', () => {
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    sessionStorage.setItem(
      FLASHCARD_STATE_STORAGE_KEY,
      JSON.stringify({ sessionId: 'session-123' }),
    );
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

    const homeLogoLink = fixture.nativeElement.querySelector(
      'a.nav-logo[routerLink="/home"]',
    ) as HTMLElement;
    expect(homeLogoLink).toBeTruthy();
    homeLogoLink.click();

    expect(sessionStorage.getItem(FLASHCARD_STATE_STORAGE_KEY)).toBeNull();
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: RESET_LEARNING_SESSION_EVENT }),
    );
  });

  it('toggles mobile hamburger menu and closes it on link click or Escape', () => {
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);

    const hamburgerBtn = fixture.nativeElement.querySelector('.hamburger-btn') as HTMLButtonElement;
    const navRight = fixture.nativeElement.querySelector('.nav-right') as HTMLElement;

    expect(hamburgerBtn).toBeTruthy();
    expect(component.menuOpen()).toBe(false);
    expect(navRight.classList.contains('menu-open')).toBe(false);

    hamburgerBtn.click();
    fixture.detectChanges();
    expect(component.menuOpen()).toBe(true);
    expect(navRight.classList.contains('menu-open')).toBe(true);

    const accountLink = fixture.nativeElement.querySelector(
      'a.nav-btn[routerLink="/dashboard"]',
    ) as HTMLElement;
    accountLink.click();
    fixture.detectChanges();
    expect(component.menuOpen()).toBe(false);

    hamburgerBtn.click();
    fixture.detectChanges();
    expect(component.menuOpen()).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(component.menuOpen()).toBe(false);
  });

  it('updates and mutes sound effects from the navigation bar', () => {
    const soundEffects = TestBed.inject(SoundEffectsService);
    const slider = fixture.nativeElement.querySelector('.sound-volume-slider') as HTMLInputElement;
    const muteButton = fixture.nativeElement.querySelector('.sound-toggle') as HTMLButtonElement;

    slider.value = '0.25';
    slider.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(soundEffects.volume()).toBe(0.25);

    muteButton.click();
    fixture.detectChanges();
    expect(soundEffects.muted()).toBe(true);
    expect(muteButton.getAttribute('aria-label')).toBe('Włącz dźwięki');

    muteButton.click();
    fixture.detectChanges();
    expect(soundEffects.muted()).toBe(false);
    expect(slider.value).toBe('0.25');
  });

  it('hides wallet badge on /dashboard route and shows it on other routes', async () => {
    const router = TestBed.inject(Router);
    navigate.mockRestore();

    await router.navigateByUrl('/home');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.nav-wallet')).not.toBeNull();

    await router.navigateByUrl('/dashboard');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.nav-wallet')).toBeNull();
  });

  it('hides wallet and logout for a signed-out user and reacts to state changes', async () => {
    const router = TestBed.inject(Router);
    navigate.mockRestore();
    await router.navigateByUrl('/home');

    isSignedIn.set(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.nav-wallet')).toBeNull();
    expect(fixture.nativeElement.querySelector('.logout-btn')).toBeNull();

    isSignedIn.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.nav-wallet')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.logout-btn')).not.toBeNull();
  });

  it('opens the easter egg photo modal after 7 clicks on the navbar logo and closes via button or Escape', () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      const logo = fixture.nativeElement.querySelector('a.nav-logo') as HTMLElement;

      for (let i = 0; i < 6; i++) {
        logo.click();
      }
      fixture.detectChanges();
      expect(component.easterEggOpen()).toBe(false);
      expect(fixture.nativeElement.querySelector('.easter-egg-modal')).toBeNull();

      logo.click();
      fixture.detectChanges();
      expect(component.easterEggOpen()).toBe(true);

      const img = fixture.nativeElement.querySelector('.easter-egg-image') as HTMLImageElement;
      expect(img).not.toBeNull();
      expect(img.getAttribute('src')).toBe('/easter-egg.jpg');

      const closeBtn = fixture.nativeElement.querySelector(
        '.easter-egg-close',
      ) as HTMLButtonElement;
      closeBtn.click();
      fixture.detectChanges();
      expect(component.easterEggOpen()).toBe(false);

      // Click streak resets after timeout so 6 clicks + pause + 1 click does not trigger.
      for (let i = 0; i < 6; i++) {
        logo.click();
      }
      vi.advanceTimersByTime(3100);
      logo.click();
      fixture.detectChanges();
      expect(component.easterEggOpen()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
