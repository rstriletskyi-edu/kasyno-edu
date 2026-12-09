import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';

import { CurrentUser } from '../../../services/current-user.service';
import { UserStatsResponse, UserStatsService } from '../../../services/user-stats.service';
import { UserStats } from './user-stats';

describe('UserStats', () => {
  let fixture: ComponentFixture<UserStats>;

  const profile: CurrentUser = {
    uid: 'verified-uid',
    email: 'learner@example.test',
    display_name: 'Learner',
    email_verified: true,
    profile: { created_at: null, credits: 250 },
  };

  const mockStats: UserStatsResponse = {
    flashcards: {
      answered: 10,
      correct: 7,
      partial: 2,
      incorrect: 1,
      total_score_sum: 800,
      credits_earned: 150,
      average_score: 80,
      accuracy_rate: 70,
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

  const getUserStats = vi.fn();

  beforeEach(async () => {
    getUserStats.mockReset().mockReturnValue(of(mockStats));

    await TestBed.configureTestingModule({
      imports: [UserStats],
      providers: [{ provide: UserStatsService, useValue: { getUserStats } }],
    }).compileComponents();

    fixture = TestBed.createComponent(UserStats);
  });

  it('does not fetch stats until user input is provided, shows profit and emits loaded stats', async () => {
    const emitted: (UserStatsResponse | null)[] = [];
    fixture.componentInstance.statsLoaded.subscribe((value) => emitted.push(value));

    fixture.detectChanges();
    expect(getUserStats).not.toHaveBeenCalled();

    fixture.componentRef.setInput('user', profile);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(getUserStats).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.textContent).toContain('Zysk');
    expect(fixture.nativeElement.textContent).toContain('+40');
    expect(emitted.at(-1)).toEqual(mockStats);
    const toggle = fixture.nativeElement.querySelector('.dropdown-toggle') as HTMLButtonElement;
    expect(toggle.textContent).toContain('Sloty');
    expect(fixture.nativeElement.querySelector('.single-game-card')?.textContent).toContain('+30');

    toggle.click();
    fixture.detectChanges();

    const options = Array.from(
      fixture.nativeElement.querySelectorAll('.dropdown-item button'),
    ) as HTMLButtonElement[];
    options[1].click();
    fixture.detectChanges();

    expect(toggle.textContent).toContain('Ruletka');
    expect(fixture.nativeElement.querySelector('.credits-negative')?.textContent).toContain('-10');
  });
});
