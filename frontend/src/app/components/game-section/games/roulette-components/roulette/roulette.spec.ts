import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { CurrentUserService } from '../../../../../services/current-user.service';
import {
  RouletteClient,
  RuletaSpinResponse,
} from '../../../../../services/games-clients/roulette-client';
import { SoundEffectsService } from '../../../../../services/sound-effects.service';
import { Roulette } from './roulette';

const ROUND_RESULT: RuletaSpinResponse = {
  winning_number: 0,
  color: 'green',
  total_bet: 10,
  total_payout: 0,
  net_profit: -10,
  new_balance: 490,
  bets: [
    {
      bet_type: 'straight',
      numbers: [7],
      selection: null,
      amount: 10,
      won: false,
      payout: 0,
    },
  ],
};

describe('Roulette', () => {
  let fixture: ComponentFixture<Roulette>;
  let spinResponse: Subject<RuletaSpinResponse>;
  let client: { spin: ReturnType<typeof vi.fn> };
  let users: { getMe: ReturnType<typeof vi.fn>; updateCredits: ReturnType<typeof vi.fn> };
  let soundEffects: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    spinResponse = new Subject<RuletaSpinResponse>();
    client = { spin: vi.fn().mockReturnValue(spinResponse.asObservable()) };
    users = {
      getMe: vi.fn().mockReturnValue(of({ profile: { credits: 500 } })),
      updateCredits: vi.fn(),
    };
    soundEffects = {
      activate: vi.fn(),
      rouletteSpin: vi.fn(),
      win: vi.fn(),
      lose: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [Roulette],
      providers: [
        { provide: RouletteClient, useValue: client },
        { provide: CurrentUserService, useValue: users },
        { provide: SoundEffectsService, useValue: soundEffects },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Roulette);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('loads the account balance', () => {
    expect(users.getMe).toHaveBeenCalled();
    expect((fixture.componentInstance as unknown as { balance: () => number }).balance()).toBe(500);
  });

  it('submits the default outside red bet to the backend', () => {
    fixture.nativeElement.querySelector('.spin-button').click();

    expect(client.spin).toHaveBeenCalledWith({
      bets: [{ bet_type: 'red', amount: 10 }],
    });
  });

  it('submits the selected number bet from inside dropdown to the backend', () => {
    fixture.nativeElement.querySelectorAll('.bet-mode button')[1].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.number-dropdown-toggle').click();
    fixture.detectChanges();
    fixture.nativeElement.querySelectorAll('.number-option')[7].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.spin-button').click();

    expect(client.spin).toHaveBeenCalledWith({
      bets: [{ bet_type: 'straight', numbers: [7], amount: 10 }],
    });
  });

  it('renders multiple dropdowns for split bet and colors valid neighbor options', () => {
    fixture.nativeElement.querySelectorAll('.bet-mode button')[1].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelectorAll('.bet-type-list button')[1].click();
    fixture.detectChanges();

    const toggles = fixture.nativeElement.querySelectorAll(
      '.number-dropdown-toggle',
    ) as NodeListOf<HTMLButtonElement>;
    expect(toggles.length).toBe(2);

    toggles[0].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelectorAll('.number-option')[7].click();
    fixture.detectChanges();

    toggles[1].click();
    fixture.detectChanges();
    const secondOptions = Array.from(
      fixture.nativeElement.querySelectorAll('.number-option'),
    ) as HTMLButtonElement[];
    expect(secondOptions.map((option) => option.textContent?.trim())).toEqual(['4', '8', '10']);
    expect(secondOptions[0].classList.contains('black')).toBe(true);
    expect(secondOptions[1].classList.contains('black')).toBe(true);

    secondOptions[1].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.spin-button').click();

    expect(client.spin).toHaveBeenCalledWith({
      bets: [{ bet_type: 'split', numbers: [7, 8], amount: 10 }],
    });
  });

  it('submits the selected outside bet', () => {
    fixture.nativeElement.querySelectorAll('.bet-mode button')[0].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.black-bet').click();
    fixture.nativeElement.querySelector('.spin-button').click();

    expect(client.spin).toHaveBeenCalledWith({ bets: [{ bet_type: 'black', amount: 10 }] });
  });

  it('submits a dozen with its selection and stake', () => {
    fixture.nativeElement.querySelectorAll('.bet-mode button')[0].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelectorAll('.outside-bets button')[6].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelectorAll('.selection-options button')[1].click();
    fixture.nativeElement.querySelectorAll('.quick-stakes button')[3].click();
    fixture.nativeElement.querySelector('.spin-button').click();

    expect(client.spin).toHaveBeenCalledWith({
      bets: [{ bet_type: 'dozen', amount: 25, selection: 2 }],
    });
  });

  it('displays the backend result and updates the shared account balance only after wheel animation ends', async () => {
    fixture.nativeElement.querySelector('.spin-button').click();
    expect(soundEffects['activate']).toHaveBeenCalledOnce();
    spinResponse.next(ROUND_RESULT);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('Przegrana');
    expect(fixture.nativeElement.textContent).toContain('Obrót w toku');
    expect(users.updateCredits).not.toHaveBeenCalled();
    expect(soundEffects['rouletteSpin']).toHaveBeenCalledOnce();

    fixture.nativeElement
      .querySelector('.wheel-face')
      .dispatchEvent(createTransformTransitionEnd());
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('0');
    expect(text).toContain('Zielone');
    expect(text).toContain('Przegrana');
    expect(text).toContain('-10 żetonów');
    expect(users.updateCredits).toHaveBeenCalledWith(490);
    expect(soundEffects['lose']).toHaveBeenCalledOnce();
  });

  it('aligns the backend winning number under the fixed pointer', async () => {
    const winningNumber = 25;
    const pocketOrder = [
      0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20,
      14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
    ];
    const pocketIndex = pocketOrder.indexOf(winningNumber);
    const pocketCenterAngle = -90 + (pocketIndex + 0.5) * (360 / pocketOrder.length);
    const expectedRotation = (((-90 - pocketCenterAngle) % 360) + 360) % 360;

    fixture.nativeElement.querySelector('.spin-button').click();
    spinResponse.next({ ...ROUND_RESULT, winning_number: winningNumber, color: 'red' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const wheel = fixture.nativeElement.querySelector('.wheel-face') as SVGElement;
    const actualRotation = Number(wheel.style.transform.match(/rotate\(([-\d.]+)deg\)/)?.[1]) % 360;
    const normalizedRotation = (actualRotation + 360) % 360;

    expect(normalizedRotation).toBeCloseTo(expectedRotation, 5);
  });

  it('shows backend errors without spinning the wheel and allows immediate retry', () => {
    client.spin.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400 })));
    fixture.detectChanges();

    const wheel = fixture.nativeElement.querySelector('.wheel-face') as SVGElement;
    fixture.nativeElement.querySelector('.spin-button').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Masz za mało żetonów');
    expect(wheel.style.transform).toBe('rotate(0deg)');
    expect(fixture.nativeElement.querySelector('.spin-button').disabled).toBe(false);
  });

  it('waits for server before starting a single spin animation and unlocks after transitionend', async () => {
    const wheel = fixture.nativeElement.querySelector('.wheel-face') as SVGElement;
    fixture.nativeElement.querySelector('.spin-button').click();
    fixture.detectChanges();

    expect(wheel.style.transform).toBe('rotate(0deg)');
    expect(fixture.nativeElement.textContent).toContain('Oczekiwanie na wynik');
    expect(fixture.nativeElement.querySelector('.spin-button').disabled).toBe(true);

    spinResponse.next(ROUND_RESULT);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(wheel.style.transform).not.toBe('rotate(0deg)');
    expect(fixture.nativeElement.querySelector('.spin-button').disabled).toBe(true);

    wheel.dispatchEvent(createTransformTransitionEnd());
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.spin-button').disabled).toBe(false);
  });

  it('blocks spinning and wheel animation when balance is lower than stake', async () => {
    users.getMe.mockReturnValue(of({ profile: { credits: 5 } }));
    const lowBalanceFixture = TestBed.createComponent(Roulette);
    lowBalanceFixture.detectChanges();
    await lowBalanceFixture.whenStable();
    lowBalanceFixture.detectChanges();

    const spinButton = lowBalanceFixture.nativeElement.querySelector(
      '.spin-button',
    ) as HTMLButtonElement;
    const wheel = lowBalanceFixture.nativeElement.querySelector('.wheel-face') as SVGElement;

    expect(spinButton.disabled).toBe(true);
    expect(lowBalanceFixture.nativeElement.textContent).toContain(
      'Masz za mało żetonów na tę stawkę.',
    );

    spinButton.click();
    lowBalanceFixture.detectChanges();

    expect(client.spin).not.toHaveBeenCalled();
    expect(wheel.style.transform).toBe('rotate(0deg)');
  });
});

function createTransformTransitionEnd(): TransitionEvent {
  const event = new Event('transitionend', { bubbles: true }) as TransitionEvent;
  Object.defineProperty(event, 'propertyName', { value: 'transform' });
  return event;
}
