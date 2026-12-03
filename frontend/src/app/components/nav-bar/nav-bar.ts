import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';
import { CurrentUserService } from '../../services/current-user.service';
import { FirebaseAuthService } from '../../services/firebase-auth.service';
import { SessionStorageService } from '../../services/session-storage.service';
import { FLASHCARD_STATE_STORAGE_KEY } from '../learning-section/display-cards/display-cards';
import {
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
  private readonly sessionStorageService = inject(SessionStorageService);
  private readonly users = inject(CurrentUserService);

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
  readonly credits = this.users.credits;
  readonly isLoggingOut = signal(false);
  readonly logoutError = signal('');
  readonly menuOpen = signal(false);

  ngOnInit(): void {
    this.users.refreshCredits();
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
    LearningSection.clearInAppSessionFlag();
    this.sessionStorageService.removeItem(FLASHCARD_STATE_STORAGE_KEY);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(RESET_LEARNING_SESSION_EVENT));
    }
  }

  async logout(): Promise<void> {
    if (this.isLoggingOut()) return;
    this.isLoggingOut.set(true);
    this.logoutError.set('');

    try {
      await this.auth.signOut();
      this.users.credits.set(0);
      this.closeMenu();
      await this.router.navigate(['/auth/login'], { replaceUrl: true });
    } catch {
      this.logoutError.set('Nie udało się zakończyć wylogowania. Spróbuj ponownie.');
    } finally {
      this.isLoggingOut.set(false);
    }
  }
}
