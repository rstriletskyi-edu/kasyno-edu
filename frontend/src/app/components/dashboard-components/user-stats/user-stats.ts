import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';

import { CurrentUser } from '../../../services/current-user.service';
import { UserStatsResponse, UserStatsService } from '../../../services/user-stats.service';
import { GAME_DEFINITIONS } from '../../game-section/game-section';
import { getDashboardApiErrorMessage } from '../dashboard-errors';

@Component({
  imports: [DecimalPipe],
  selector: 'user-stats',
  styleUrls: ['../dashboard-shared.css', './user-stats.css'],
  templateUrl: './user-stats.html',
})
export class UserStats {
  private readonly stats = inject(UserStatsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly user = input<CurrentUser | null>(null);
  readonly profileLoading = input<boolean>(false);
  readonly profileError = input<string>('');

  readonly games = GAME_DEFINITIONS;
  readonly userStats = signal<UserStatsResponse | null>(null);
  readonly statsLoading = signal(false);
  readonly statsError = signal('');

  constructor() {
    effect(() => {
      const currentUser = this.user();
      untracked(() => {
        if (currentUser) {
          this.loadStats();
        } else {
          this.userStats.set(null);
          this.statsError.set('');
        }
      });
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
            getDashboardApiErrorMessage(
              error,
              'Nie udało się pobrać statystyk użytkownika. Spróbuj ponownie.',
            ),
          );
        },
      });
  }
}
