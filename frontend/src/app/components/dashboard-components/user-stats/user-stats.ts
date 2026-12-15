import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';

import { CurrentUser } from '../../../services/current-user.service';
import { UserStatsResponse, UserStatsService } from '../../../services/user-stats.service';
import { GAME_DEFINITIONS, GameDefinition } from '../../game-section/game-section';
import { getDashboardApiErrorMessage } from '../dashboard-errors';

@Component({
  imports: [],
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
  readonly statsLoaded = output<UserStatsResponse | null>();
  readonly statsLoadingChange = output<boolean>();
  readonly statsErrorChange = output<string>();

  readonly games = GAME_DEFINITIONS;
  readonly userStats = signal<UserStatsResponse | null>(null);
  readonly statsLoading = signal(false);
  readonly statsError = signal('');
  readonly gameDropdownOpen = signal(false);
  readonly selectedGame = signal<GameDefinition | null>(
    GAME_DEFINITIONS.find((game) => game.id === 'slots') ?? GAME_DEFINITIONS[0] ?? null,
  );
  readonly selectedGameStats = computed(() => {
    const gamesStats = this.userStats()?.games;
    const game = this.selectedGame();
    return gamesStats && game ? gamesStats[game.statsKey] : null;
  });

  constructor() {
    effect(() => {
      const currentUser = this.user();
      untracked(() => {
        if (currentUser) {
          this.loadStats();
        } else {
          this.userStats.set(null);
          this.statsError.set('');
          this.statsLoaded.emit(null);
          this.statsErrorChange.emit('');
        }
      });
    });
  }

  toggleGameDropdown(): void {
    this.gameDropdownOpen.update((open) => !open);
  }

  selectGameStats(game: GameDefinition): void {
    this.selectedGame.set(game);
    this.gameDropdownOpen.set(false);
  }

  loadStats(): void {
    if (this.statsLoading()) return;
    this.statsLoading.set(true);
    this.statsError.set('');
    this.userStats.set(null);
    this.statsLoadingChange.emit(true);
    this.statsErrorChange.emit('');
    this.statsLoaded.emit(null);

    this.stats
      .getUserStats()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.statsLoading.set(false);
          this.statsLoadingChange.emit(false);
        }),
      )
      .subscribe({
        next: (stats) => {
          this.userStats.set(stats);
          this.statsLoaded.emit(stats);
        },
        error: (error: HttpErrorResponse) => {
          const message = getDashboardApiErrorMessage(
            error,
            'Nie udało się pobrać statystyk użytkownika. Spróbuj ponownie.',
          );
          this.statsError.set(message);
          this.statsErrorChange.emit(message);
        },
      });
  }
}
