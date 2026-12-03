import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { CurrentUser, CurrentUserService } from '../../services/current-user.service';
import { FirebaseAuthService } from '../../services/firebase-auth.service';
import { UserStatsResponse, UserStatsService } from '../../services/user-stats.service';
import { FLASHCARD_STATE_STORAGE_KEY } from '../learning-section/display-cards/display-cards';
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
  const getIdToken = vi.fn();

  beforeEach(async () => {
    environment.production = false;
    getMe.mockReset().mockReturnValue(of(profile));
    getUserStats.mockReset().mockReturnValue(of(mockStats));
    getIdToken.mockReset().mockResolvedValue(null);

    await TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [
        provideRouter([]),
        { provide: CurrentUserService, useValue: { getMe } },
        { provide: UserStatsService, useValue: { getUserStats } },
        { provide: FirebaseAuthService, useValue: { getIdToken } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Dashboard);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => {
    environment.production = originalProduction;
  });

  it('shows user identity, balance, dev UID and loads stats with positive/negative credit styling', () => {
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Learner');
    expect(text).toContain('250');
    expect(text).toContain('verified-uid');
    expect(getUserStats).toHaveBeenCalledTimes(1);
    expect(text).toContain('75.00');
    expect(text).toContain('66.67%');
    expect(text).toContain('Ruletka');
    expect(text).toContain('Sloty');
    expect(text).toContain('Blackjack');

    expect(fixture.nativeElement.querySelector('.net-pill--negative')?.textContent).toContain(
      '-10',
    );
    expect(fixture.nativeElement.querySelector('.net-pill--positive')?.textContent).toContain(
      '+20',
    );
    expect(fixture.nativeElement.querySelector('.credits-negative')?.textContent).toContain('-10');
    expect(fixture.nativeElement.querySelector('.credits-positive')?.textContent).toContain('+20');
  });

  it('waits for user() emission before requesting user stats and displays spinner while loading', async () => {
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

  it('shows a backend configuration error for profile without fetching stats and permits retry', async () => {
    getUserStats.mockClear();
    getMe.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));

    component.loadProfile();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('konfigurację serwera');
    expect(getUserStats).not.toHaveBeenCalled();

    getMe.mockReturnValueOnce(of(profile));
    component.loadProfile();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Learner');
    expect(component.profileError()).toBe('');
    expect(getUserStats).toHaveBeenCalledTimes(1);
  });

  it('handles stats error independently using shared error dictionary and retries only stats', async () => {
    getMe.mockClear();
    getUserStats.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));

    component.loadStats();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Learner');
    expect(fixture.nativeElement.textContent).toContain('konfigurację serwera');
    expect(component.statsError()).toContain('konfigurację serwera');
    expect(getMe).not.toHaveBeenCalled();

    getUserStats.mockReturnValueOnce(of(mockStats));
    component.loadStats();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.statsError()).toBe('');
    expect(fixture.nativeElement.textContent).toContain('Ścisła skuteczność');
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
    await productionFixture.whenStable();
    await productionFixture.componentInstance.copyToken();

    expect(productionFixture.nativeElement.textContent).not.toContain('Kopiuj ID token');
    expect(productionFixture.nativeElement.textContent).not.toContain('verified-uid');
    expect(getIdToken).not.toHaveBeenCalled();
  });

  it('navigates to /home and preserves saved flashcard state when clicking Powrót do fiszek', () => {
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
