import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { RESET_LEARNING_SESSION_EVENT } from '../../services/app-storage-keys';
import { LeaderboardService } from '../../services/leaderboard.service';
import { WorkspaceLayoutService } from '../workspace/workspace-layout.service';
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
  let workspace: WorkspaceLayoutService;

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

    workspace = TestBed.inject(WorkspaceLayoutService);
    fixture = TestBed.createComponent(Homepage);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('starts with a single empty panel and no page-level leaderboard bar', () => {
    expect(component).toBeTruthy();
    expect(fixture.nativeElement.querySelectorAll('app-workspace-panel').length).toBe(1);
    expect(fixture.nativeElement.querySelector('[data-panel-selector-trigger]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.leaderboard-shared-bar')).toBeNull();
  });

  it('renders pagination controls inside each ranking container instead of a shared page bar', async () => {
    workspace.setPanelContent('panel-1', 'rating-questions');
    workspace.addPanelAtSide('panel-1', 'right', 'rating-coins');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.leaderboard-shared-bar')).toBeNull();
    const footers = fixture.nativeElement.querySelectorAll(
      '.leaderboard-container .leaderboard-footer',
    );
    expect(footers.length).toBe(2);
    expect(fixture.nativeElement.querySelector('#questionsLeaderboardPageSize')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('#coinsLeaderboardPageSize')).toBeTruthy();
  });

  it('resets the workspace to a single blank panel on reset-learning-session event', () => {
    workspace.setPanelContent('panel-1', 'rating-coins');
    workspace.addPanelAtSide('panel-1', 'right', 'learning-browser');
    fixture.detectChanges();
    expect(workspace.leafCount()).toBe(2);

    window.dispatchEvent(new Event(RESET_LEARNING_SESSION_EVENT));
    fixture.detectChanges();

    expect(workspace.leafCount()).toBe(1);
    expect(workspace.root()).toEqual({ kind: 'leaf', id: 'panel-1', content: 'empty' });
  });
});
