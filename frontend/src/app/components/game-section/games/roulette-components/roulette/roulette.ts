import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';

export type RuletaBetType =
  | 'straight'
  | 'split'
  | 'street'
  | 'corner'
  | 'six_line'
  | 'dozen'
  | 'column'
  | 'red'
  | 'black'
  | 'even'
  | 'odd'
  | 'low'
  | 'high';
export type RuletaPocketColor = 'green' | 'red' | 'black';
export type RuletaBetMode = 'inside' | 'outside';

export interface RuletaBetRequest {
  bet_type: RuletaBetType;
  amount: number;
  numbers?: number[];
  selection?: 1 | 2 | 3;
}

export interface RuletaBetResult {
  bet_type: RuletaBetType;
  numbers: number[] | null;
  selection: number | null;
  amount: number;
  won: boolean;
  payout: number;
}

export interface RuletaSpinResponse {
  winning_number: number;
  color: RuletaPocketColor;
  total_bet: number;
  total_payout: number;
  net_profit: number;
  new_balance: number;
  bets: RuletaBetResult[];
}

interface WheelPocket {
  number: number;
  color: RuletaPocketColor;
  path: string;
  labelX: number;
  labelY: number;
  labelRotation: number;
}

const WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14,
  31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

const INSIDE_BETS: { type: RuletaBetType; label: string; requiredNumbers: number }[] = [
  { type: 'straight', label: 'Straight · 35:1', requiredNumbers: 1 },
  { type: 'split', label: 'Split · 17:1', requiredNumbers: 2 },
  { type: 'street', label: 'Street · 11:1', requiredNumbers: 3 },
  { type: 'corner', label: 'Corner · 8:1', requiredNumbers: 4 },
  { type: 'six_line', label: 'Six-line · 5:1', requiredNumbers: 6 },
];

const OUTSIDE_BETS: { type: RuletaBetType; label: string }[] = [
  { type: 'red', label: 'Red · 1:1' },
  { type: 'black', label: 'Black · 1:1' },
  { type: 'even', label: 'Even · 1:1' },
  { type: 'odd', label: 'Odd · 1:1' },
  { type: 'low', label: '1–18 · 1:1' },
  { type: 'high', label: '19–36 · 1:1' },
  { type: 'dozen', label: 'Dozen · 2:1' },
  { type: 'column', label: 'Column · 2:1' },
];

function polarPoint(radius: number, degrees: number): { x: number; y: number } {
  const radians = (degrees * Math.PI) / 180;
  return {
    x: 160 + radius * Math.cos(radians),
    y: 160 + radius * Math.sin(radians),
  };
}

function createWheelPockets(): WheelPocket[] {
  const step = 360 / WHEEL_ORDER.length;

  return WHEEL_ORDER.map((number, index) => {
    const startAngle = -90 + index * step;
    const endAngle = startAngle + step;
    const middleAngle = startAngle + step / 2;
    const outerStart = polarPoint(148, startAngle);
    const outerEnd = polarPoint(148, endAngle);
    const innerEnd = polarPoint(68, endAngle);
    const innerStart = polarPoint(68, startAngle);
    const label = polarPoint(111, middleAngle);

    return {
      number,
      color: number === 0 ? 'green' : RED_NUMBERS.has(number) ? 'red' : 'black',
      path: [
        `M ${outerStart.x} ${outerStart.y}`,
        `A 148 148 0 0 1 ${outerEnd.x} ${outerEnd.y}`,
        `L ${innerEnd.x} ${innerEnd.y}`,
        `A 68 68 0 0 0 ${innerStart.x} ${innerStart.y}`,
        'Z',
      ].join(' '),
      labelX: label.x,
      labelY: label.y,
      labelRotation: middleAngle + 90,
    };
  });
}

@Component({
  imports: [FormsModule],
  selector: 'roulette',
  styleUrl: './roulette.css',
  templateUrl: './roulette.html',
})
export class Roulette {
  readonly roundResult = input<RuletaSpinResponse | null>(null);
  readonly spinRequested = output<RuletaBetRequest>();

  protected readonly insideBets = INSIDE_BETS;
  protected readonly outsideBets = OUTSIDE_BETS;
  protected readonly quickStakes = [1, 5, 10, 25, 100];
  protected readonly numbers = Array.from({ length: 37 }, (_, number) => number);
  protected readonly wheelPockets = createWheelPockets();
  protected readonly betMode = signal<RuletaBetMode>('inside');
  protected readonly betType = signal<RuletaBetType>('straight');
  protected readonly selectedNumbers = signal<number[]>([7]);
  protected readonly selection = signal<1 | 2 | 3>(1);
  protected readonly stake = signal<number | null>(10);
  protected readonly wheelRotation = signal(0);
  protected readonly waitingForResult = signal(false);
  protected readonly awaitingIntegration = signal(false);
  protected readonly showRound = signal(false);

  protected readonly selectedBet = computed(
    () => INSIDE_BETS.find((bet) => bet.type === this.betType()) ?? null,
  );
  protected readonly stakeIsValid = computed(() => {
    const amount = this.stake();
    return amount !== null && Number.isInteger(amount) && amount >= 1 && amount <= 1000;
  });
  protected readonly insideSelectionIsValid = computed(() => {
    const bet = this.selectedBet();
    const selected = this.selectedNumbers();
    return Boolean(
      bet &&
      selected.length === bet.requiredNumbers &&
      this.isValidInsideSelection(this.betType(), selected),
    );
  });
  protected readonly canSpin = computed(
    () =>
      !this.waitingForResult() &&
      this.stakeIsValid() &&
      (this.betMode() === 'outside' || this.insideSelectionIsValid()),
  );

