import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { LeaderboardService } from '../../services/leaderboard.service';
import { LeaderboardControlsService } from '../learning-section/leaderboard/leaderboard-controls.service';
import { Homepage } from './homepage';

function createEntries(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    rank: index + 1,
    display_name: `Gracz ${index + 1}`,
    value: 1000 - index,
    is_current_user: false,
  }));
}

describe('Homepage', () => {
  let component: Homepage;
  let fixture: ComponentFixture<Homepage>;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();

    await TestBed.configureTestingModule({
      imports: [Homepage],
      providers: [
        {
          provide: LeaderboardService,
          useValue: {
            getCreditsLeaderboard: vi.fn().mockReturnValue(
              of({
                entries: createEntries(25),
                current_user: null,
                updated_at: '2026-01-01T00:00:00Z',
              }),
            ),
            getQuestionsLeaderboard: vi.fn().mockReturnValue(
              of({
                entries: createEntries(25),
                current_user: null,
                updated_at: '2026-01-01T00:00:00Z',
              }),
            ),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Homepage);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('renders single shared return button, page size selector and pagination for both leaderboards', async () => {
    const leaderboardBtn = fixture.nativeElement.querySelector(
      '.leaderboard-button',
    ) as HTMLButtonElement;
    leaderboardBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.return-button').length).toBe(1);
    expect(fixture.nativeElement.querySelectorAll('#sharedLeaderboardPageSize').length).toBe(1);
    expect(fixture.nativeElement.querySelectorAll('.pagination-buttons').length).toBe(1);

    const controls = TestBed.inject(LeaderboardControlsService);
    expect(controls.totalPages()).toBe(2);
    expect(controls.currentPage()).toBe(1);

    controls.nextPage();
    fixture.detectChanges();
    expect(controls.currentPage()).toBe(2);

    const returnBtn = fixture.nativeElement.querySelector('.return-button') as HTMLButtonElement;
    returnBtn.click();
    fixture.detectChanges();

    expect(component.isLeaderboardOpen()).toBe(false);
    expect(fixture.nativeElement.querySelector('.leaderboard-shared-bar')).toBeNull();
  });
});
