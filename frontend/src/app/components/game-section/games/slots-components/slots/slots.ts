import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { finalize } from 'rxjs';
import { CurrentUserService } from '../../../../../services/current-user.service';
import { SoundEffectsService } from '../../../../../services/sound-effects.service';
import {
  SlotsConfig,
  SlotsPaytableEntry,
  SlotsSpinResponse,
  SlotsSymbol,
  SlotsClient,
} from '../../../../../services/games-clients/slots-client';

@Component({
  selector: 'slots',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './slots.html',
  styleUrl: './slots.css',
})
export class Slots implements OnInit {
  private readonly SlotsClient = inject(SlotsClient);
  private readonly users = inject(CurrentUserService);
  private readonly soundEffects = inject(SoundEffectsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly symbolIcons: Record<string, string> = {
    cherry: 'cherry.svg',
    lemon: 'lemon.svg',
    orange: 'orange.svg',
    bell: 'bell.svg',
    star: 'star.svg',
    seven: 'seven.svg',
  };

  symbolIcon(id: string): string {
    return this.symbolIcons[id] ?? 'icons/cherry.svg';
  }

  config = signal<SlotsConfig | null>(null);
  betAmount = signal(1);

  reels = signal<string[]>([]);
  reelStrips = signal<string[][]>([]);
  reelRolling = signal<boolean[]>([]);
  balance = signal<number | null>(null);

  spinning = signal(false);
  loadingConfig = signal(true);
  configError = signal('');
  errorMessage = signal('');

  result = signal<SlotsSpinResponse | null>(null);

  private readonly animationTimeouts = new Set<ReturnType<typeof setTimeout>>();

  constructor() {
    this.destroyRef.onDestroy(() => this.clearAnimationTimers());
  }

  ngOnInit(): void {
    this.loadConfig();
    this.loadBalance();
  }

  loadConfig(): void {
    this.loadingConfig.set(true);
    this.configError.set('');

    this.SlotsClient.getConfig()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loadingConfig.set(false)),
      )
      .subscribe({
        next: (config) => {
          this.config.set(config);
          this.betAmount.set(config.min_bet_amount);
          this.reels.set(Array.from({ length: config.reels }, () => config.symbols[0]?.id ?? ''));
          this.reelStrips.set(this.reels().map((id) => [id]));
          this.reelRolling.set(Array.from({ length: config.reels }, () => false));
        },
        error: (error: unknown) => {
          this.configError.set(
            this.getErrorMessage(error, 'Nie udało się pobrać konfiguracji gry.'),
          );
        },
      });
  }

  private loadBalance(): void {
    this.users
      .getMe()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (user) => this.balance.set(user.profile.credits),
        error: (error: unknown) => {
          this.errorMessage.set(this.getErrorMessage(error, 'Nie udało się pobrać salda konta.'));
        },
      });
  }

  get betIsValid(): boolean {
    const config = this.config();

    return (
      !!config &&
      Number.isInteger(this.betAmount()) &&
      this.betAmount() >= config.min_bet_amount &&
      this.betAmount() <= config.max_bet_amount
    );
  }

  get hasInsufficientBalance(): boolean {
    const currentBalance = this.balance();
    return currentBalance !== null && this.betIsValid && this.betAmount() > currentBalance;
  }

  get canSpin(): boolean {
    return (
      this.betIsValid && !this.spinning() && this.balance() !== null && !this.hasInsufficientBalance
    );
  }

  symbolFor(id: string): SlotsSymbol | undefined {
    return this.config()?.symbols.find((symbol) => symbol.id === id);
  }

  paytableSymbolLabel(entry: SlotsPaytableEntry): string {
    return this.symbolFor(entry.symbol)?.label ?? entry.symbol;
  }

  spin(): void {
    if (!this.canSpin) {
      return;
    }

    this.spinning.set(true);
    this.soundEffects.activate();
    this.soundEffects.slotsSpin();
    this.result.set(null);
    this.errorMessage.set('');

    const previousReels = [...this.reels()];
    this.startReelAnimation();

    this.SlotsClient.spin(this.betAmount())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          try {
            this.stopOnServerResult(response);
          } catch {
            this.clearAnimationTimers();
            this.reels.set(previousReels);
            this.reelRolling.set(this.reels().map(() => false));
            this.reelStrips.set(this.reels().map((id) => [id]));
            this.spinning.set(false);
            this.errorMessage.set('Błąd przetwarzania wyniku obrotu.');
          }
        },
        error: (error: unknown) => {
          this.clearAnimationTimers();
          this.reels.set(previousReels);
          this.reelRolling.set(this.reels().map(() => false));
          this.reelStrips.set(this.reels().map((id) => [id]));
          this.spinning.set(false);

          this.errorMessage.set(this.getErrorMessage(error, 'Nie udało się wykonać obrotu.'));
        },
      });
  }

  private startReelAnimation(): void {
    const config = this.config();

    if (!config || config.symbols.length === 0) {
      return;
    }

    this.clearAnimationTimers();

    this.reelRolling.set(this.reels().map(() => true));

    this.reelStrips.set(
      this.reels().map(() => {
        const sequence = Array.from({ length: 12 }, () => this.randomSymbolId());

        return [...sequence, ...sequence];
      }),
    );
  }

  private stopOnServerResult(response: SlotsSpinResponse): void {
    this.clearAnimationTimers();

    if (response.reels.length !== this.reels().length) {
      this.reelRolling.set(this.reels().map(() => false));
      this.reelStrips.set(this.reels().map((id) => [id]));
      this.spinning.set(false);
      this.errorMessage.set('Otrzymano nieprawidłowy wynik z serwera.');
      return;
    }

    const reelCount = response.reels.length;

    response.reels.forEach((symbolId, index) => {
      this.addTimeout(() => {
        this.reelRolling.set(
          this.reelRolling().map((rolling, i) => (i === index ? false : rolling)),
        );

        this.reelStrips.set(
          this.reelStrips().map((strip, i) => (i === index ? [symbolId] : strip)),
        );

        this.reels.set(this.reels().map((reel, i) => (i === index ? symbolId : reel)));
        this.soundEffects.reelStop();

        if (index === reelCount - 1) {
          this.result.set(response);
          if (response.won) {
            this.soundEffects.win();
          } else {
            this.soundEffects.lose();
          }
          this.balance.set(response.new_balance);
          this.users.updateCredits(response.new_balance);
          this.spinning.set(false);
        }
      }, index * 450);
    });
  }

  private randomSymbolId(): string {
    const symbols = this.config()?.symbols ?? [];

    if (symbols.length === 0) {
      return '';
    }

    return symbols[Math.floor(Math.random() * symbols.length)].id;
  }

  private addTimeout(callback: () => void, delayMs: number): void {
    const timeout = setTimeout(() => {
      this.animationTimeouts.delete(timeout);
      callback();
    }, delayMs);

    this.animationTimeouts.add(timeout);
  }

  private clearAnimationTimers(): void {
    for (const timeout of this.animationTimeouts) {
      clearTimeout(timeout);
    }

    this.animationTimeouts.clear();
  }

  private getErrorMessage(error: unknown, fallback: string): string {
    if (!(error instanceof HttpErrorResponse)) {
      return fallback;
    }

    switch (error.status) {
      case 0:
        return 'Nie można połączyć się z serwerem gry.';
      case 400:
        return 'Masz za mało żetonów na ten zakład.';
      case 401:
        return 'Zaloguj się ponownie, aby zagrać.';
      case 403:
        return 'Potwierdź adres e-mail, aby zagrać.';
      case 404:
        return 'Nie znaleziono zasobu gry. Odśwież stronę i spróbuj ponownie.';
      case 422:
        return 'Nieprawidłowa kwota zakładu lub przekroczony limit stołu.';
      case 429:
        return 'Zbyt wiele prób. Spróbuj ponownie za chwilę.';
      case 500:
      case 502:
      case 504:
        return 'Wystąpił błąd serwera gry. Spróbuj ponownie później.';
      case 503:
        return 'Gra jest chwilowo niedostępna. Spróbuj ponownie później.';
      default:
        return fallback;
    }
  }
}
