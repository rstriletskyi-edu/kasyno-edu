import { Component, inject, input, OnChanges, signal, SimpleChanges } from '@angular/core';
import { FirebaseAuthService } from '../../services/firebase-auth.service';
import { GameType as StatsGameKey } from '../../services/user-stats.service';
import { GameType, GameWindow } from './game-window/game-window';
import { Leaderboard_Coins } from '../learning-section/leaderboard/leaderboard_coins/leaderboard_coins';

export interface GameOption {
  id: GameType;
  name: string;
  icon: string;
}

export interface GameDefinition extends GameOption {
  statsKey: StatsGameKey;
}

export const GAME_DEFINITIONS: readonly GameDefinition[] = [
  { id: 'blackjack', statsKey: StatsGameKey.BLACKJACK, name: 'Blackjack', icon: '🃏' },
  { id: 'roulette', statsKey: StatsGameKey.RULETA, name: 'Ruletka', icon: '🎡' },
  { id: 'slots', statsKey: StatsGameKey.SLOTS, name: 'Sloty', icon: '🎰' },
];

export type GameSectionView = 'menu' | 'leaderboard-coins';

@Component({
  imports: [GameWindow, Leaderboard_Coins],
  selector: 'game-section',
  styleUrl: './game-section.css',
  templateUrl: './game-section.html',
})
export class GameSection implements OnChanges {
  private readonly auth = inject(FirebaseAuthService);

  protected readonly dropdownOpen = signal(false);
  protected readonly activeView = signal<GameSectionView>('menu');
  protected readonly selectedGame = signal<GameOption | null>(null);
  protected readonly loading = signal<boolean>(false);
  protected readonly error = signal<boolean>(false);
  protected readonly errorMessage = signal<string>('');
  readonly resetView = input(false);
  readonly openLeaderboardView = input(false);

  ngOnChanges(changes: SimpleChanges): void {

    if (changes['openLeaderboardView']) {
        this.openLeaderboard();

    }
    if (changes['resetView']) {
      this.returnToMenu();
    }
  }

  returnToMenu(): void {
    this.activeView.set('menu');
    this.selectedGame.set(null);
    this.error.set(false);
    this.errorMessage.set('');
  }

  openLeaderboard(): void {
    this.activeView.set('leaderboard-coins');
  }

  protected readonly games: readonly GameDefinition[] = GAME_DEFINITIONS;

  toggleDropdown(): void {
    this.dropdownOpen.update((open) => !open);
  }

  async selectGame(game: GameOption): Promise<void> {
    this.dropdownOpen.set(false);

    if (this.selectedGame()?.id === 'blackjack' && game.id !== 'blackjack') {
      const canLeave = this.gameWindow?.requestBlackjackExit(() => {
        void this.applySelectedGame(game);
      });
      if (canLeave === false) {
        return;
      }
      return;
    }

    await this.applySelectedGame(game);
  }

  private async applySelectedGame(game: GameOption): Promise<void> {
    if (this.loading()) {
      return;
    }

    this.error.set(false);
    this.errorMessage.set('');
    this.loading.set(true);

    try {
      if (!this.auth.isConfigured) {
        this.selectedGame.set(null);
        this.error.set(true);
        this.errorMessage.set('Użytkownik niezalogowany. Zaloguj się, aby rozpocząć grę.');
        return;
      }

      const user = await this.auth.getCurrentUser();
      if (!user) {
        this.selectedGame.set(null);
        this.error.set(true);
        this.errorMessage.set('Użytkownik niezalogowany. Zaloguj się, aby rozpocząć grę.');
        return;
      }

      this.selectedGame.set(game);
    } catch {
      this.selectedGame.set(null);
      this.error.set(true);
      this.errorMessage.set('Użytkownik niezalogowany. Zaloguj się, aby rozpocząć grę.');
    } finally {
      this.loading.set(false);
    }
  }
}
