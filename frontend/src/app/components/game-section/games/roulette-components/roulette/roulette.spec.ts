import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { CurrentUserService } from '../../../../../services/current-user.service';
import {
  RouletteClient,
  RuletaSpinResponse,
} from '../../../../../services/games-clients/roulette-client';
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

  beforeEach(async () => {
    spinResponse = new Subject<RuletaSpinResponse>();
    client = { spin: vi.fn().mockReturnValue(spinResponse.asObservable()) };
    users = {
      getMe: vi.fn().mockReturnValue(of({ profile: { credits: 500 } })),
      updateCredits: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [Roulette],
      providers: [
        { provide: RouletteClient, useValue: client },
        { provide: CurrentUserService, useValue: users },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Roulette);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('loads the account balance', () => {
    expect(users.getMe).toHaveBeenCalled();
    expect(
      (fixture.componentInstance as unknown as { balance: () => number }).balance(),
    ).toBe(500);
  });

  it('submits the default outside red bet to the backend', () => {
    fixture.nativeElement.querySelector('.spin-button').click();

    expect(client.spin).toHaveBeenCalledWith({
      bets: [{ bet_type: 'red', amount: 10 }],
    });
  });

  it('submits the selected number bet to the backend', () => {
    fixture.nativeElement.querySelectorAll('.bet-mode button')[1].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelectorAll('.number-cell')[7].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.spin-button').click();

    expect(client.spin).toHaveBeenCalledWith({
      bets: [{ bet_type: 'straight', numbers: [7], amount: 10 }],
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

  it('displays the backend result and updates the shared account balance', async () => {
    fixture.nativeElement.querySelector('.spin-button').click();
    spinResponse.next(ROUND_RESULT);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('0');
    expect(text).toContain('Zielone');
    expect(text).toContain('Przegrana');
    expect(text).toContain('490 żetonów');
    expect(users.updateCredits).toHaveBeenCalledWith(490);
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

  it('shows backend errors and lets the wheel finish before retrying', () => {
    client.spin.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400 })));
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.spin-button').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Masz za mało żetonów');
    expect(fixture.nativeElement.querySelector('.spin-button').disabled).toBe(true);

    fixture.nativeElement
      .querySelector('.wheel-face')
      .dispatchEvent(createTransformTransitionEnd());
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.spin-button').disabled).toBe(false);
  });

  it('keeps waiting for the server if the wheel animation ends first', () => {
    fixture.nativeElement.querySelector('.spin-button').click();
    fixture.detectChanges();
    fixture.nativeElement
      .querySelector('.wheel-face')
      .dispatchEvent(createTransformTransitionEnd());
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Oczekiwanie na wynik z serwera');
    expect(fixture.nativeElement.querySelector('.spin-button').disabled).toBe(true);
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
