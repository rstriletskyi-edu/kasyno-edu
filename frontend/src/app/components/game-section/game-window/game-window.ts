import { Component, effect, inject, input, viewChild } from '@angular/core';
import { BlackjackExitService } from '../../../services/blackjack-exit.service';
import { Blackjack } from '../games/blackjack-components/blackjack/blackjack';
import { Roulette } from '../games/roulette-components/roulette/roulette';
import { Slots } from '../games/slots-components/slots/slots';

export type GameType = 'blackjack' | 'roulette' | 'slots';

@Component({
  imports: [Blackjack, Roulette, Slots],
  selector: 'game-window',
  styleUrl: './game-window.css',
  templateUrl: './game-window.html',
})
export class GameWindow {
  readonly selectedGame = input<GameType | null>(null);
  private readonly blackjack = viewChild(Blackjack);
  private readonly exitService = inject(BlackjackExitService);

  constructor() {
    effect(() => {
      const selected = this.selectedGame();
      if (selected !== 'blackjack') {
        this.exitService.clear();
        return;
      }

      const component = this.blackjack();
      if (component) {
        this.exitService.register((onExited, onStayed) =>
          component.requestExit(onExited, onStayed),
        );
      }
    });
  }

  requestBlackjackExit(onExited: () => void): boolean {
    const component = this.blackjack();
    if (!component) {
      onExited();
      return true;
    }
    return component.requestExit(onExited);
  }
}
