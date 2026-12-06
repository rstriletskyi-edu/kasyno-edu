import { ChangeDetectorRef, Component, OnDestroy, OnInit, output } from '@angular/core';

export interface LeaderboardRecord {
  userId: string;
  username: string;
  rank: number;
  coins: number;
  questionsAnswered: number;
}

type LeaderboardType = 'coins' | 'questions';
type PageSize = 20 | 50 | 100;

@Component({
  imports: [],
  selector: 'leaderboard',
  styleUrl: './leaderboard.css',
  templateUrl: './leaderboard.html',
})
export class Leaderboard implements OnInit, OnDestroy {
  constructor(private cdr: ChangeDetectorRef) {}

  leaderboardType: LeaderboardType = 'coins';

  //Jak tu zmienisz nazwy zmiennych to musisz je poprawic tez w HTML'u
  pageSize: PageSize = 20;
  currentPage = 1;
  totalPages = 1;

  leaderboard: LeaderboardRecord[] = [];
  playerRecord: LeaderboardRecord | null = null;

  loading = true;

  private allRecords: LeaderboardRecord[] = [];
  private loadTimeout?: ReturnType<typeof setTimeout>;
  returnToMenuEvent = output<void>();

  returnToMenu(): void {
    this.returnToMenuEvent.emit();
  }

  ngOnInit(): void {
    console.log('[Leaderboard] Initializing');

    this.generateMockData();

    console.log('[Leaderboard] Mock data generated:', this.allRecords.length);

    this.loadLeaderboard();

    console.log('[Leaderboard] Loading started');
  }

  ngOnDestroy(): void {
    if (this.loadTimeout) {
      clearTimeout(this.loadTimeout);
    }
  }

  // Generate mock leaderboard data
  private generateMockData(): void {
    console.time('[Leaderboard] Data generation');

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

    console.timeEnd('[Leaderboard] Data generation');
  }

  // Switch between leaderboard types
  changeLeaderboard(type: LeaderboardType): void {
    if (this.leaderboardType === type) {
      return;
    }

    this.leaderboardType = type;
    this.currentPage = 1;

    this.loadLeaderboard();
  }

  // Change number of records displayed per page
  changePageSize(size: number): void {
    if (![20, 50, 100].includes(size)) {
      return;
    }

    this.pageSize = size as PageSize;
    this.currentPage = 1;

    this.loadLeaderboard();
  }
  // Navigate to previous page
  previousPage(): void {
    if (this.currentPage > 1) {
      this.currentPage--;
      this.loadLeaderboard();
    }
  }

  // Navigate to next page
  nextPage(): void {
    if (this.currentPage < this.totalPages) {
      this.currentPage++;
      this.loadLeaderboard();
    }
  }

  // Check whether the player is already displayed
  get isPlayerOnCurrentPage(): boolean {
    const playerId = this.playerRecord?.userId;

    if (!playerId) {
      return false;
    }

    return this.leaderboard.some((record) => record.userId === playerId);
  }

  // Simulate loading leaderboard data

  private loadLeaderboard(): void {
    console.log('[Leaderboard] loadLeaderboard() called');

    this.loading = true;

    if (this.loadTimeout) {
      clearTimeout(this.loadTimeout);
    }

    this.loadTimeout = setTimeout(() => {
      console.log('[Leaderboard] Timeout callback executed');

      const sortedRecords = [...this.allRecords].sort((a, b) => {
        if (this.leaderboardType === 'coins') {
          return b.coins - a.coins;
        }

        return b.questionsAnswered - a.questionsAnswered;
      });

      console.log('[Leaderboard] Records sorted:', sortedRecords.length);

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

      console.log('[Leaderboard] Page populated:', this.leaderboard.length);
      console.log('[Leaderboard] Player record:', this.playerRecord);
      console.log('[Leaderboard] Total pages:', this.totalPages);

      this.loading = false;
      this.cdr.detectChanges();

      console.log('[Leaderboard] Loading finished:', this.loading);
    }, 300);
  }
}
