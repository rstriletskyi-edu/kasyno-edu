import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, finalize } from 'rxjs';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBookOpen,
  lucideCheck,
  lucideChevronDown,
  lucideGamepad2,
  lucideLayoutGrid,
  lucideLock,
  lucidePlus,
  lucideTrophy,
  lucideX,
} from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { clearInAppSessionFlag } from '../../../services/app-storage-keys';
import { CurrentUserService } from '../../../services/current-user.service';
import { LocalStorageService } from '../../../services/local-storage.service';
import { SessionStorageService } from '../../../services/session-storage.service';
import { GameType, GameWindow } from '../../game-section/game-window/game-window';
import { BLACKJACK_ACTIVE_GAME_STORAGE_KEY } from '../../game-section/games/blackjack-components/blackjack/blackjack';
import { FLASHCARD_STATE_STORAGE_KEY } from '../../learning-section/display-cards/display-cards';
import {
  FLASHCARD_BROWSER_PAGE_STORAGE_KEY,
  FlashcardBrowser,
} from '../../learning-section/flashcard-browser/flashcard-browser';
import { Leaderboard_Coins } from '../../learning-section/leaderboard/leaderboard_coins/leaderboard_coins';
import { Leaderboard_Questions } from '../../learning-section/leaderboard/leaderboard_questions/leaderboard_questions';
import { LearningQuizPanel } from '../learning-quiz-panel/learning-quiz-panel';
import { WorkspaceLayoutService } from '../workspace-layout.service';
import {
  AddPanelSide,
  PANEL_CATEGORIES,
  PanelContentType,
  PanelLeafNode,
  getPanelOptionMeta,
} from '../workspace-panel.model';

const GAME_CONTENT_MAP: Partial<Record<PanelContentType, GameType>> = {
  'game-blackjack': 'blackjack',
  'game-roulette': 'roulette',
  'game-slots': 'slots',
};

@Component({
  selector: 'app-workspace-panel',
  imports: [
    HlmButtonImports,
    HlmDropdownMenuImports,
    NgIcon,
    GameWindow,
    LearningQuizPanel,
    FlashcardBrowser,
    Leaderboard_Coins,
    Leaderboard_Questions,
  ],
  providers: [
    provideIcons({
      lucidePlus,
      lucideX,
      lucideChevronDown,
      lucideGamepad2,
      lucideBookOpen,
      lucideTrophy,
      lucideCheck,
      lucideLock,
      lucideLayoutGrid,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './workspace-panel.html',
  styleUrl: './workspace-panel.css',
})
export class WorkspacePanel {
  readonly panel = input.required<PanelLeafNode>();

  protected readonly workspace = inject(WorkspaceLayoutService);
  private readonly users = inject(CurrentUserService);
  private readonly localStorageService = inject(LocalStorageService);
  private readonly sessionStorageService = inject(SessionStorageService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly gameWindow = viewChild(GameWindow);
  private authSubscription: Subscription | null = null;

  protected readonly categories = PANEL_CATEGORIES;
  protected readonly gameLoading = signal(false);
  protected readonly gameAuthorized = signal(false);
  protected readonly gameError = signal('');

  protected readonly panelMeta = computed(() => getPanelOptionMeta(this.panel().content));
  protected readonly activeGameType = computed<GameType | null>(
    () => GAME_CONTENT_MAP[this.panel().content] ?? null,
  );
  protected readonly canClose = computed(() => this.workspace.canClosePanel(this.panel().id));

  constructor() {
    this.destroyRef.onDestroy(() => this.authSubscription?.unsubscribe());

    effect(() => {
      const gameType = this.activeGameType();
      this.authSubscription?.unsubscribe();
      this.authSubscription = null;

      if (!gameType) {
        this.gameLoading.set(false);
        this.gameAuthorized.set(false);
        this.gameError.set('');
        return;
      }

      this.verifyGameAccess();
    });
  }

  selectContent(content: PanelContentType): void {
    this.workspace.setPanelContent(this.panel().id, content);
  }

  addPanel(side: AddPanelSide): void {
    this.workspace.addPanelAtSide(this.panel().id, side, 'empty');
  }

  verifyGameAccess(): void {
    this.authSubscription?.unsubscribe();
    this.gameError.set('');

    if (this.users.isSignedIn()) {
      this.gameLoading.set(false);
      this.gameAuthorized.set(true);
      return;
    }

    this.gameAuthorized.set(false);
    this.gameLoading.set(true);

    this.authSubscription = this.users
      .getMe()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.gameLoading.set(false)),
      )
      .subscribe({
        next: () => {
          this.gameAuthorized.set(true);
        },
        error: () => {
          this.gameAuthorized.set(false);
          this.gameError.set('Użytkownik niezalogowany. Zaloguj się, aby rozpocząć grę.');
        },
      });
  }

  requestClose(): void {
    const currentContent = this.panel().content;
    if (currentContent === 'game-blackjack') {
      const windowRef = this.gameWindow();
      if (windowRef) {
        windowRef.requestBlackjackExit(() => this.finalizeClose());
        return;
      }
    }

    this.finalizeClose();
  }

  private finalizeClose(): void {
    const current = this.panel();
    switch (current.content) {
      case 'game-blackjack':
        this.localStorageService.removeItem(BLACKJACK_ACTIVE_GAME_STORAGE_KEY);
        break;
      case 'learning-quiz':
        clearInAppSessionFlag();
        this.sessionStorageService.removeItem(FLASHCARD_STATE_STORAGE_KEY);
        break;
      case 'learning-browser':
        this.localStorageService.removeItem(FLASHCARD_BROWSER_PAGE_STORAGE_KEY);
        break;
      default:
        break;
    }

    this.workspace.closePanel(current.id);
  }
}
