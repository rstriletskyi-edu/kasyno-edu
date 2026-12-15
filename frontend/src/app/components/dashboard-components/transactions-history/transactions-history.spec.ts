import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { vi } from 'vitest';

import {
  TransactionHistoryResponse,
  TransactionHistoryService,
} from '../../../services/transaction-history.service';
import { TransactionsHistory } from './transactions-history';

describe('TransactionsHistory', () => {
  let fixture: ComponentFixture<TransactionsHistory>;
  let component: TransactionsHistory;
  const getTransactions = vi.fn();

  const firstPage: TransactionHistoryResponse = {
    items: [
      { id: 'tx-1', value: 25, reason: 'Ocena fiszki', timestamp: '2026-12-12T10:30:00Z' },
      { id: 'tx-2', value: -10, reason: 'Blackjack: zakład', timestamp: '2026-12-11T12:00:00Z' },
    ],
    limit: 20,
    next_cursor: 'tx-2',
    has_more: true,
  };

  beforeEach(async () => {
    getTransactions.mockReset().mockReturnValue(of(firstPage));

    await TestBed.configureTestingModule({
      imports: [TransactionsHistory],
      providers: [{ provide: TransactionHistoryService, useValue: { getTransactions } }],
    }).compileComponents();

    fixture = TestBed.createComponent(TransactionsHistory);
    component = fixture.componentInstance;
  });

  it('creates the component and loads the initial page', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component).toBeTruthy();
    expect(getTransactions).toHaveBeenCalledWith(20);
  });

  it('renders transaction reasons and dates', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Ocena fiszki');
    expect(fixture.nativeElement.textContent).toContain('Blackjack: zakład');
    expect(fixture.nativeElement.textContent).toContain('2026');
  });

  it('formats positive and negative amounts with X', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.formatAmount(25)).toContain('+25');
    expect(component.formatAmount(25)).toContain('X');
    expect(component.formatAmount(-10)).toContain('-10');
    expect(fixture.nativeElement.textContent).toContain('+25');
    expect(fixture.nativeElement.textContent).toContain('-10');
  });

  it('shows loading state while initial request is pending', () => {
    getTransactions.mockReturnValue(new Subject<TransactionHistoryResponse>());
    fixture.detectChanges();

    expect(component.loading()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Ładowanie historii transakcji');
  });

  it('shows empty state', async () => {
    getTransactions.mockReturnValue(
      of({ items: [], limit: 20, next_cursor: null, has_more: false }),
    );
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Brak historii transakcji');
  });

  it('handles an initial API error and retries', async () => {
    getTransactions.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.error()).toContain('Firebase');
    expect(fixture.nativeElement.textContent).toContain('Spróbuj ponownie');

    getTransactions.mockReturnValueOnce(of(firstPage));
    component.loadInitialPage();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.error()).toBe('');
    expect(component.transactions()).toHaveLength(2);
  });

  it('loads subsequent pages and appends transactions', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    getTransactions.mockReturnValueOnce(
      of({
        items: [
          { id: 'tx-3', value: 40, reason: 'Ruleta: wygrana', timestamp: '2026-12-10T10:00:00Z' },
        ],
        limit: 20,
        next_cursor: null,
        has_more: false,
      }),
    );

    component.loadMore();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(getTransactions).toHaveBeenCalledWith(20, 'tx-2');
    expect(component.transactions()).toHaveLength(3);
    expect(component.hasMore()).toBe(false);
  });

  it('deduplicates overlapping transactions', async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    getTransactions.mockReturnValueOnce(
      of({
        items: [
          firstPage.items[1],
          { id: 'tx-3', value: 5, reason: 'Test', timestamp: '2026-12-10T10:00:00Z' },
        ],
        limit: 20,
        next_cursor: null,
        has_more: false,
      }),
    );

    component.loadMore();
    await fixture.whenStable();

    expect(component.transactions()).toHaveLength(3);
  });

  it('prevents duplicate and pagination boundary requests', () => {
    const pending = new Subject<TransactionHistoryResponse>();
    getTransactions.mockReturnValue(pending);

    fixture.detectChanges();
    component.loadInitialPage();

    expect(getTransactions).toHaveBeenCalledTimes(1);

    component.nextCursor.set(null);
    component.hasMore.set(false);
    component.loadMore();
    expect(getTransactions).toHaveBeenCalledTimes(1);
  });

  it('preserves transactions and permits retry after pagination error', async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    getTransactions.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
    component.loadMore();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.transactions()).toHaveLength(2);
    expect(component.paginationError()).toContain('Firebase');

    getTransactions.mockReturnValueOnce(
      of({ items: [], limit: 20, next_cursor: null, has_more: false }),
    );
    component.loadMore();
    await fixture.whenStable();

    expect(component.transactions()).toHaveLength(2);
    expect(component.paginationError()).toBe('');
  });

  it('handles null cursor and stops pagination', () => {
    component.transactions.set(firstPage.items);
    component.hasMore.set(true);
    component.nextCursor.set(null);

    component.loadMore();

    expect(getTransactions).not.toHaveBeenCalled();
  });

  it('handles invalid timestamps gracefully', () => {
    fixture.detectChanges();
    expect(component.formatTimestamp('not-a-date')).toBe('Nieprawidłowa data');
  });
});
