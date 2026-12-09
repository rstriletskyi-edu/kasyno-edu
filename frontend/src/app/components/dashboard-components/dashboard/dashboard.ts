import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, ViewChild, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { CurrentUser, CurrentUserService } from '../../../services/current-user.service';
import { FirebaseAuthService } from '../../../services/firebase-auth.service';
import { UserStatsResponse } from '../../../services/user-stats.service';
import { LearningSection } from '../../learning-section/learning-section';
import { getDashboardApiErrorMessage } from '../dashboard-errors';
import { TransactionsHistory } from '../transactions-history/transactions-history';
import { UserStats } from '../user-stats/user-stats';

@Component({
  imports: [DecimalPipe, UserStats, TransactionsHistory],
  selector: 'dashboard',
  styleUrls: ['../dashboard-shared.css', './dashboard.css'],
  templateUrl: './dashboard.html',
})
export class Dashboard implements OnInit {
  @ViewChild(UserStats) private readonly userStatsComponent?: UserStats;
  private readonly auth = inject(FirebaseAuthService);
  private readonly users = inject(CurrentUserService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);

  readonly user = signal<CurrentUser | null>(null);
  readonly profileLoading = signal(false);
  readonly profileError = signal('');
  readonly userStats = signal<UserStatsResponse | null>(null);
  readonly statsLoading = signal(false);
  readonly statsError = signal('');

  readonly tokenMessage = signal('');
  readonly development = !environment.production;

  ngOnInit(): void {
    this.loadProfile();
  }

  onStatsLoaded(stats: UserStatsResponse | null): void {
    this.userStats.set(stats);
  }

  onStatsLoadingChange(loading: boolean): void {
    this.statsLoading.set(loading);
  }

  onStatsErrorChange(error: string): void {
    this.statsError.set(error);
  }

  retryStats(): void {
    this.userStatsComponent?.loadStats();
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

    this.users
      .getMe()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.profileLoading.set(false)),
      )
      .subscribe({
        next: (user) => {
          this.user.set(user);
        },
        error: (error: HttpErrorResponse) => {
          this.profileError.set(
            getDashboardApiErrorMessage(error, 'Nie udało się pobrać profilu. Spróbuj ponownie.'),
          );
        },
      });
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
