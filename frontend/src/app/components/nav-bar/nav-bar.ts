import {
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';
import { CurrentUserService } from '../../services/current-user.service';
import { FirebaseAuthService } from '../../services/firebase-auth.service';
import { LocalStorageService } from '../../services/local-storage.service';
import { SessionStorageService } from '../../services/session-storage.service';
import { BlackjackExitService } from '../../services/blackjack-exit.service';
import { SoundEffectsService } from '../../services/sound-effects.service';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideVolume2, lucideVolumeX } from '@ng-icons/lucide';
import {
  BLACKJACK_ACTIVE_GAME_STORAGE_KEY,
  FLASHCARD_BROWSER_PAGE_STORAGE_KEY,
  FLASHCARD_STATE_STORAGE_KEY,
  GAME_SECTION_STATE_STORAGE_KEY,
  LEADERBOARD_STATE_STORAGE_KEY,
  LEARNING_VIEW_STORAGE_KEY,
  RESET_LEARNING_SESSION_EVENT,
  WORKSPACE_LAYOUT_STORAGE_KEY,
  clearInAppSessionFlag,
} from '../../services/app-storage-keys';

@Component({
  imports: [RouterLink, NgIcon],
  providers: [provideIcons({ lucideVolume2, lucideVolumeX })],
  selector: 'nav-bar',
  styleUrl: './nav-bar.css',
  templateUrl: './nav-bar.html',
})
export class NavBar implements OnInit {
  private readonly auth = inject(FirebaseAuthService);
  private readonly router = inject(Router);
  private readonly localStorageService = inject(LocalStorageService);
  private readonly sessionStorageService = inject(SessionStorageService);
  private readonly users = inject(CurrentUserService);
  private readonly blackjackExit = inject(BlackjackExitService);
  private readonly soundEffects = inject(SoundEffectsService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  readonly isDashboardRoute = computed(
    () => this.currentUrl().split('?')[0].split('#')[0] === '/dashboard',
  );

  readonly userSignedIn = this.users.isSignedIn;
  readonly credits = this.users.credits;
  readonly isLoggingOut = signal(false);
  readonly logoutError = signal('');
  readonly menuOpen = signal(false);
  readonly soundVolume = this.soundEffects.volume;
  readonly soundMuted = this.soundEffects.muted;

  setSoundVolume(value: string): void {
    this.soundEffects.setVolume(Number(value));
  }

  toggleSoundMute(): void {
    this.soundEffects.toggleMute();
  }
  readonly easterEggOpen = signal(false);

  private logoClickCount = 0;
  private logoClickResetTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.clearLogoClickTimer());
    this.users
      .getMe()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ error: () => this.users.clearMe() });
  }

  toggleMenu(): void {
    this.menuOpen.update((open) => !open);
  }

  closeMenu(): void {
    this.menuOpen.set(false);
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    if (typeof window !== 'undefined' && window.innerWidth > 1040 && this.menuOpen()) {
      this.menuOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeMenu();
    this.closeEasterEgg();
  }

  closeEasterEgg(): void {
    this.easterEggOpen.set(false);
  }

  private clearLogoClickTimer(): void {
    if (this.logoClickResetTimer !== null) {
      clearTimeout(this.logoClickResetTimer);
      this.logoClickResetTimer = null;
    }
  }

  private trackLogoEasterEggClick(): void {
    this.clearLogoClickTimer();
    this.logoClickCount += 1;
    if (this.logoClickCount >= 7) {
      this.logoClickCount = 0;
      this.easterEggOpen.set(true);
      return;
    }
    this.logoClickResetTimer = setTimeout(() => {
      this.logoClickCount = 0;
      this.logoClickResetTimer = null;
    }, 3000);
  }

  resetLearningSession(): void {
    this.closeMenu();
    this.clearPersistedViews();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(RESET_LEARNING_SESSION_EVENT));
    }
  }

  private clearPersistedViews(): void {
    clearInAppSessionFlag();
    this.sessionStorageService.removeItem(FLASHCARD_STATE_STORAGE_KEY);
    this.localStorageService.removeItem(LEARNING_VIEW_STORAGE_KEY);
    this.localStorageService.removeItem(FLASHCARD_BROWSER_PAGE_STORAGE_KEY);
    this.localStorageService.removeItem(GAME_SECTION_STATE_STORAGE_KEY);
    this.localStorageService.removeItem(BLACKJACK_ACTIVE_GAME_STORAGE_KEY);
    this.localStorageService.removeItem(LEADERBOARD_STATE_STORAGE_KEY);
    this.localStorageService.removeItem(WORKSPACE_LAYOUT_STORAGE_KEY);
  }

  navigateWithExit(event: Event, path: string): void {
    event.preventDefault();
    this.closeMenu();
    this.blackjackExit.requestExit(() => {
      void this.router.navigate([path]);
    });
  }

  navigateHome(event: Event): void {
    event.preventDefault();
    this.closeMenu();
    this.trackLogoEasterEggClick();
    this.blackjackExit.requestExit(() => {
      this.resetLearningSession();
      void this.router.navigate(['/home'], { replaceUrl: true });
    });
  }

  async logout(): Promise<void> {
    if (this.isLoggingOut()) return;
    this.closeMenu();
    await new Promise<void>((resolve) => {
      this.blackjackExit.requestExit(
        () => {
          void this.performLogout().finally(resolve);
        },
        () => resolve(),
      );
    });
  }

  private async performLogout(): Promise<void> {
    this.isLoggingOut.set(true);
    this.logoutError.set('');

    try {
      await this.auth.signOut();
      this.users.clearMe();
      this.clearPersistedViews();
      await this.router.navigate(['/auth/login'], { replaceUrl: true });
    } catch {
      this.logoutError.set('Nie udało się zakończyć wylogowania. Spróbuj ponownie.');
    } finally {
      this.isLoggingOut.set(false);
    }
  }
}
