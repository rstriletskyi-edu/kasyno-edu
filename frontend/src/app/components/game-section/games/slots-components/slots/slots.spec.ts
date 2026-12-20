import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { CurrentUserService } from '../../../../../services/current-user.service';
import {
  SlotsClient,
  SlotsConfig,
  SlotsSpinResponse,
} from '../../../../../services/games-clients/slots-client';
import { SoundEffectsService } from '../../../../../services/sound-effects.service';
import { Slots } from './slots';

const MOCK_SLOTS_CONFIG: SlotsConfig = {
  reels: 3,
  rows: 1,
  min_bet_amount: 1,
  max_bet_amount: 100,
  symbols: [{ id: 'cherry', label: 'Wiśnia', probability: 0.5 }],
  paytable: [{ symbol: 'cherry', count: 3, multiplier: 5, name: 'Potrójna wiśnia' }],
  rtp: 0.95,
};

describe('Slots', () => {
  let component: Slots;
  let fixture: ComponentFixture<Slots>;
  let slotsClientMock: {
    getConfig: ReturnType<typeof vi.fn>;
    spin: ReturnType<typeof vi.fn>;
  };
  let usersMock: {
    getMe: ReturnType<typeof vi.fn>;
    updateCredits: ReturnType<typeof vi.fn>;
  };
  let soundEffectsMock: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    slotsClientMock = {
      getConfig: vi.fn().mockReturnValue(of(MOCK_SLOTS_CONFIG)),
      spin: vi.fn(),
    };
    usersMock = {
      getMe: vi.fn().mockReturnValue(of({ profile: { credits: 500 } })),
      updateCredits: vi.fn(),
    };
    soundEffectsMock = {
      activate: vi.fn(),
      slotsSpin: vi.fn(),
      reelStop: vi.fn(),
      win: vi.fn(),
      lose: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [Slots],
      providers: [
        { provide: SlotsClient, useValue: slotsClientMock },
        { provide: CurrentUserService, useValue: usersMock },
        { provide: SoundEffectsService, useValue: soundEffectsMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Slots);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('plays the spin, reel-stop, and win effects for a winning result', () => {
    const result: SlotsSpinResponse = {
      reels: ['cherry', 'cherry', 'cherry'],
      won: true,
      matched_combination: MOCK_SLOTS_CONFIG.paytable[0],
      bet_amount: 1,
      payout: 5,
      net_profit: 4,
      new_balance: 504,
    };
    slotsClientMock.spin.mockReturnValue(of(result));
    vi.useFakeTimers();

    try {
      component.spin();
      vi.advanceTimersByTime(900);

      expect(soundEffectsMock['activate']).toHaveBeenCalledOnce();
      expect(soundEffectsMock['slotsSpin']).toHaveBeenCalledOnce();
      expect(soundEffectsMock['reelStop']).toHaveBeenCalledTimes(3);
      expect(soundEffectsMock['win']).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('translates backend English detail errors to Polish messages', () => {
    const cases: { status: number; detail: string; expected: string }[] = [
      { status: 0, detail: 'Unknown Error', expected: 'Nie można połączyć się z serwerem gry.' },
      {
        status: 400,
        detail: 'Insufficient credits',
        expected: 'Masz za mało żetonów na ten zakład.',
      },
      {
        status: 401,
        detail: 'Missing or invalid Firebase ID token',
        expected: 'Zaloguj się ponownie, aby zagrać.',
      },
      {
        status: 403,
        detail: 'Email verification required',
        expected: 'Potwierdź adres e-mail, aby zagrać.',
      },
      {
        status: 422,
        detail: 'Bet amount cannot exceed 500',
        expected: 'Nieprawidłowa kwota zakładu',
      },
      { status: 429, detail: 'Too many requests', expected: 'Zbyt wiele prób' },
      { status: 500, detail: 'Internal Server Error', expected: 'Wystąpił błąd serwera gry' },
      { status: 503, detail: 'Service unavailable', expected: 'Gra jest chwilowo niedostępna' },
    ];

    for (const testCase of cases) {
      slotsClientMock.spin.mockReturnValueOnce(
        throwError(
          () =>
            new HttpErrorResponse({
              status: testCase.status,
              error: { detail: testCase.detail },
            }),
        ),
      );

      component.spin();
      fixture.detectChanges();

      expect(component.spinning()).toBe(false);
      expect(component.errorMessage()).toContain(testCase.expected);
      expect(component.errorMessage()).not.toContain(testCase.detail);
    }
  });

  it('blocks spinning and shows Polish error when bet exceeds balance', () => {
    component.balance.set(5);
    component.betAmount.set(20);
    fixture.detectChanges();

    expect(component.hasInsufficientBalance).toBe(true);
    expect(component.canSpin).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Masz za mało żetonów na ten zakład.');

    component.spin();
    expect(slotsClientMock.spin).not.toHaveBeenCalled();
  });

  it('shows translated config error and allows retry when config loading fails', () => {
    slotsClientMock.getConfig.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 503, error: { detail: 'Firestore down' } })),
    );

    component.loadConfig();
    fixture.detectChanges();

    expect(component.configError()).toContain('Gra jest chwilowo niedostępna');
    expect(component.configError()).not.toContain('Firestore down');
  });
});
