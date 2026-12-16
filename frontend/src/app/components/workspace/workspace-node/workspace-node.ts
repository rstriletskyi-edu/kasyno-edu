import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { HlmResizableImports } from '@spartan-ng/helm/resizable';
import { WorkspaceLayoutService } from '../workspace-layout.service';
import { PanelNode } from '../workspace-panel.model';
import { WorkspacePanel } from '../workspace-panel/workspace-panel';

@Component({
  selector: 'app-workspace-node',
  imports: [HlmResizableImports, WorkspacePanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './workspace-node.html',
  styleUrl: './workspace-node.css',
})
export class WorkspaceNode {
  readonly node = input.required<PanelNode>();

  protected readonly workspace = inject(WorkspaceLayoutService);

  minSizeFor(childCount: number): number {
    if (childCount <= 1) {
      return 0;
    }
    return Math.min(15, Math.floor(80 / childCount));
  }

  onLayoutChange(splitId: string, sizes: number[]): void {
    this.workspace.updateSplitSizes(splitId, sizes);
  }
}