  constructor() {
    effect(() => {
      const result = this.roundResult();
      if (result) {
        untracked(() => this.presentResult(result));
      }
    });
  }

  protected setBetMode(mode: RuletaBetMode): void {
    this.betMode.set(mode);
    this.betType.set(mode === 'inside' ? 'straight' : 'red');
    this.selectedNumbers.set([]);
    this.selection.set(1);
  }

  protected setBetType(type: RuletaBetType): void {
    this.betType.set(type);
    this.selectedNumbers.set([]);
    this.selection.set(1);
  }

  protected toggleNumber(number: number): void {
    const current = this.selectedNumbers();
    if (current.includes(number)) {
      this.selectedNumbers.set(current.filter((selected) => selected !== number));
      return;
    }

    const required = this.selectedBet()?.requiredNumbers ?? 0;
    if (current.length < required) {
      this.selectedNumbers.set([...current, number].sort((a, b) => a - b));
    }
  }

  protected setSelection(value: number): void {
    if (value === 1 || value === 2 || value === 3) {
      this.selection.set(value);
    }
  }

  protected setStake(amount: number): void {
    this.stake.set(amount);
  }

  protected onStakeChange(amount: number | null): void {
    this.stake.set(amount);
  }

  protected isNumberSelected(number: number): boolean {
    return this.selectedNumbers().includes(number);
  }

  protected pocketColor(number: number): RuletaPocketColor {
    return number === 0 ? 'green' : RED_NUMBERS.has(number) ? 'red' : 'black';
  }

  protected spin(): void {
    const amount = this.stake();
    if (!this.canSpin() || amount === null) {
      return;
    }

    const bet: RuletaBetRequest = {
      bet_type: this.betType(),
      amount,
    };

    if (this.betMode() === 'inside') {
      bet.numbers = this.selectedNumbers();
    } else if (this.betType() === 'dozen' || this.betType() === 'column') {
      bet.selection = this.selection();
    }

    this.waitingForResult.set(true);
    this.awaitingIntegration.set(false);
    this.showRound.set(false);
    this.wheelRotation.update((rotation) => rotation + 4 * 360 + 108);
    this.spinRequested.emit(bet);
  }

  protected onWheelTransitionEnd(event: TransitionEvent): void {
    if (event.target !== event.currentTarget || event.propertyName !== 'transform') {
      return;
    }

    this.waitingForResult.set(false);
    if (!this.showRound()) {
      this.awaitingIntegration.set(true);
    }
  }

  private presentResult(result: RuletaSpinResponse): void {
    const pocketIndex = WHEEL_ORDER.indexOf(result.winning_number);
    if (pocketIndex < 0) {
      throw new Error(`Invalid Ruleta winning pocket: ${result.winning_number}`);
    }

    const pocketCenterAngle = -90 + (pocketIndex + 0.5) * (360 / WHEEL_ORDER.length);
    const currentRotation = this.wheelRotation();
    const alignment = (((-currentRotation - pocketCenterAngle) % 360) + 360) % 360;

    this.wheelRotation.set(currentRotation + 3 * 360 + alignment);
    this.waitingForResult.set(false);
    this.awaitingIntegration.set(false);
    this.showRound.set(true);
  }

  private isValidInsideSelection(type: RuletaBetType, values: number[]): boolean {
    const selected = [...values].sort((a, b) => a - b);
    if (
      new Set(selected).size !== selected.length ||
      selected.some((number) => number < 0 || number > 36)
    ) {
      return false;
    }

    if (type === 'straight') return selected.length === 1;
    if (type === 'split') {
      if (selected.length !== 2) return false;
      const [first, second] = selected;
      if (first === 0) return second >= 1 && second <= 3;
      return (
        second - first === 3 ||
        (second - first === 1 && Math.floor((first - 1) / 3) === Math.floor((second - 1) / 3))
      );
    }
    if (type === 'street') {
      if (selected.length !== 3) return false;
      if (selected[0] === 0) {
        return selected.join(',') === '0,1,2' || selected.join(',') === '0,2,3';
      }
      return (
        selected[2] - selected[0] === 2 &&
        Math.floor((selected[0] - 1) / 3) === Math.floor((selected[2] - 1) / 3)
      );
    }
    if (type === 'corner') {
      if (selected.length !== 4) return false;
      if (selected.join(',') === '0,1,2,3') return true;
      if (selected[0] === 0) return false;
      const rows = selected.map((number) => Math.floor((number - 1) / 3));
      const columns = selected.map((number) => (number - 1) % 3);
      return (
        Math.max(...rows) - Math.min(...rows) === 1 &&
        Math.max(...columns) - Math.min(...columns) === 1 &&
        new Set(rows).size === 2 &&
        new Set(columns).size === 2
      );
    }
    if (type === 'six_line') {
      if (selected.length !== 6 || selected[0] === 0) return false;
      const rows = selected.map((number) => Math.floor((number - 1) / 3));
      return (
        Math.max(...rows) - Math.min(...rows) === 1 &&
        new Set(rows).size === 2 &&
        selected.length === 6
      );
    }

    return false;
  }
}
