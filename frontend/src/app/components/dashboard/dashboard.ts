import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';

import { environment } from '../../../environments/environment';
import { CurrentUser, CurrentUserService } from '../../services/current-user.service';
import { FirebaseAuthService } from '../../services/firebase-auth.service';
import { UserStatsResponse, UserStatsService } from '../../services/user-stats.service';
import { GAME_DEFINITIONS } from '../game-section/game-section';
import { LearningSection } from '../learning-section/learning-section';

@Component({
  imports: [DecimalPipe],
  selector: 'dashboard',
  styleUrl: './dashboard.css',
  templateUrl: './dashboard.html',
})
export class Dashboard implements OnInit {
  private readonly auth = inject(FirebaseAuthService);
  private readonly users = inject(CurrentUserService);
  private readonly stats = inject(UserStatsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);

  /**
   * Wspólny słownik komunikatów błędów HTTP dla żądań w widoku Dashboard.
   * UWAGA (dla osoby lub agenta implementującego widok listy transakcji):
   * Korzystaj z tego słownika (oraz metody `getApiErrorMessage`) także przy obsłudze błędów
   * pobierania transakcji i w razie potrzeby rozbuduj go o dodatkowe kody HTTP zwracane przez ten endpoint.
   */
  protected readonly apiErrorMessages: Record<number, string> = {
    0: 'Nie można połączyć się z serwerem',
    401: 'Sesja wygasła lub jest nieprawidłowa. Zaloguj się ponownie.',
    403: 'Potwierdź adres e-mail przed otwarciem konta.',
    404: 'Nie znaleziono żądanego zasobu API.',
    503: 'Błąd połączenia z serwerem',
  };

  readonly games = GAME_DEFINITIONS;

  readonly user = signal<CurrentUser | null>(null);
  readonly userStats = signal<UserStatsResponse | null>(null);

  readonly profileLoading = signal(false);
  readonly profileError = signal('');

  readonly statsLoading = signal(false);
  readonly statsError = signal('');

  readonly tokenMessage = signal('');
  readonly development = !environment.production;

  ngOnInit(): void {
    this.loadProfile();
  }

  returnToFlashcards(): void {
    LearningSection.enableSilentSessionRecovery();
    void this.router.navigate(['/home']);
  }

  loadProfile(): void {
    if (this.profileLoading()) return;
    this.profileLoading.set(true);
    this.profileError.set('');
    this.user.set(null);
    this.userStats.set(null);
    this.statsError.set('');

    this.users
      .getMe()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.profileLoading.set(false)),
      )
      .subscribe({
        next: (user) => {
          this.user.set(user);
          this.loadStats();
        },
        error: (error: HttpErrorResponse) => {
          this.profileError.set(
            this.getApiErrorMessage(error, 'Nie udało się pobrać profilu. Spróbuj ponownie.'),
          );
        },
      });
  }

  loadStats(): void {
    if (this.statsLoading()) return;
    this.statsLoading.set(true);
    this.statsError.set('');
    this.userStats.set(null);

    this.stats
      .getUserStats()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.statsLoading.set(false)),
      )
      .subscribe({
        next: (stats) => {
          this.userStats.set(stats);
        },
        error: (error: HttpErrorResponse) => {
          this.statsError.set(
            this.getApiErrorMessage(
              error,
              'Nie udało się pobrać statystyk użytkownika. Spróbuj ponownie.',
            ),
          );
        },
      });
  }

  protected getApiErrorMessage(error: HttpErrorResponse, fallbackMessage: string): string {
    return this.apiErrorMessages[error?.status] ?? fallbackMessage;
  }

  async copyToken(): Promise<void> {
    if (!this.development) return;
    try {
      const token = await this.auth.getIdToken();
      if (!token) {
        this.tokenMessage.set('Zaloguj się, aby pobrać token.');
        return;
      }
      await navigator.clipboard.writeText(token);
      this.tokenMessage.set('Token skopiowany. Wklej go w Authorize na stronie API /docs.');
    } catch {
      this.tokenMessage.set('Nie udało się skopiować tokenu. Sprawdź uprawnienia schowka.');
    }
  }
}
