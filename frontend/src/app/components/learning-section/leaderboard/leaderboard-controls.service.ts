import { Injectable, computed, inject, signal } from '@angular/core';
import { LocalStorageService } from '../../../services/local-storage.service';

export type LeaderboardPageSize = 20 | 50 | 100;

export const LEADERBOARD_STATE_STORAGE_KEY = 'leaderboard_shared_state';

interface LeaderboardPaginationState {
  pageSize: LeaderboardPageSize;
  currentPage: number;
}

@Injectable({ providedIn: 'root' })
export class LeaderboardControlsService {
  private readonly storageService = inject(LocalStorageService);

  private readonly coinsTotal = signal(0);
  private readonly questionsTotal = signal(0);
  private readonly coinsLoading = signal(false);
  private readonly questionsLoading = signal(false);
  private readonly coinsUpdatedAt = signal<string | null>(null);
  private readonly questionsUpdatedAt = signal<string | null>(null);

  readonly pageSize = signal<LeaderboardPageSize>(20);
  readonly currentPage = signal(1);

  readonly loading = computed(() => this.coinsLoading() || this.questionsLoading());
  readonly updatedAt = computed(() => this.coinsUpdatedAt() ?? this.questionsUpdatedAt());
  readonly totalPages = computed(() => {
    const maxRecords = Math.max(this.coinsTotal(), this.questionsTotal());
    return Math.max(1, Math.ceil(maxRecords / this.pageSize()));
  });

  constructor() {
    this.restoreState();
  }

  setCoinsMeta(totalRecords: number, loading: boolean, updatedAt?: string | null): void {
    this.coinsTotal.set(totalRecords);
    this.coinsLoading.set(loading);
    if (updatedAt !== undefined) {
      this.coinsUpdatedAt.set(updatedAt);
    }
    this.clampCurrentPage();
  }

  setQuestionsMeta(totalRecords: number, loading: boolean, updatedAt?: string | null): void {
    this.questionsTotal.set(totalRecords);
    this.questionsLoading.set(loading);
    if (updatedAt !== undefined) {
      this.questionsUpdatedAt.set(updatedAt);
    }
    this.clampCurrentPage();
  }

  changePageSize(size: number): void {
    if (size !== 20 && size !== 50 && size !== 100) {
      return;
    }

    this.pageSize.set(size);
    this.currentPage.set(1);
    this.saveState();
  }

  previousPage(): void {
    if (this.currentPage() > 1) {
      this.currentPage.update((page) => page - 1);
      this.saveState();
    }
  }

  nextPage(): void {
    if (this.currentPage() < this.totalPages()) {
      this.currentPage.update((page) => page + 1);
      this.saveState();
    }
  }

  reset(): void {
    this.pageSize.set(20);
    this.currentPage.set(1);
    this.coinsTotal.set(0);
    this.questionsTotal.set(0);
    this.coinsLoading.set(false);
    this.questionsLoading.set(false);
    this.coinsUpdatedAt.set(null);
    this.questionsUpdatedAt.set(null);
    this.storageService.removeItem(LEADERBOARD_STATE_STORAGE_KEY);
  }

  private clampCurrentPage(): void {
    if (this.loading()) {
      return;
    }
    const maxPages = this.totalPages();
    if (this.currentPage() > maxPages) {
      this.currentPage.set(maxPages);
      this.saveState();
    }
  }

  private restoreState(): void {
    const saved = this.storageService.getItem<Partial<LeaderboardPaginationState>>(
      LEADERBOARD_STATE_STORAGE_KEY,
    );
    if (!saved) {
      return;
    }

    if (saved.pageSize === 20 || saved.pageSize === 50 || saved.pageSize === 100) {
      this.pageSize.set(saved.pageSize);
    }
    if (
      typeof saved.currentPage === 'number' &&
      Number.isInteger(saved.currentPage) &&
      saved.currentPage >= 1
    ) {
      this.currentPage.set(saved.currentPage);
    }
  }

  private saveState(): void {
    this.storageService.setItem<LeaderboardPaginationState>(LEADERBOARD_STATE_STORAGE_KEY, {
      pageSize: this.pageSize(),
      currentPage: this.currentPage(),
    });
  }
}
