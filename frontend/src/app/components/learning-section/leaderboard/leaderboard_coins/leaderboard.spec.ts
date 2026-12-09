import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { LeaderboardService } from '../../../../services/leaderboard.service';
import { Leaderboard_Coins } from './leaderboard_coins';

describe('Leaderboard_Coins', () => {
  let component: Leaderboard_Coins;
  let fixture: ComponentFixture<Leaderboard_Coins>;
  let leaderboardServiceMock: {
    getCreditsLeaderboard: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    leaderboardServiceMock = {
      getCreditsLeaderboard: vi.fn().mockReturnValue(
        of({
          entries: [],
          current_user: null,
          updated_at: '2026-01-01T00:00:00Z',
        }),
      ),
    };

    await TestBed.configureTestingModule({
      imports: [Leaderboard_Coins],
      providers: [{ provide: LeaderboardService, useValue: leaderboardServiceMock }],
    }).compileComponents();

    fixture = TestBed.createComponent(Leaderboard_Coins);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create and stop loading after receiving leaderboard data', () => {
    expect(component).toBeTruthy();
    expect(component.loading).toBe(false);
    expect(component.error).toBeNull();
  });

  it('should set error and stop loading via finalize when request fails', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    leaderboardServiceMock.getCreditsLeaderboard.mockReturnValue(
      throwError(() => new Error('Network error')),
    );

    component.retry();

    expect(component.loading).toBe(false);
    expect(component.error).toContain('Nie udało się pobrać rankingu żetonów');
    consoleSpy.mockRestore();
  });
});
