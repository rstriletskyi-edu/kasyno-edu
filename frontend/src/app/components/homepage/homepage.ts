import { Component, HostListener, inject } from '@angular/core';
import { RESET_LEARNING_SESSION_EVENT } from '../../services/app-storage-keys';
import { WorkspaceLayoutService } from '../workspace/workspace-layout.service';
import { WorkspaceNode } from '../workspace/workspace-node/workspace-node';

@Component({
  imports: [WorkspaceNode],
  selector: 'homepage',
  styleUrl: './homepage.css',
  templateUrl: './homepage.html',
})
export class Homepage {
  protected readonly workspace = inject(WorkspaceLayoutService);

  @HostListener(`window:${RESET_LEARNING_SESSION_EVENT}`)
  onResetSession(): void {
    this.workspace.reset();
  }
}
