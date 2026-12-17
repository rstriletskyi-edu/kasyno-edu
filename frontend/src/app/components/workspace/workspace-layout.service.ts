import { Injectable, computed, inject, signal } from '@angular/core';
import { WORKSPACE_LAYOUT_STORAGE_KEY } from '../../services/app-storage-keys';
import { LocalStorageService } from '../../services/local-storage.service';
import {
  AddPanelSide,
  PanelContentType,
  PanelLeafNode,
  PanelNode,
  PanelSplitNode,
  SplitDirection,
  isValidPanelContentType,
} from './workspace-panel.model';

function createInitialLeaf(id = 'panel-1'): PanelLeafNode {
  return { kind: 'leaf', id, content: 'empty' };
}

function normalizeSizes(sizes: readonly number[]): number[] {
  if (sizes.length === 0) {
    return [];
  }

  const sanitized = sizes.map((size) => (Number.isFinite(size) && size > 0 ? size : 0));
  const total = sanitized.reduce((sum, size) => sum + size, 0);

  if (total <= 0) {
    const even = 100 / sizes.length;
    return sizes.map(() => even);
  }

  return sanitized.map((size) => (size / total) * 100);
}

function conflictingContentType(type: PanelContentType): PanelContentType | null {
  if (type === 'learning-browser') {
    return 'learning-quiz';
  }
  if (type === 'learning-quiz') {
    return 'learning-browser';
  }
  return null;
}

function collectLeaves(node: PanelNode, result: PanelLeafNode[] = []): PanelLeafNode[] {
  if (node.kind === 'leaf') {
    result.push(node);
    return result;
  }

  for (const child of node.children) {
    collectLeaves(child, result);
  }
  return result;
}

@Injectable({ providedIn: 'root' })
export class WorkspaceLayoutService {
  private readonly storageService = inject(LocalStorageService);
  private nextIdCounter = 1;

  readonly root = signal<PanelNode>(createInitialLeaf('panel-1'));
  readonly isResizing = signal<boolean>(false);

  readonly leaves = computed<readonly PanelLeafNode[]>(() => collectLeaves(this.root()));

  readonly leafCount = computed(() => this.leaves().length);

  readonly openContentTypes = computed<ReadonlySet<PanelContentType>>(() => {
    const open = new Set<PanelContentType>();
    for (const leaf of this.leaves()) {
      if (leaf.content !== 'empty') {
        open.add(leaf.content);
      }
    }
    return open;
  });

  readonly isLeaderboardOpen = computed(
    () =>
      this.openContentTypes().has('rating-coins') ||
      this.openContentTypes().has('rating-questions'),
  );

  constructor() {
    this.restore();
  }

  isContentTypeOpen(type: PanelContentType): boolean {
    return type !== 'empty' && this.openContentTypes().has(type);
  }

  isContentTypeDisabled(type: PanelContentType): boolean {
    if (type === 'empty') {
      return false;
    }
    if (this.isContentTypeOpen(type)) {
      return true;
    }
    const conflict = conflictingContentType(type);
    return conflict !== null && this.isContentTypeOpen(conflict);
  }

  canClosePanel(panelId: string): boolean {
    const currentRoot = this.root();
    if (currentRoot.kind === 'leaf') {
      return currentRoot.id === panelId && currentRoot.content !== 'empty';
    }
    return this.leaves().some((leaf) => leaf.id === panelId);
  }

  setPanelContent(panelId: string, content: PanelContentType): boolean {
    if (content !== 'empty') {
      const conflict = conflictingContentType(content);
      const existingConflict = this.leaves().find(
        (leaf) =>
          leaf.id !== panelId &&
          (leaf.content === content || (conflict !== null && leaf.content === conflict)),
      );
      if (existingConflict) {
        return false;
      }
    }

    let updated = false;
    const nextRoot = this.mapLeaf(this.root(), panelId, (leaf) => {
      updated = true;
      return { ...leaf, content };
    });

    if (updated) {
      this.root.set(nextRoot);
      this.persist();
    }
    return updated;
  }

  addPanelAtSide(
    targetPanelId: string,
    side: AddPanelSide,
    initialContent: PanelContentType = 'empty',
  ): string | null {
    if (initialContent !== 'empty' && this.isContentTypeDisabled(initialContent)) {
      return null;
    }

    const direction: SplitDirection =
      side === 'left' || side === 'right' ? 'horizontal' : 'vertical';
    const insertBefore = side === 'left' || side === 'top';
    const newLeaf: PanelLeafNode = {
      kind: 'leaf',
      id: this.allocateId('panel'),
      content: initialContent,
    };

    const result = this.insertRelativeToTarget(
      this.root(),
      targetPanelId,
      direction,
      insertBefore,
      newLeaf,
    );
    if (!result.inserted) {
      return null;
    }

    this.root.set(result.node);
    this.persist();
    return newLeaf.id;
  }

