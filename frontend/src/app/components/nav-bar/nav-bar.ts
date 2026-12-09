import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';
import { CurrentUserService } from '../../services/current-user.service';
import { FirebaseAuthService } from '../../services/firebase-auth.service';
import { LocalStorageService } from '../../services/local-storage.service';
import { SessionStorageService } from '../../services/session-storage.service';
import { BlackjackExitService } from '../../services/blackjack-exit.service';
import { GAME_SECTION_STATE_STORAGE_KEY } from '../game-section/game-section';
import { BLACKJACK_ACTIVE_GAME_STORAGE_KEY } from '../game-section/games/blackjack-components/blackjack/blackjack';
import { FLASHCARD_STATE_STORAGE_KEY } from '../learning-section/display-cards/display-cards';
import { FLASHCARD_BROWSER_PAGE_STORAGE_KEY } from '../learning-section/flashcard-browser/flashcard-browser';
import { LEADERBOARD_COINS_STATE_KEY } from '../learning-section/leaderboard/leaderboard_coins/leaderboard_coins';
import { LEADERBOARD_QUESTIONS_STATE_KEY } from '../learning-section/leaderboard/leaderboard_questions/leaderboard_questions';
import {
  LEARNING_VIEW_STORAGE_KEY,
  LearningSection,
  RESET_LEARNING_SESSION_EVENT,
} from '../learning-section/learning-section';

@Component({
  imports: [RouterLink],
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

  ngOnInit(): void {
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
  }

  resetLearningSession(): void {
    this.closeMenu();
    this.clearPersistedViews();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(RESET_LEARNING_SESSION_EVENT));
    }
  }

  private clearPersistedViews(): void {
    LearningSection.clearInAppSessionFlag();
    this.sessionStorageService.removeItem(FLASHCARD_STATE_STORAGE_KEY);
    this.localStorageService.removeItem(LEARNING_VIEW_STORAGE_KEY);
    this.localStorageService.removeItem(FLASHCARD_BROWSER_PAGE_STORAGE_KEY);
    this.localStorageService.removeItem(GAME_SECTION_STATE_STORAGE_KEY);
    this.localStorageService.removeItem(BLACKJACK_ACTIVE_GAME_STORAGE_KEY);
    this.localStorageService.removeItem(LEADERBOARD_COINS_STATE_KEY);
    this.localStorageService.removeItem(LEADERBOARD_QUESTIONS_STATE_KEY);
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
