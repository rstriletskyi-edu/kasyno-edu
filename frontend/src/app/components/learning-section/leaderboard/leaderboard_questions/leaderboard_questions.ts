import { Component, OnInit, output } from '@angular/core';
import { DatePipe } from '@angular/common';

import { LeaderboardRecord } from '../leaderboard-record';
import {
  LeaderboardService,
  LeaderboardResponse,
  LeaderboardEntry,
} from '../../../../services/leaderboard.service';

type PageSize = 20 | 50 | 100;

@Component({
  selector: 'leaderboard-questions',
  standalone: true,
  templateUrl: './leaderboard_questions.html',
  styleUrl: './leaderboard_questions.css',
  imports: [DatePipe],
})
export class Leaderboard_Questions implements OnInit {
  constructor(private leaderboardService: LeaderboardService) {}

  pageSize: PageSize = 20;
  currentPage = 1;
  totalPages = 1;

  leaderboard: LeaderboardRecord[] = [];
  playerRecord: LeaderboardRecord | null = null;

  loading = true;
  error: string | null = null;
  updatedAt: string | null = null;

  private allRecords: LeaderboardRecord[] = [];

  readonly returnToMenuEvent = output<void>();

  ngOnInit(): void {
    this.loadLeaderboard();
  }

  returnToMenu(): void {
    this.returnToMenuEvent.emit();
  }

  changePageSize(size: number): void {
    if (![20, 50, 100].includes(size)) {
      return;
    }

    this.pageSize = size as PageSize;
    this.currentPage = 1;
    this.updatePage();
  }

  previousPage(): void {
    if (this.currentPage > 1) {
      this.currentPage--;
      this.updatePage();
    }
  }

  nextPage(): void {
    if (this.currentPage < this.totalPages) {
      this.currentPage++;
      this.updatePage();
    }
  }

  retry(): void {
    this.loadLeaderboard();
  }

  get isPlayerOnCurrentPage(): boolean {
    const playerRank = this.playerRecord?.rank;

    if (playerRank === undefined) {
      return false;
    }

    return this.leaderboard.some((record) => record.rank === playerRank);
  }

  private loadLeaderboard(): void {
    this.loading = true;
    this.error = null;

    this.leaderboardService.getQuestionsLeaderboard(100).subscribe({
      next: (response: LeaderboardResponse) => {
        this.allRecords = response.entries.map((entry) => ({
          rank: entry.rank,
          username: entry.display_name,
          value: entry.value,
          isCurrentUser: entry.is_current_user,
        }));

        this.playerRecord = response.current_user
          ? {
              rank: response.current_user.rank,
              username: response.current_user.display_name,
              value: response.current_user.value,
              isCurrentUser: true,
            }
          : (this.allRecords.find((record) => record.isCurrentUser) ?? null);

        this.updatedAt = response.updated_at;
        this.updatePage();
        this.loading = false;
      },
      error: (err) => {
        console.error('Error loading questions leaderboard:', err);
        this.error = 'Nie udało się pobrać rankingu fiszek.';
        this.allRecords = [];
        this.leaderboard = [];
        this.playerRecord = null;
        this.loading = false;
      },
    });
  }

  private updatePage(): void {
    this.totalPages = Math.max(1, Math.ceil(this.allRecords.length / this.pageSize));

    this.currentPage = Math.min(Math.max(1, this.currentPage), this.totalPages);

    const startIndex = (this.currentPage - 1) * this.pageSize;

    this.leaderboard = this.allRecords.slice(startIndex, startIndex + this.pageSize);
  }
}
