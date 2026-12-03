import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class BlackjackExitService {
  private requestExitCallback: ((onExited: () => void, onStayed?: () => void) => boolean) | null =
    null;

  register(requestExit: (onExited: () => void, onStayed?: () => void) => boolean): void {
    this.requestExitCallback = requestExit;
  }

  clear(): void {
    this.requestExitCallback = null;
  }

  requestExit(onExited: () => void, onStayed?: () => void): boolean {
    if (!this.requestExitCallback) {
      onExited();
      return true;
    }
    return this.requestExitCallback(onExited, onStayed);
  }
}
