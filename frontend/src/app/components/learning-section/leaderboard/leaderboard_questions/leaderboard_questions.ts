import { Component, DestroyRef, OnInit, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';

import { LeaderboardRecord } from '../leaderboard-record';
import { LeaderboardControlsService } from '../leaderboard-controls.service';
import {
  LeaderboardService,
  LeaderboardResponse,
} from '../../../../services/leaderboard.service';

@Component({
  selector: 'leaderboard-questions',
  standalone: true,
  templateUrl: './leaderboard_questions.html',
  styleUrl: './leaderboard_questions.css',
  imports: [],
})
export class Leaderboard_Questions implements OnInit {
  private readonly leaderboardService = inject(LeaderboardService);
  private readonly controls = inject(LeaderboardControlsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal<boolean>(true);
  readonly error = signal<string | null>(null);
  readonly updatedAt = signal<string | null>(null);
  readonly playerRecord = signal<LeaderboardRecord | null>(null);

  private readonly allRecords = signal<LeaderboardRecord[]>([]);

  readonly leaderboard = computed(() => {
    const pageSize = this.controls.pageSize();
    const startIndex = (this.controls.currentPage() - 1) * pageSize;
    return this.allRecords().slice(startIndex, startIndex + pageSize);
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

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.controls.setQuestionsMeta(0, false, null);
    });
  }

  ngOnInit(): void {
    this.loadLeaderboard();
  }

  retry(): void {
    this.loadLeaderboard();
  }

  private loadLeaderboard(): void {
    this.loading.set(true);
    this.error.set(null);
    this.controls.setQuestionsMeta(this.allRecords().length, true);

    this.leaderboardService
      .getQuestionsLeaderboard(100)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.loading.set(false);
          this.controls.setQuestionsMeta(this.allRecords().length, false, this.updatedAt());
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
