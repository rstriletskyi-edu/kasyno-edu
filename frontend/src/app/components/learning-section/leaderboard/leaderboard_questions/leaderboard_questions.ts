import { ChangeDetectorRef, Component, OnDestroy, OnInit, output } from '@angular/core';

import { LeaderboardRecord } from '../leaderboard-record';

type PageSize = 20 | 50 | 100;

@Component({
  selector: 'leaderboard-questions',
  standalone: true,
  templateUrl: './leaderboard_questions.html',
  styleUrl: './leaderboard_questions.css',
})
export class Leaderboard_Questions implements OnInit, OnDestroy {
  constructor(private cdr: ChangeDetectorRef) {}

  pageSize: PageSize = 20;
  currentPage = 1;
  totalPages = 1;

  leaderboard: LeaderboardRecord[] = [];
  playerRecord: LeaderboardRecord | null = null;

  loading = true;

  private allRecords: LeaderboardRecord[] = [];
  private loadTimeout?: ReturnType<typeof setTimeout>;

  readonly returnToMenuEvent = output<void>();

  returnToMenu(): void {
    this.returnToMenuEvent.emit();
  }

  ngOnInit(): void {
    this.generateMockData();
    this.loadLeaderboard();
  }

  ngOnDestroy(): void {
    if (this.loadTimeout) {
      clearTimeout(this.loadTimeout);
    }
  }

  private generateMockData(): void {
    this.allRecords = [];

    for (let i = 1; i <= 137; i++) {
      const isPlayer = i === 73;

      this.allRecords.push({
        userId: isPlayer ? 'current-player' : `user-${i}`,
        username: isPlayer ? 'You' : `Player${i.toString().padStart(3, '0')}`,
        rank: 0,
        coins: Math.floor(100 + ((i * 7919) % 15000)),
        questionsAnswered: Math.floor(10 + ((i * 317) % 1200)),
      });
    }
  }

  changePageSize(size: number): void {
    if (![20, 50, 100].includes(size)) {
      return;
    }

    this.pageSize = size as PageSize;
    this.currentPage = 1;
    this.loadLeaderboard();
  }

  previousPage(): void {
    if (this.currentPage > 1) {
      this.currentPage--;
      this.loadLeaderboard();
    }
  }

  nextPage(): void {
    if (this.currentPage < this.totalPages) {
      this.currentPage++;
      this.loadLeaderboard();
    }
  }

  get isPlayerOnCurrentPage(): boolean {
    const playerId = this.playerRecord?.userId;

    if (!playerId) {
      return false;
    }

    return this.leaderboard.some((record) => record.userId === playerId);
  }

  private loadLeaderboard(): void {
    this.loading = true;

    if (this.loadTimeout) {
      clearTimeout(this.loadTimeout);
    }

    this.loadTimeout = setTimeout(() => {
      const sortedRecords = [...this.allRecords].sort(
        (a, b) => b.questionsAnswered - a.questionsAnswered,
      );

      const rankedRecords = sortedRecords.map((record, index) => ({
        ...record,
        rank: index + 1,
      }));

      this.playerRecord =
        rankedRecords.find((record) => record.userId === 'current-player') ?? null;

      this.totalPages = Math.ceil(rankedRecords.length / this.pageSize);

      this.currentPage = Math.min(Math.max(1, this.currentPage), this.totalPages);

      const startIndex = (this.currentPage - 1) * this.pageSize;

      this.leaderboard = rankedRecords.slice(startIndex, startIndex + this.pageSize);

      this.loading = false;
      this.cdr.detectChanges();
    }, 300);
  }
}
