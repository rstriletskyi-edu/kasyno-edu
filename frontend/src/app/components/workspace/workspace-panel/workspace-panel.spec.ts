import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { CurrentUserService } from '../../../services/current-user.service';
import { FlashcardsService } from '../../../services/flashcards.service';
import { LeaderboardService } from '../../../services/leaderboard.service';
import { LlmEvalService } from '../../../services/llm-eval.service';
import { WorkspaceLayoutService } from '../workspace-layout.service';
import { WorkspaceNode } from '../workspace-node/workspace-node';

@Component({
  imports: [WorkspaceNode],
  template: `<div class="h-[600px] w-[800px]">
    <app-workspace-node [node]="workspace.root()" />
  </div>`,
})
class WorkspaceTestHost {
  readonly workspace = TestBed.inject(WorkspaceLayoutService);
}

describe('WorkspacePanel', () => {
  let fixture: ComponentFixture<WorkspaceTestHost>;
  let workspace: WorkspaceLayoutService;
  let isSignedIn: ReturnType<typeof signal<boolean>>;
  let usersServiceMock: {
    isSignedIn: ReturnType<typeof signal<boolean>>;
    getMe: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();

    isSignedIn = signal(false);
    usersServiceMock = {
      isSignedIn,
      getMe: vi.fn().mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 }))),
    };

    await TestBed.configureTestingModule({
      imports: [WorkspaceTestHost],
      providers: [
        { provide: CurrentUserService, useValue: usersServiceMock },
        {
          provide: LlmEvalService,
          useValue: {
            getLlmSession: vi.fn().mockReturnValue(of('session-1')),
            verifyLlmSession: vi.fn().mockReturnValue(of('session-1')),
            getAnswerEvaluation: vi.fn(),
          },
        },
        {
          provide: FlashcardsService,
          useValue: {
            getRandomFlashcard: vi.fn().mockReturnValue(
              of({
                id: 'card-1',
                question: 'Co to jest ROI?',
                expected_answer: 'Zwrot z inwestycji',
                category: 'Finanse',
              }),
            ),
            getConcreteFlashcard: vi.fn().mockReturnValue(
              of({
                id: 'card-1',
                question: 'Co to jest ROI?',
                expected_answer: 'Zwrot z inwestycji',
                category: 'Finanse',
              }),
            ),
            getFlashcards: vi.fn().mockReturnValue(
              of({
                items: [],
                page: 1,
                page_size: 10,
                total: 0,
                total_pages: 0,
              }),
            ),
          },
        },
        {
          provide: LeaderboardService,
          useValue: {
            getCreditsLeaderboard: vi
              .fn()
              .mockReturnValue(
                of({ entries: [], current_user: null, updated_at: '2026-01-01T00:00:00Z' }),
              ),
            getQuestionsLeaderboard: vi
              .fn()
              .mockReturnValue(
                of({ entries: [], current_user: null, updated_at: '2026-01-01T00:00:00Z' }),
              ),
          },
        },
      ],
    }).compileComponents();

    workspace = TestBed.inject(WorkspaceLayoutService);
    fixture = TestBed.createComponent(WorkspaceTestHost);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.querySelectorAll('.cdk-overlay-container').forEach((el) => (el.innerHTML = ''));
  });

  it('initially renders a single blank panel with dropdown button and no close button', () => {
    const panels = fixture.nativeElement.querySelectorAll('app-workspace-panel');
    expect(panels.length).toBe(1);
    expect(fixture.nativeElement.querySelector('[data-panel-selector-trigger]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[data-panel-close]')).toBeNull();
  });

  it('adds new blank panels from all four side add buttons', () => {
    const getFirstPanel = () =>
      fixture.nativeElement.querySelector('app-workspace-panel') as HTMLElement;

    (getFirstPanel().querySelector('[data-add-side="right"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(workspace.leafCount()).toBe(2);

    (getFirstPanel().querySelector('[data-add-side="bottom"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(workspace.leafCount()).toBe(3);

    (getFirstPanel().querySelector('[data-add-side="left"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(workspace.leafCount()).toBe(4);

    (getFirstPanel().querySelector('[data-add-side="top"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(workspace.leafCount()).toBe(5);
  });

  it('shows dropdown categories, mounts game/learning/rating views, and disables already-open options', async () => {
    isSignedIn.set(true);

    const trigger = fixture.nativeElement.querySelector(
      '[data-panel-selector-trigger]',
    ) as HTMLButtonElement;
    trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    trigger.click();
    fixture.detectChanges();

    const menuItems = Array.from(
      document.querySelectorAll(
        '[data-slot="dropdown-menu"] [data-slot="dropdown-menu-sub-trigger"]',
      ),
    ) as HTMLElement[];
    expect(menuItems.map((el) => el.textContent?.trim())).toEqual(['Gry', 'Nauka', 'Rankingi']);

    // Open 'Gry' submenu
    menuItems[0].dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    menuItems[0].click();
    fixture.detectChanges();

    const subItems = Array.from(
      document.querySelectorAll('[data-slot="dropdown-menu-sub"] [data-slot="dropdown-menu-item"]'),
    ) as HTMLButtonElement[];
    expect(subItems.map((el) => el.textContent?.trim())).toEqual(['Blackjack', 'Ruletka', 'Sloty']);

    // Select 'Sloty' from submenu
    subItems[2].click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('game-window')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[data-panel-close]')).toBeTruthy();

    const secondId = workspace.addPanelAtSide('panel-1', 'right')!;
    fixture.detectChanges();

    // Open dropdown in second panel and verify 'Sloty' is disabled because it's already open
    const secondPanel = fixture.nativeElement.querySelector(
      `[data-panel-node-id="${secondId}"]`,
    ) as HTMLElement;
    const secondTrigger = secondPanel.querySelector(
      '[data-panel-selector-trigger]',
    ) as HTMLButtonElement;
    secondTrigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    secondTrigger.click();
    fixture.detectChanges();

    const secondMenuItems = Array.from(
      document.querySelectorAll(
        '[data-slot="dropdown-menu"] [data-slot="dropdown-menu-sub-trigger"]',
      ),
    ) as HTMLElement[];
    secondMenuItems[0].dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    secondMenuItems[0].click();
    fixture.detectChanges();

    const secondSubItems = Array.from(
      document.querySelectorAll('[data-slot="dropdown-menu-sub"] [data-slot="dropdown-menu-item"]'),
    ) as HTMLButtonElement[];
    expect(secondSubItems[2].disabled).toBe(true);
    expect(secondSubItems[0].disabled).toBe(false);

    workspace.setPanelContent(secondId, 'learning-quiz');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-learning-quiz-panel')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('display-cards')).toBeTruthy();

    const thirdId = workspace.addPanelAtSide(secondId, 'bottom')!;
    workspace.setPanelContent(thirdId, 'rating-coins');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('leaderboard-coins')).toBeTruthy();
    expect(workspace.isContentTypeOpen('game-slots')).toBe(true);
    expect(workspace.isContentTypeOpen('learning-quiz')).toBe(true);
    expect(workspace.isContentTypeOpen('rating-coins')).toBe(true);
  });

  it('shows unauthenticated prompt when opening a game while signed out', async () => {
    workspace.setPanelContent('panel-1', 'game-roulette');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const alert = fixture.nativeElement.querySelector('[role="alert"]') as HTMLElement;
    expect(alert).toBeTruthy();
    expect(alert.textContent).toContain('Użytkownik niezalogowany');
  });

  it('closes panels via top-right close button and resets last remaining panel to blank', async () => {
    workspace.setPanelContent('panel-1', 'learning-browser');
    const secondId = workspace.addPanelAtSide('panel-1', 'right', 'rating-questions')!;
    fixture.detectChanges();
    await fixture.whenStable();

    const closeButtons = fixture.nativeElement.querySelectorAll(
      '[data-panel-close]',
    ) as NodeListOf<HTMLButtonElement>;
    expect(closeButtons.length).toBe(2);

    const secondPanel = fixture.nativeElement.querySelector(
      `[data-panel-node-id="${secondId}"]`,
    ) as HTMLElement;
    (secondPanel.querySelector('[data-panel-close]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(workspace.leafCount()).toBe(1);
    expect(workspace.isContentTypeOpen('learning-browser')).toBe(true);

    (fixture.nativeElement.querySelector('[data-panel-close]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(workspace.leafCount()).toBe(1);
    expect(workspace.root()).toEqual({ kind: 'leaf', id: 'panel-1', content: 'empty' });
    expect(fixture.nativeElement.querySelector('[data-panel-close]')).toBeNull();
  });

  it('forbids opening Przeglądaj pytania when learning quiz is active and hides browse button in cards', async () => {
    workspace.setPanelContent('panel-1', 'learning-quiz');
    const secondId = workspace.addPanelAtSide('panel-1', 'right')!;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('display-cards .browse-button')).toBeNull();

    const secondPanel = fixture.nativeElement.querySelector(
      `[data-panel-node-id="${secondId}"]`,
    ) as HTMLElement;
    const secondTrigger = secondPanel.querySelector(
      '[data-panel-selector-trigger]',
    ) as HTMLButtonElement;
    secondTrigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    secondTrigger.click();
    fixture.detectChanges();

    const menuItems = Array.from(
      document.querySelectorAll(
        '[data-slot="dropdown-menu"] [data-slot="dropdown-menu-sub-trigger"]',
      ),
    ) as HTMLElement[];
    const learningTrigger = menuItems.find((el) => el.textContent?.includes('Nauka'))!;
    learningTrigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    learningTrigger.click();
    fixture.detectChanges();

    const learningSubItems = Array.from(
      document.querySelectorAll('[data-slot="dropdown-menu-sub"] [data-slot="dropdown-menu-item"]'),
    ) as HTMLButtonElement[];
    expect(learningSubItems.map((el) => el.textContent?.trim())).toEqual([
      'Rozpocznij naukę',
      'Przeglądaj pytania',
    ]);
    expect(learningSubItems[0].disabled).toBe(true);
    expect(learningSubItems[1].disabled).toBe(true);
  });
});
