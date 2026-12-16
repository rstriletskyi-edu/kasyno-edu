import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { LeaderboardResponse, LeaderboardService } from '../../../../services/leaderboard.service';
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
          category: 'credits',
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
    expect(component.loading()).toBe(false);
    expect(component.error()).toBeNull();
  });

  it('updates view reactively in zoneless mode when async response arrives', async () => {
    const response$ = new Subject<LeaderboardResponse>();
    leaderboardServiceMock.getCreditsLeaderboard.mockReturnValueOnce(response$.asObservable());

    const asyncFixture = TestBed.createComponent(Leaderboard_Coins);
    await asyncFixture.whenStable();
    expect(asyncFixture.nativeElement.textContent).toContain('Ładowanie rankingu');

    response$.next({
      category: 'credits',
      entries: [{ rank: 1, display_name: 'Mistrz', value: 777, is_current_user: false }],
      current_user: null,
      updated_at: '2026-01-01T00:00:00Z',
    });
    response$.complete();
    await asyncFixture.whenStable();

    expect(asyncFixture.nativeElement.textContent).toContain('Mistrz');
    expect(asyncFixture.nativeElement.textContent).not.toContain('Ładowanie rankingu');
  });

  it('should set error and stop loading via finalize when request fails', () => {
    leaderboardServiceMock.getCreditsLeaderboard.mockReturnValue(
      throwError(() => new Error('Network error')),
    );

    component.retry();

    expect(component.loading()).toBe(false);
    expect(component.error()).toContain('Nie udało się pobrać rankingu żetonów');
  });

  it('renders pagination footer inside leaderboard-container and paginates locally', async () => {
    const entries = Array.from({ length: 25 }, (_, i) => ({
      rank: i + 1,
      display_name: `Gracz ${i + 1}`,
      value: 1000 - i,
      is_current_user: false,
    }));
    leaderboardServiceMock.getCreditsLeaderboard.mockReturnValueOnce(
      of({
        category: 'credits',
        entries,
        current_user: null,
        updated_at: '2026-01-01T00:00:00Z',
      }),
    );

    const pagedFixture = TestBed.createComponent(Leaderboard_Coins);
    const pagedComponent = pagedFixture.componentInstance;
    await pagedFixture.whenStable();
    pagedFixture.detectChanges();

    const footer = pagedFixture.nativeElement.querySelector(
      '.leaderboard-container .leaderboard-footer',
    );
    expect(footer).toBeTruthy();
    expect(pagedComponent.totalPages()).toBe(2);
    expect(pagedComponent.currentPage()).toBe(1);
    expect(pagedComponent.leaderboard().length).toBe(20);

    pagedComponent.nextPage();
    pagedFixture.detectChanges();
    expect(pagedComponent.currentPage()).toBe(2);
    expect(pagedComponent.leaderboard().length).toBe(5);
  });
});
