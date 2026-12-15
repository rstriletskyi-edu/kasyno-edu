import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { environment } from '../../../../environments/environment';
import { CurrentUser, CurrentUserService } from '../../../services/current-user.service';
import { FirebaseAuthService } from '../../../services/firebase-auth.service';
import {
  TransactionHistoryResponse,
  TransactionHistoryService,
} from '../../../services/transaction-history.service';
import { UserStatsResponse, UserStatsService } from '../../../services/user-stats.service';
import { FLASHCARD_STATE_STORAGE_KEY } from '../../learning-section/display-cards/display-cards';
import { UserStats } from '../user-stats/user-stats';
import { Dashboard } from './dashboard';

describe('Dashboard', () => {
  const originalProduction = environment.production;
  let component: Dashboard;
  let fixture: ComponentFixture<Dashboard>;

  const profile: CurrentUser = {
    uid: 'verified-uid',
    email: 'learner@example.test',
    display_name: 'Learner',
    email_verified: true,
    profile: { created_at: null, credits: 250 },
  };

  const mockStats: UserStatsResponse = {
    flashcards: {
      answered: 12,
      correct: 8,
      partial: 2,
      incorrect: 2,
      total_score_sum: 900,
      credits_earned: 180,
      average_score: 75,
      accuracy_rate: 66.67,
    },
    games: {
      ruleta: {
        rounds_played: 4,
        games_won: 1,
        total_wagered: 80,
        total_payout: 70,
        net_credits: -10,
        biggest_bet: 30,
        biggest_win: 40,
      },
      slots: {
        rounds_played: 5,
        games_won: 2,
        total_wagered: 100,
        total_payout: 130,
        net_credits: 30,
        biggest_bet: 25,
        biggest_win: 60,
      },
      blackjack: {
        rounds_played: 3,
        games_won: 2,
        total_wagered: 60,
        total_payout: 80,
        net_credits: 20,
        biggest_bet: 20,
        biggest_win: 25,
      },
      games_played: 12,
      games_won: 5,
      total_wagered: 240,
      total_payout: 280,
      net_game_profit: 40,
      biggest_bet: 30,
      biggest_win: 60,
    },
  };

  const getMe = vi.fn();
  const getUserStats = vi.fn();
  const getTransactions = vi.fn();
  const getIdToken = vi.fn();

  beforeEach(async () => {
    environment.production = false;
    getMe.mockReset().mockReturnValue(of(profile));
    getUserStats.mockReset().mockReturnValue(of(mockStats));
    getTransactions.mockReset().mockReturnValue(
      of({
        items: [],
        limit: 20,
        next_cursor: null,
        has_more: false,
      } as TransactionHistoryResponse),
    );
    getIdToken.mockReset().mockResolvedValue(null);

    await TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [
        provideRouter([]),
        { provide: CurrentUserService, useValue: { getMe } },
        { provide: UserStatsService, useValue: { getUserStats } },
        { provide: TransactionHistoryService, useValue: { getTransactions } },
        { provide: FirebaseAuthService, useValue: { getIdToken } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Dashboard);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => {
    environment.production = originalProduction;
  });

  it('renders general info, transactions-history, user-stats and shows per-game stats after selecting from dropdown', () => {
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Learner');
    expect(text).toContain('250');
    expect(fixture.nativeElement.querySelector('transactions-history')).not.toBeNull();
    expect(getUserStats).toHaveBeenCalledTimes(1);
    expect(text).toContain('75.00');
    expect(text).toContain('66.67%');
    const toggle = fixture.nativeElement.querySelector('.dropdown-toggle') as HTMLButtonElement;
    expect(toggle.textContent).toContain('Sloty');
    expect(fixture.nativeElement.querySelector('.single-game-card')?.textContent).toContain('+30');
    toggle.click();
    fixture.detectChanges();

    const options = Array.from(
      fixture.nativeElement.querySelectorAll('.dropdown-item button'),
    ) as HTMLButtonElement[];
    expect(options.map((button) => button.textContent)).toEqual([
      expect.stringContaining('Blackjack'),
      expect.stringContaining('Ruletka'),
      expect.stringContaining('Sloty'),
    ]);

    options[1].click();
    fixture.detectChanges();

    const gameCard = fixture.nativeElement.querySelector('.single-game-card') as HTMLElement;
    expect(gameCard).not.toBeNull();
    expect(toggle.textContent).toContain('Ruletka');
    expect(gameCard.querySelector('.credits-negative')?.textContent).toContain('-10');
  });

  it('waits for user() emission before user-stats requests statistics', async () => {
    const profileSubject = new Subject<CurrentUser>();
    const statsSubject = new Subject<UserStatsResponse>();
    getMe.mockReset().mockReturnValue(profileSubject.asObservable());
    getUserStats.mockReset().mockReturnValue(statsSubject.asObservable());

    const delayedFixture = TestBed.createComponent(Dashboard);
    delayedFixture.detectChanges();

    expect(getUserStats).not.toHaveBeenCalled();
    expect(delayedFixture.nativeElement.querySelectorAll('.spinner').length).toBeGreaterThan(0);

    profileSubject.next(profile);
    profileSubject.complete();
    delayedFixture.detectChanges();

    expect(getUserStats).toHaveBeenCalledTimes(1);
    expect(delayedFixture.nativeElement.textContent).toContain('Wczytywanie statystyk…');

    statsSubject.next(mockStats);
    statsSubject.complete();
    await delayedFixture.whenStable();
    delayedFixture.detectChanges();

    expect(delayedFixture.nativeElement.querySelector('.spinner')).toBeNull();
    expect(delayedFixture.nativeElement.textContent).toContain('Średni wynik oceny');
  });

  it('shows profile configuration error without fetching stats and permits retry', async () => {
    getUserStats.mockClear();
    getMe.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));

    component.loadProfile();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('konfigurację serwera');
    expect(getUserStats).not.toHaveBeenCalled();

    getMe.mockReturnValueOnce(of(profile));
    component.loadProfile();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Learner');
    expect(component.profileError()).toBe('');
    expect(getUserStats).toHaveBeenCalledTimes(1);
  });

  it('retries stats inside user-stats independently without reloading profile', async () => {
    getMe.mockClear();
    const userStatsComponent = fixture.debugElement.query(By.directive(UserStats))
      .componentInstance as UserStats;

    getUserStats.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
    userStatsComponent.loadStats();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(userStatsComponent.statsError()).toContain('konfigurację serwera');
    expect(getMe).not.toHaveBeenCalled();

    getUserStats.mockReturnValueOnce(of(mockStats));
    userStatsComponent.loadStats();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(userStatsComponent.statsError()).toBe('');
    expect(getMe).not.toHaveBeenCalled();
  });

  it('copies the current ID token without displaying it', async () => {
    getIdToken.mockResolvedValueOnce('test-private-token');
    const writeText = vi.fn().mockResolvedValue(undefined);
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      await component.copyToken();
      await fixture.whenStable();
      expect(writeText).toHaveBeenCalledWith('test-private-token');
      expect(fixture.nativeElement.textContent).not.toContain('test-private-token');
      expect(component.tokenMessage()).toContain('Token skopiowany');
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('hides and disables the dev tools helper (UID and token copy) in production', async () => {
    environment.production = true;
    const productionFixture = TestBed.createComponent(Dashboard);
    productionFixture.detectChanges();
    await productionFixture.whenStable();
    await productionFixture.componentInstance.copyToken();

    expect(productionFixture.nativeElement.textContent).not.toContain('Kopiuj ID token');
    expect(productionFixture.nativeElement.textContent).not.toContain('verified-uid');
    expect(getIdToken).not.toHaveBeenCalled();
  });

  it('navigates to /home and preserves saved flashcard state when clicking Powrót do menu', () => {
    const navigateSpy = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    sessionStorage.setItem(
      FLASHCARD_STATE_STORAGE_KEY,
      JSON.stringify({ sessionId: 'session-123', currentCardId: 'card-1' }),
    );
    fixture.detectChanges();

    const btn = fixture.nativeElement.querySelector(
      '.return-flashcards-button',
    ) as HTMLButtonElement;
    btn.click();

    expect(navigateSpy).toHaveBeenCalledWith(['/home']);
    expect(sessionStorage.getItem(FLASHCARD_STATE_STORAGE_KEY)).not.toBeNull();
    sessionStorage.clear();
  });
});
