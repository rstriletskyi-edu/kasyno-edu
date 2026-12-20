import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, finalize } from 'rxjs';
import { CurrentUserService } from '../../../../../services/current-user.service';
import { LocalStorageService } from '../../../../../services/local-storage.service';
import { SoundEffectsService } from '../../../../../services/sound-effects.service';
import {
  BlackjackCard,
  BlackjackClient,
  BlackjackGameResponse,
} from '../../../../../services/games-clients/blackjack-client';

export const BLACKJACK_ACTIVE_GAME_STORAGE_KEY = 'blackjack_active_game_id';

@Component({
  imports: [],
  selector: 'blackjack',
  styleUrl: './blackjack.css',
  templateUrl: './blackjack.html',
})
export class Blackjack implements OnInit {
  private readonly client = inject(BlackjackClient);
  private readonly users = inject(CurrentUserService);
  private readonly storageService = inject(LocalStorageService);
  private readonly soundEffects = inject(SoundEffectsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly game = signal<BlackjackGameResponse | null>(null);
  readonly balance = signal(0);
  readonly loading = signal(false);
  readonly errorMessage = signal('');
  readonly stake = signal<number>(10);
  readonly exitPromptOpen = signal(false);
  private exitAfterConfirmation: (() => void) | null = null;
  private onStayCallback: (() => void) | null = null;

  ngOnInit(): void {
    this.users
      .getMe()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (user) => this.balance.set(user.profile.credits),
        error: () => this.errorMessage.set('Nie udało się pobrać salda konta.'),
      });

