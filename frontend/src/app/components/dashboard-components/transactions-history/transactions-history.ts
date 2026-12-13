import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';

import { CurrentUser } from '../../../services/current-user.service';
import {
  CreditTransaction,
  TransactionHistoryResponse,
  TransactionHistoryService,
} from '../../../services/transaction-history.service';
import { getDashboardApiErrorMessage } from '../dashboard-errors';

@Component({
  standalone: true,
  selector: 'transactions-history',
  styleUrls: ['../dashboard-shared.css', './transactions-history.css'],
  templateUrl: './transactions-history.html',
})
export class TransactionsHistory implements OnInit {
  private readonly transactionsService = inject(TransactionHistoryService);
  private readonly destroyRef = inject(DestroyRef);

  readonly user = input<CurrentUser | null>(null);
  readonly profileLoading = input<boolean>(false);
  readonly profileError = input<string>('');

  readonly limit = 20;
  readonly transactions = signal<CreditTransaction[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly paginationError = signal('');
  readonly hasMore = signal(false);
  readonly nextCursor = signal<string | null>(null);

  ngOnInit(): void {
    this.loadInitialPage();
  }

  loadInitialPage(): void {
    if (this.loading()) return;

    this.loading.set(true);
    this.error.set('');
    this.paginationError.set('');

    this.transactionsService
      .getTransactions(this.limit)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: (response) => this.applyPage(response, false),
        error: (requestError: HttpErrorResponse) => {
          this.error.set(
            getDashboardApiErrorMessage(
              requestError,
              'Nie udało się pobrać historii transakcji. Spróbuj ponownie.',
            ),
          );
        },
      });
  }

  loadMore(): void {
    const cursor = this.nextCursor();
    if (this.loading() || !this.hasMore() || !cursor) return;

    this.loading.set(true);
    this.paginationError.set('');

    this.transactionsService
      .getTransactions(this.limit, cursor)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: (response) => this.applyPage(response, true),
        error: (requestError: HttpErrorResponse) => {
          this.paginationError.set(
            getDashboardApiErrorMessage(
              requestError,
              'Nie udało się pobrać kolejnej strony. Spróbuj ponownie.',
            ),
          );
        },
      });
  }

  formatTimestamp(timestamp: string): string {
    if (!timestamp) return 'Nieprawidłowa data';
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return 'Nieprawidłowa data';

    return new Intl.DateTimeFormat('pl-PL', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  }

  formatAmount(value: number): string {
    if (!Number.isFinite(value)) return '0 X';
    const prefix = value > 0 ? '+' : '';
    return `${prefix}${value.toLocaleString('pl-PL', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })} X`;
  }

  private applyPage(response: TransactionHistoryResponse, append: boolean): void {
    const existingIds = new Set(
      append ? this.transactions().map((transaction) => transaction.id) : [],
    );
    const newItems: CreditTransaction[] = [];

    for (const transaction of response.items) {
      if (!existingIds.has(transaction.id)) {
        existingIds.add(transaction.id);
        newItems.push(transaction);
      }
    }

    this.transactions.update((transactions) =>
      append ? [...transactions, ...newItems] : [...newItems],
    );

    const cursor = response.next_cursor?.trim() || null;
    this.nextCursor.set(cursor);
    this.hasMore.set(response.has_more === true && cursor !== null);
  }
}
