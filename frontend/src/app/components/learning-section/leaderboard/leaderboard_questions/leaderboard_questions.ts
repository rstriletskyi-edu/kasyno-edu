import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';

import { LeaderboardRecord } from '../leaderboard-record';
import { LeaderboardService, LeaderboardResponse } from '../../../../services/leaderboard.service';

export type LeaderboardPageSize = 20 | 50 | 100;

@Component({
  selector: 'leaderboard-questions',
  standalone: true,
  templateUrl: './leaderboard_questions.html',
  styleUrl: './leaderboard_questions.css',
  imports: [DatePipe],
})
export class Leaderboard_Questions implements OnInit {
  private readonly leaderboardService = inject(LeaderboardService);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal<boolean>(true);
  readonly error = signal<string | null>(null);
  readonly updatedAt = signal<string | null>(null);
  readonly playerRecord = signal<LeaderboardRecord | null>(null);
  readonly pageSize = signal<LeaderboardPageSize>(20);
  readonly currentPage = signal<number>(1);

  private readonly allRecords = signal<LeaderboardRecord[]>([]);

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.allRecords().length / this.pageSize())),
  );

  readonly leaderboard = computed(() => {
    const size = this.pageSize();
    const startIndex = (this.currentPage() - 1) * size;
    return this.allRecords().slice(startIndex, startIndex + size);
  });

  readonly isPlayerOnCurrentPage = computed(() => {
    const playerRank = this.playerRecord()?.rank;
    return (
      playerRank !== undefined && this.leaderboard().some((record) => record.rank === playerRank)
    );
  });

  readonly visibleRowCount = computed(() => {
    const extraPlayerRow = this.playerRecord() && !this.isPlayerOnCurrentPage() ? 1 : 0;
    return Math.max(1, this.leaderboard().length + extraPlayerRow);
  });

  readonly returnToMenuEvent = output<void>();

  ngOnInit(): void {
    this.loadLeaderboard();
  }

  retry(): void {
    this.loadLeaderboard();
  }

  changePageSize(size: number): void {
    if (size !== 20 && size !== 50 && size !== 100) {
      return;
    }
    this.pageSize.set(size);
    this.currentPage.set(1);
  }

  previousPage(): void {
    if (this.currentPage() > 1) {
      this.currentPage.update((page) => page - 1);
    }
  }

  nextPage(): void {
    if (this.currentPage() < this.totalPages()) {
      this.currentPage.update((page) => page + 1);
    }
  }

  private clampCurrentPage(): void {
    const maxPages = this.totalPages();
    if (this.currentPage() > maxPages) {
      this.currentPage.set(maxPages);
    }
  }

  private loadLeaderboard(): void {
    this.loading.set(true);
    this.error.set(null);

    this.leaderboardService
      .getQuestionsLeaderboard(100)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.loading.set(false);
          this.clampCurrentPage();
        }),
      )
      .subscribe({
        next: (response: LeaderboardResponse) => {
          const records = response.entries.map((entry) => ({
            rank: entry.rank,
            username: entry.display_name,
            value: entry.value,
            isCurrentUser: entry.is_current_user,
          }));
          this.allRecords.set(records);

          this.playerRecord.set(
            response.current_user
              ? {
                  rank: response.current_user.rank,
                  username: response.current_user.display_name,
                  value: response.current_user.value,
                  isCurrentUser: true,
                }
              : (records.find((record) => record.isCurrentUser) ?? null),
          );

          this.updatedAt.set(response.updated_at);
        },
        error: () => {
          this.error.set('Nie udało się pobrać rankingu fiszek.');
          this.allRecords.set([]);
          this.playerRecord.set(null);
          this.updatedAt.set(null);
        },
      });
  }
}
