import { Injectable } from '@angular/core';

export type BlackjackExitCallback = (onExited: () => void, onStayed?: () => void) => boolean;

@Injectable({ providedIn: 'root' })
export class BlackjackExitService {
  private requestExitCallback: BlackjackExitCallback | null = null;

  register(requestExit: BlackjackExitCallback): void {
    this.requestExitCallback = requestExit;
  }

  clear(expected?: BlackjackExitCallback): void {
    if (!expected || this.requestExitCallback === expected) {
      this.requestExitCallback = null;
    }
  }

  requestExit(onExited: () => void, onStayed?: () => void): boolean {
    if (!this.requestExitCallback) {
      onExited();
      return true;
    }
    return this.requestExitCallback(onExited, onStayed);
  }
}
