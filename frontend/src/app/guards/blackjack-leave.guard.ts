import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';

import { BlackjackExitService } from '../services/blackjack-exit.service';

export const blackjackLeaveGuard: CanDeactivateFn<unknown> = () => {
  const exitService = inject(BlackjackExitService);

  return new Promise<boolean>((resolve) => {
    exitService.requestExit(
      () => resolve(true),
      () => resolve(false),
    );
  });
};
