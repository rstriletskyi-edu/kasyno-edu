import {
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  ViewChild,
  inject,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { CurrentUserService } from '../../services/current-user.service';
import { LocalStorageService } from '../../services/local-storage.service';
import { GameType as StatsGameKey } from '../../services/user-stats.service';
import { GameType, GameWindow } from './game-window/game-window';
import { BLACKJACK_ACTIVE_GAME_STORAGE_KEY } from './games/blackjack-components/blackjack/blackjack';
import { LEADERBOARD_STATE_STORAGE_KEY } from '../learning-section/leaderboard/leaderboard-controls.service';
import { Leaderboard_Coins } from '../learning-section/leaderboard/leaderboard_coins/leaderboard_coins';
import { RESET_LEARNING_SESSION_EVENT } from '../learning-section/learning-section';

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

export const GAME_SECTION_STATE_STORAGE_KEY = 'game_section_state';

export interface GameSectionState {
  activeView: GameSectionView;
  selectedGameId: GameType | null;
}

@Component({
  imports: [GameWindow, Leaderboard_Coins],
  selector: 'game-section',
  styleUrl: './game-section.css',
  templateUrl: './game-section.html',
})
export class GameSection implements OnInit {
  @ViewChild(GameWindow) private readonly gameWindow?: GameWindow;
  private readonly users = inject(CurrentUserService);
  private readonly storageService = inject(LocalStorageService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly dropdownOpen = signal(false);
  readonly activeView = signal<GameSectionView>('menu');
  protected readonly selectedGame = signal<GameOption | null>(null);
  protected readonly loading = signal<boolean>(false);
  protected readonly error = signal<boolean>(false);
  protected readonly errorMessage = signal<string>('');
  readonly returnToHome = output<void>();

  ngOnInit(): void {
    const savedState = this.storageService.getItem<Partial<GameSectionState>>(
      GAME_SECTION_STATE_STORAGE_KEY,
    );
    if (!savedState) {
      return;
    }

    if (savedState.activeView === 'leaderboard-coins') {
      this.activeView.set('leaderboard-coins');
      return;
    }

    if (savedState.selectedGameId) {
      const matchedGame = this.games.find((game) => game.id === savedState.selectedGameId);
      if (matchedGame) {
        this.applySelectedGame(matchedGame, true);
      } else {
        this.storageService.removeItem(GAME_SECTION_STATE_STORAGE_KEY);
      }
    }
  }

  @HostListener(`window:${RESET_LEARNING_SESSION_EVENT}`)
  onResetSession(): void {
    this.returnToMenu();
  }

  returnToMenu(): void {
    this.activeView.set('menu');
    this.selectedGame.set(null);
    this.error.set(false);
    this.errorMessage.set('');
    this.storageService.removeItem(GAME_SECTION_STATE_STORAGE_KEY);
    this.storageService.removeItem(BLACKJACK_ACTIVE_GAME_STORAGE_KEY);
    this.storageService.removeItem(LEADERBOARD_STATE_STORAGE_KEY);
  }

  openLeaderboard(): void {
    this.activeView.set('leaderboard-coins');
    this.storageService.setItem<GameSectionState>(GAME_SECTION_STATE_STORAGE_KEY, {
      activeView: 'leaderboard-coins',
      selectedGameId: null,
    });
  }

  returnFromLeaderboard(): void {
    this.returnToMenu();
    this.returnToHome.emit();
  }

  protected readonly games: readonly GameDefinition[] = GAME_DEFINITIONS;

  toggleDropdown(): void {
    this.dropdownOpen.update((open) => !open);
  }

  selectGame(game: GameOption): void {
    this.dropdownOpen.set(false);

    if (this.selectedGame()?.id === 'blackjack' && game.id !== 'blackjack') {
      const canLeave = this.gameWindow?.requestBlackjackExit(() => {
        this.applySelectedGame(game);
      });
      if (canLeave === false) {
        return;
      }
      return;
    }

    this.applySelectedGame(game);
  }

  private applySelectedGame(game: GameOption, silentRestore = false): void {
    if (this.loading()) {
      return;
    }

    this.error.set(false);
    this.errorMessage.set('');

    const activateGame = () => {
      this.selectedGame.set(game);
      this.storageService.setItem<GameSectionState>(GAME_SECTION_STATE_STORAGE_KEY, {
        activeView: 'menu',
        selectedGameId: game.id,
      });
    };

    if (this.users.isSignedIn()) {
      activateGame();
      return;
    }

    this.loading.set(true);
    this.users
      .getMe()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: () => {
          activateGame();
        },
        error: () => {
          this.selectedGame.set(null);
          this.storageService.removeItem(GAME_SECTION_STATE_STORAGE_KEY);
          if (!silentRestore) {
            this.error.set(true);
            this.errorMessage.set('Użytkownik niezalogowany. Zaloguj się, aby rozpocząć grę.');
          }
        },
      });
  }
}