  closePanel(panelId: string): PanelContentType | null {
    const currentRoot = this.root();
    if (currentRoot.kind === 'leaf') {
      if (currentRoot.id !== panelId || currentRoot.content === 'empty') {
        return null;
      }
      const previous = currentRoot.content;
      this.root.set({ ...currentRoot, content: 'empty' });
      this.persist();
      return previous;
    }

    const result = this.removeLeaf(currentRoot, panelId);
    if (!result.removedContent || !result.node) {
      return null;
    }

    this.root.set(result.node);
    this.persist();
    return result.removedContent;
  }

  closeLeaderboards(): void {
    const targetIds = this.leaves()
      .filter((leaf) => leaf.content === 'rating-coins' || leaf.content === 'rating-questions')
      .map((leaf) => leaf.id);

    for (const id of targetIds) {
      this.closePanel(id);
    }
  }

  updateSplitSizes(splitId: string, sizes: readonly number[]): void {
    let changed = false;
    const nextRoot = this.mapSplit(this.root(), splitId, (split) => {
      if (sizes.length !== split.children.length) {
        return split;
      }
      if (sizes.some((size) => !Number.isFinite(size) || size <= 0)) {
        return split;
      }

      const normalized = normalizeSizes(sizes);
      const isNoOp =
        split.sizes.length === normalized.length &&
        normalized.every((size, index) => Math.abs(size - split.sizes[index]) < 0.05);
      if (isNoOp) {
        return split;
      }

      changed = true;
      return { ...split, sizes: normalized };
    });

    if (changed) {
      this.root.set(nextRoot);
      this.persist();
    }
  }

  reset(): void {
    this.nextIdCounter = 1;
    this.isResizing.set(false);
    this.root.set(createInitialLeaf('panel-1'));
    this.storageService.removeItem(WORKSPACE_LAYOUT_STORAGE_KEY);
  }

  restore(): void {
    const saved = this.storageService.getItem<unknown>(WORKSPACE_LAYOUT_STORAGE_KEY);
    if (!saved) {
      this.nextIdCounter = 1;
      this.root.set(createInitialLeaf('panel-1'));
      return;
    }

    const seenIds = new Set<string>();
    const seenContentTypes = new Set<PanelContentType>();
    const sanitized = this.sanitizeNode(saved, seenIds, seenContentTypes);

    if (!sanitized) {
      this.nextIdCounter = 1;
      this.root.set(createInitialLeaf('panel-1'));
      this.storageService.removeItem(WORKSPACE_LAYOUT_STORAGE_KEY);
      return;
    }

    this.reconcileCounter(sanitized);
    this.root.set(sanitized);
  }

  private allocateId(prefix: 'panel' | 'split'): string {
    this.nextIdCounter += 1;
    return `${prefix}-${this.nextIdCounter}`;
  }

  private persist(): void {
    this.storageService.setItem<PanelNode>(WORKSPACE_LAYOUT_STORAGE_KEY, this.root());
  }

  private mapLeaf(
    node: PanelNode,
    targetId: string,
    mapper: (leaf: PanelLeafNode) => PanelLeafNode,
  ): PanelNode {
    if (node.kind === 'leaf') {
      return node.id === targetId ? mapper(node) : node;
    }

    let childChanged = false;
    const nextChildren = node.children.map((child) => {
      const mapped = this.mapLeaf(child, targetId, mapper);
      if (mapped !== child) {
        childChanged = true;
      }
      return mapped;
    });

    return childChanged ? { ...node, children: nextChildren } : node;
  }

  private mapSplit(
    node: PanelNode,
    targetSplitId: string,
    mapper: (split: PanelSplitNode) => PanelSplitNode,
  ): PanelNode {
    if (node.kind === 'leaf') {
      return node;
    }

    if (node.id === targetSplitId) {
      return mapper(node);
    }

    let childChanged = false;
    const nextChildren = node.children.map((child) => {
      const mapped = this.mapSplit(child, targetSplitId, mapper);
      if (mapped !== child) {
        childChanged = true;
      }
      return mapped;
    });

    return childChanged ? { ...node, children: nextChildren } : node;
  }