    const savedGameId = this.storageService.getItem<string>(BLACKJACK_ACTIVE_GAME_STORAGE_KEY);
    if (savedGameId) {
      this.loading.set(true);
      this.client
        .getGame(savedGameId)
        .pipe(
          takeUntilDestroyed(this.destroyRef),
          finalize(() => this.loading.set(false)),
        )
        .subscribe({
          next: (game) => {
            if (game.status === 'in_progress') {
              this.game.set(game);
              this.stake.set(game.bet_amount);
            } else {
              this.storageService.removeItem(BLACKJACK_ACTIVE_GAME_STORAGE_KEY);
            }
          },
          error: () => {
            this.storageService.removeItem(BLACKJACK_ACTIVE_GAME_STORAGE_KEY);
          },
        });
    }
  }

  changeStake(value: string): void {
    const stake = Number(value);
    this.stake.set(Number.isFinite(stake) ? stake : 0);
  }

  requestStart(): void {
    if (this.stake() > 0 && !this.loading()) {
      this.soundEffects.activate();
      this.sendAction(this.client.start({ bet_amount: Math.floor(this.stake()) }));
    }
  }

  requestHit(): void {
    const game = this.game();
    if (game?.available_actions.includes('hit') && !this.loading()) {
      this.soundEffects.activate();
      this.sendAction(this.client.hit(game.game_id));
    }
  }

  requestStand(): void {
    const game = this.game();
    if (game?.available_actions.includes('stand') && !this.loading()) {
      this.soundEffects.activate();
      this.sendAction(this.client.stand(game.game_id));
    }
  }

  requestDouble(): void {
    const game = this.game();
    if (game?.available_actions.includes('double') && !this.loading()) {
      this.soundEffects.activate();
      this.sendAction(this.client.double(game.game_id));
    }
  }

  requestExit(onExited?: () => void, onStayed?: () => void): boolean {
    const game = this.game();
    if (!game || game.status !== 'in_progress') {
      onExited?.();
      return true;
    }
    if (this.loading() || this.exitPromptOpen()) {
      onStayed?.();
      return false;
    }

    this.exitAfterConfirmation = onExited ?? null;
    this.onStayCallback = onStayed ?? null;
    this.exitPromptOpen.set(true);
    return false;
  }

  stayInGame(): void {
    this.exitPromptOpen.set(false);
    this.exitAfterConfirmation = null;
    this.onStayCallback?.();
    this.onStayCallback = null;
  }

  confirmExit(): void {
    const game = this.game();
    if (!game || game.status !== 'in_progress' || this.loading()) {
      this.exitPromptOpen.set(false);
      return;
    }

    const onExited = this.exitAfterConfirmation;
    this.exitPromptOpen.set(false);
    this.exitAfterConfirmation = null;
    const onStayed = this.onStayCallback;
    this.onStayCallback = null;
    this.sendAction(this.client.exit(game.game_id), onExited ?? undefined, onStayed ?? undefined);
  }

  private sendAction(
    request: Observable<BlackjackGameResponse>,
    onCompleted?: () => void,
    onErrorCompleted?: () => void,
  ): void {
    this.loading.set(true);
    this.errorMessage.set('');
    request
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: (game) => {
          const previousGame = this.game();
          const dealtCards =
            Math.max(0, game.player_cards.length - (previousGame?.player_cards.length ?? 0)) +
            Math.max(0, game.dealer_cards.length - (previousGame?.dealer_cards.length ?? 0)) +
            Math.max(0, game.dealer_hidden_cards - (previousGame?.dealer_hidden_cards ?? 0));
          for (let index = 0; index < dealtCards; index++) {
            this.soundEffects.dealCard(index * 0.12);
          }

          this.game.set(game);
          this.balance.set(game.new_balance);
          this.users.updateCredits(game.new_balance);
          if (game.status === 'in_progress') {
            this.storageService.setItem<string>(BLACKJACK_ACTIVE_GAME_STORAGE_KEY, game.game_id);
          } else {
            this.storageService.removeItem(BLACKJACK_ACTIVE_GAME_STORAGE_KEY);
            if (previousGame?.status !== 'finished') {
              if (game.net_profit > 0) {
                this.soundEffects.win();
              } else if (game.net_profit < 0) {
                this.soundEffects.lose();
              }
            }
          }
          onCompleted?.();
        },
        error: (error: HttpErrorResponse) => {
          this.errorMessage.set(this.errorFor(error));
          onErrorCompleted?.();
        },
      });
  }

  private errorFor(error: HttpErrorResponse): string {
    if (error.status === 0) return 'Nie można połączyć się z serwerem gry.';
    if (error.status === 401) return 'Zaloguj się ponownie, aby zagrać.';
    if (error.status === 403) return 'Potwierdź adres e-mail, aby zagrać.';
    if (error.status === 400) return 'Masz za mało żetonów na tę stawkę.';
    if (error.status === 404) return 'Ta runda już wygasła. Rozpocznij nową.';
    if (error.status === 409) return 'Ta akcja nie jest teraz dostępna.';
    if (error.status === 422) return 'Stawka jest poza dozwolonym zakresem.';
    return 'Nie udało się wykonać akcji. Spróbuj ponownie.';
  }

  get status(): 'in_progress' | 'finished' | null {
    return this.game()?.status ?? null;
  }

  get outcome(): string | null {
    return this.game()?.outcome ?? null;
  }

  get betAmount(): number {
    return this.game()?.bet_amount ?? 0;
  }

  get payout(): number {
    return this.game()?.payout ?? 0;
  }

  get playerCards(): BlackjackCard[] {
    return this.game()?.player_cards ?? [];
  }

  get playerValue(): number {
    return this.game()?.player_value ?? 0;
  }

  get playerIsSoft(): boolean {
    return this.game()?.player_is_soft ?? false;
  }

  get dealerCards(): BlackjackCard[] {
    return this.game()?.dealer_cards ?? [];
  }

  get dealerValue(): number {
    return this.game()?.dealer_value ?? 0;
  }

  get dealerHiddenCards(): number {
    return this.game()?.dealer_hidden_cards ?? 0;
  }

  get availableActions(): string[] {
    return this.game()?.available_actions ?? [];
  }

  cardSymbol(card: BlackjackCard): string {
    return `${card.rank}${this.cardSuitSymbol(card)}`;
  }

  cardSuitSymbol(card: BlackjackCard): string {
    const suits: Record<string, string> = {
      spades: '♠',
      hearts: '♥',
      diamonds: '♦',
      clubs: '♣',
    };
    return suits[card.suit] ?? card.suit;
  }

  cardIsRed(card: BlackjackCard): boolean {
    return card.suit === 'hearts' || card.suit === 'diamonds';
  }

  hiddenCards(): number[] {
    const count = Math.max(0, Math.floor(this.dealerHiddenCards));
    return Array.from({ length: count });
  }

  outcomeLabel(): string {
    const labels: Record<string, string> = {
      player_blackjack: 'Blackjack gracza',
      dealer_blackjack: 'Blackjack krupiera',
      player_win: 'Wygrana gracza',
      dealer_win: 'Wygrana krupiera',
      player_bust: 'Przekroczenie',
      dealer_bust: 'Krupier przekroczył 21',
      push: 'Remis',
      forfeited: 'Runda poddana',
    };
    return this.outcome ? (labels[this.outcome] ?? this.outcome) : '';
  }
}
