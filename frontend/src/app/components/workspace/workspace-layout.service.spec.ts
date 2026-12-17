import { TestBed } from '@angular/core/testing';
import { WORKSPACE_LAYOUT_STORAGE_KEY } from '../../services/app-storage-keys';
import { WorkspaceLayoutService } from './workspace-layout.service';
import { PanelSplitNode } from './workspace-panel.model';

describe('WorkspaceLayoutService', () => {
  let service: WorkspaceLayoutService;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(WorkspaceLayoutService);
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('starts with a single empty leaf panel that cannot be closed', () => {
    expect(service.root()).toEqual({ kind: 'leaf', id: 'panel-1', content: 'empty' });
    expect(service.leafCount()).toBe(1);
    expect(service.canClosePanel('panel-1')).toBe(false);
    expect(service.isLeaderboardOpen()).toBe(false);
  });

  it('sets panel content and rejects duplicate non-empty content types across panels', () => {
    expect(service.setPanelContent('panel-1', 'game-blackjack')).toBe(true);
    expect(service.isContentTypeOpen('game-blackjack')).toBe(true);
    expect(service.canClosePanel('panel-1')).toBe(true);

    const secondId = service.addPanelAtSide('panel-1', 'right');
    expect(secondId).toBeTruthy();

    expect(service.setPanelContent(secondId!, 'game-blackjack')).toBe(false);
    expect(service.setPanelContent(secondId!, 'game-slots')).toBe(true);
    expect(service.isContentTypeOpen('game-slots')).toBe(true);
  });

  it('adds panels on all 4 sides, inserts into same-direction splits, and nests orthogonal splits', () => {
    const rightId = service.addPanelAtSide('panel-1', 'right');
    expect(rightId).toBeTruthy();

    let root = service.root() as PanelSplitNode;
    expect(root.kind).toBe('split');
    expect(root.direction).toBe('horizontal');
    expect(root.children.map((c) => c.id)).toEqual(['panel-1', rightId]);
    expect(root.sizes).toEqual([50, 50]);

    const leftId = service.addPanelAtSide('panel-1', 'left');
    expect(leftId).toBeTruthy();
    root = service.root() as PanelSplitNode;
    expect(root.direction).toBe('horizontal');
    expect(root.children.map((c) => c.id)).toEqual([leftId, 'panel-1', rightId]);
    expect(root.sizes.reduce((sum, s) => sum + s, 0)).toBeCloseTo(100, 5);
    expect(root.sizes[0]).toBeCloseTo(25, 5);
    expect(root.sizes[1]).toBeCloseTo(25, 5);
    expect(root.sizes[2]).toBeCloseTo(50, 5);

    const bottomId = service.addPanelAtSide('panel-1', 'bottom');
    expect(bottomId).toBeTruthy();
    root = service.root() as PanelSplitNode;
    const nested = root.children[1] as PanelSplitNode;
    expect(nested.kind).toBe('split');
    expect(nested.direction).toBe('vertical');
    expect(nested.children.map((c) => c.id)).toEqual(['panel-1', bottomId]);
    expect(nested.sizes).toEqual([50, 50]);

    const topId = service.addPanelAtSide('panel-1', 'top');
    expect(topId).toBeTruthy();
    root = service.root() as PanelSplitNode;
    const updatedNested = root.children[1] as PanelSplitNode;
    expect(updatedNested.children.map((c) => c.id)).toEqual([topId, 'panel-1', bottomId]);
    expect(updatedNested.sizes.reduce((sum, s) => sum + s, 0)).toBeCloseTo(100, 5);
  });

  it('closes panels, redistributes sibling sizes, collapses single-child splits, and resets the last panel to empty', () => {
    service.setPanelContent('panel-1', 'game-blackjack');
    const secondId = service.addPanelAtSide('panel-1', 'right', 'learning-quiz')!;
    const thirdId = service.addPanelAtSide(secondId, 'bottom', 'rating-coins')!;

    expect(service.isLeaderboardOpen()).toBe(true);
    expect(service.leafCount()).toBe(3);

    expect(service.closePanel(thirdId)).toBe('rating-coins');
    expect(service.isLeaderboardOpen()).toBe(false);
    expect(service.leafCount()).toBe(2);

    const splitAfterFirstClose = service.root() as PanelSplitNode;
    expect(splitAfterFirstClose.kind).toBe('split');
    expect(splitAfterFirstClose.children.map((c) => c.id)).toEqual(['panel-1', secondId]);
    expect(splitAfterFirstClose.sizes).toEqual([50, 50]);

    expect(service.closePanel(secondId)).toBe('learning-quiz');
    expect(service.leafCount()).toBe(1);
    expect(service.root()).toEqual({ kind: 'leaf', id: 'panel-1', content: 'game-blackjack' });

    expect(service.closePanel('panel-1')).toBe('game-blackjack');
    expect(service.root()).toEqual({ kind: 'leaf', id: 'panel-1', content: 'empty' });
    expect(service.canClosePanel('panel-1')).toBe(false);
  });

  it('updates split sizes, persists to localStorage, restores cleanly, and recovers from corrupted storage', () => {
    const rightId = service.addPanelAtSide('panel-1', 'right', 'game-roulette')!;
    const root = service.root() as PanelSplitNode;

    service.updateSplitSizes(root.id, [30, 70]);
    expect((service.root() as PanelSplitNode).sizes).toEqual([30, 70]);

    const rawStored = localStorage.getItem(WORKSPACE_LAYOUT_STORAGE_KEY);
    expect(rawStored).toBeTruthy();

    service.restore();
    const restored = service.root() as PanelSplitNode;
    expect(restored.kind).toBe('split');
    expect(restored.sizes).toEqual([30, 70]);

    const thirdId = service.addPanelAtSide(rightId, 'bottom');
    expect(thirdId).toBeTruthy();
    expect(thirdId).not.toBe('panel-1');
    expect(thirdId).not.toBe(rightId);

    localStorage.setItem(WORKSPACE_LAYOUT_STORAGE_KEY, '{broken-json');
    service.restore();
    expect(service.root()).toEqual({ kind: 'leaf', id: 'panel-1', content: 'empty' });

    service.reset();
    expect(localStorage.getItem(WORKSPACE_LAYOUT_STORAGE_KEY)).toBeNull();
  });

  it('deduplicates repeated non-empty content types when restoring from storage', () => {
    localStorage.setItem(
      WORKSPACE_LAYOUT_STORAGE_KEY,
      JSON.stringify({
        kind: 'split',
        id: 'split-1',
        direction: 'horizontal',
        sizes: [50, 50],
        children: [
          { kind: 'leaf', id: 'panel-1', content: 'game-slots' },
          { kind: 'leaf', id: 'panel-2', content: 'game-slots' },
        ],
      }),
    );

    service.restore();
    const restored = service.root() as PanelSplitNode;
    expect((restored.children[0] as { content: string }).content).toBe('game-slots');
    expect((restored.children[1] as { content: string }).content).toBe('empty');
  });

  it('forbids opening Przeglądaj pytania while learning quiz is active and vice versa', () => {
    expect(service.setPanelContent('panel-1', 'learning-quiz')).toBe(true);
    expect(service.isContentTypeDisabled('learning-browser')).toBe(true);

    const secondId = service.addPanelAtSide('panel-1', 'right')!;
    expect(service.setPanelContent(secondId, 'learning-browser')).toBe(false);
    expect(service.addPanelAtSide('panel-1', 'bottom', 'learning-browser')).toBeNull();

    service.closePanel('panel-1');
    expect(service.isContentTypeDisabled('learning-browser')).toBe(false);
    expect(service.setPanelContent(secondId, 'learning-browser')).toBe(true);
    expect(service.isContentTypeDisabled('learning-quiz')).toBe(true);

    localStorage.setItem(
      WORKSPACE_LAYOUT_STORAGE_KEY,
      JSON.stringify({
        kind: 'split',
        id: 'split-1',
        direction: 'horizontal',
        sizes: [50, 50],
        children: [
          { kind: 'leaf', id: 'panel-1', content: 'learning-quiz' },
          { kind: 'leaf', id: 'panel-2', content: 'learning-browser' },
        ],
      }),
    );

    service.restore();
    const restored = service.root() as PanelSplitNode;
    expect((restored.children[0] as { content: string }).content).toBe('learning-quiz');
    expect((restored.children[1] as { content: string }).content).toBe('empty');
  });
});