  private insertRelativeToTarget(
    node: PanelNode,
    targetPanelId: string,
    direction: SplitDirection,
    insertBefore: boolean,
    newLeaf: PanelLeafNode,
  ): { node: PanelNode; inserted: boolean } {
    if (node.kind === 'leaf') {
      if (node.id !== targetPanelId) {
        return { node, inserted: false };
      }

      const splitNode: PanelSplitNode = {
        kind: 'split',
        id: this.allocateId('split'),
        direction,
        children: insertBefore ? [newLeaf, node] : [node, newLeaf],
        sizes: [50, 50],
      };
      return { node: splitNode, inserted: true };
    }

    const directIndex = node.children.findIndex(
      (child) => child.kind === 'leaf' && child.id === targetPanelId,
    );

    if (directIndex !== -1 && node.direction === direction) {
      const targetSize = node.sizes[directIndex] ?? 100 / node.children.length;
      const halfSize = targetSize / 2;
      const insertIndex = insertBefore ? directIndex : directIndex + 1;

      const nextChildren = [...node.children];
      nextChildren.splice(insertIndex, 0, newLeaf);

      const nextSizes = [...node.sizes];
      nextSizes[directIndex] = halfSize;
      nextSizes.splice(insertIndex, 0, halfSize);

      return {
        node: {
          ...node,
          children: nextChildren,
          sizes: normalizeSizes(nextSizes),
        },
        inserted: true,
      };
    }

    for (let index = 0; index < node.children.length; index++) {
      const childResult = this.insertRelativeToTarget(
        node.children[index],
        targetPanelId,
        direction,
        insertBefore,
        newLeaf,
      );
      if (childResult.inserted) {
        const nextChildren = [...node.children];
        nextChildren[index] = childResult.node;
        return {
          node: { ...node, children: nextChildren },
          inserted: true,
        };
      }
    }

    return { node, inserted: false };
  }

  private removeLeaf(
    node: PanelNode,
    targetPanelId: string,
  ): { node: PanelNode | null; removedContent: PanelContentType | null } {
    if (node.kind === 'leaf') {
      if (node.id === targetPanelId) {
        return { node: null, removedContent: node.content };
      }
      return { node, removedContent: null };
    }

    for (let index = 0; index < node.children.length; index++) {
      const child = node.children[index];
      const childResult = this.removeLeaf(child, targetPanelId);
      if (childResult.removedContent === null) {
        continue;
      }

      if (childResult.node === null) {
        const nextChildren = node.children.filter((_, i) => i !== index);
        const nextSizes = node.sizes.filter((_, i) => i !== index);

        if (nextChildren.length === 0) {
          return { node: null, removedContent: childResult.removedContent };
        }
        if (nextChildren.length === 1) {
          return { node: nextChildren[0], removedContent: childResult.removedContent };
        }

        return {
          node: {
            ...node,
            children: nextChildren,
            sizes: normalizeSizes(nextSizes),
          },
          removedContent: childResult.removedContent,
        };
      }

      const nextChildren = [...node.children];
      nextChildren[index] = childResult.node;
      return {
        node: { ...node, children: nextChildren },
        removedContent: childResult.removedContent,
      };
    }

    return { node, removedContent: null };
  }

  private sanitizeNode(
    raw: unknown,
    seenIds: Set<string>,
    seenContentTypes: Set<PanelContentType>,
  ): PanelNode | null {
    if (!raw || typeof raw !== 'object') {
      return null;
    }

    const candidate = raw as Record<string, unknown>;
    const rawId = typeof candidate['id'] === 'string' ? candidate['id'].trim() : '';

    if (candidate['kind'] === 'leaf') {
      let content: PanelContentType = isValidPanelContentType(candidate['content'])
        ? candidate['content']
        : 'empty';
      if (content !== 'empty') {
        const conflict = conflictingContentType(content);
        if (
          seenContentTypes.has(content) ||
          (conflict !== null && seenContentTypes.has(conflict))
        ) {
          content = 'empty';
        } else {
          seenContentTypes.add(content);
        }
      }

      const id = rawId && !seenIds.has(rawId) ? rawId : this.allocateId('panel');
      seenIds.add(id);
      return { kind: 'leaf', id, content };
    }

    if (candidate['kind'] === 'split') {
      const direction: SplitDirection =
        candidate['direction'] === 'vertical'
          ? 'vertical'
          : candidate['direction'] === 'horizontal'
            ? 'horizontal'
            : 'horizontal';
      const rawChildren = Array.isArray(candidate['children']) ? candidate['children'] : [];
      const rawSizes = Array.isArray(candidate['sizes']) ? candidate['sizes'] : [];

      const children: PanelNode[] = [];
      const sizes: number[] = [];

      rawChildren.forEach((rawChild, index) => {
        const sanitizedChild = this.sanitizeNode(rawChild, seenIds, seenContentTypes);
        if (sanitizedChild) {
          children.push(sanitizedChild);
          const rawSize = rawSizes[index];
          sizes.push(
            typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 1,
          );
        }
      });

      if (children.length === 0) {
        return null;
      }
      if (children.length === 1) {
        return children[0];
      }

      const id = rawId && !seenIds.has(rawId) ? rawId : this.allocateId('split');
      seenIds.add(id);
      return {
        kind: 'split',
        id,
        direction,
        children,
        sizes: normalizeSizes(sizes),
      };
    }

    return null;
  }

  private reconcileCounter(node: PanelNode): void {
    const match = /^(?:panel|split)-(\d+)$/.exec(node.id);
    if (match) {
      const numeric = Number(match[1]);
      if (Number.isFinite(numeric) && numeric > this.nextIdCounter) {
        this.nextIdCounter = numeric;
      }
    }

    if (node.kind === 'split') {
      for (const child of node.children) {
        this.reconcileCounter(child);
      }
    }
  }
}
