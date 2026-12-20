import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { CurrentUserService } from '../../../../../services/current-user.service';
import {
  BlackjackClient,
  BlackjackGameResponse,
} from '../../../../../services/games-clients/blackjack-client';
import { SoundEffectsService } from '../../../../../services/sound-effects.service';
import { BLACKJACK_ACTIVE_GAME_STORAGE_KEY, Blackjack } from './blackjack';

const MOCK_ACTIVE_GAME: BlackjackGameResponse = {
  game_id: 'bj-42',
  status: 'in_progress',
  outcome: null,
  bet_amount: 25,
  payout: 0,
  net_profit: -25,
  new_balance: 75,
  player_cards: [
    { rank: '10', suit: 'hearts' },
    { rank: '6', suit: 'spades' },
  ],
  player_value: 16,
  player_is_soft: false,
  dealer_cards: [{ rank: 'K', suit: 'diamonds' }],
  dealer_value: 10,
  dealer_hidden_cards: 1,
  available_actions: ['hit', 'stand'],
};

describe('Blackjack', () => {
  let component: Blackjack;
  let fixture: ComponentFixture<Blackjack>;
  let clientMock: {
    getGame: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    hit: ReturnType<typeof vi.fn>;
    stand: ReturnType<typeof vi.fn>;
    double: ReturnType<typeof vi.fn>;
    exit: ReturnType<typeof vi.fn>;
  };
  let soundEffectsMock: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    localStorage.clear();
    clientMock = {
      getGame: vi.fn().mockReturnValue(of(MOCK_ACTIVE_GAME)),
      start: vi.fn(),
      hit: vi.fn(),
      stand: vi.fn(),
      double: vi.fn(),
      exit: vi.fn(),
    };
    soundEffectsMock = {
      activate: vi.fn(),
      dealCard: vi.fn(),
      win: vi.fn(),
      lose: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [Blackjack],
      providers: [
        { provide: BlackjackClient, useValue: clientMock },
        {
          provide: CurrentUserService,
          useValue: {
            getMe: vi.fn().mockReturnValue(of({ profile: { credits: 100 } })),
            updateCredits: vi.fn(),
          },
        },
        { provide: SoundEffectsService, useValue: soundEffectsMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Blackjack);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('plays a card sound for each dealt card and celebrates a winning round', () => {
    const finishedGame: BlackjackGameResponse = {
      ...MOCK_ACTIVE_GAME,
      status: 'finished',
      outcome: 'player_win',
      payout: 50,
      net_profit: 25,
    };
    clientMock.start.mockReturnValue(of(finishedGame));

    component.requestStart();

    expect(soundEffectsMock['activate']).toHaveBeenCalledOnce();
    expect(soundEffectsMock['dealCard']).toHaveBeenCalledTimes(4);
    expect(soundEffectsMock['win']).toHaveBeenCalledOnce();
  });

  it('should restore an active Blackjack game from localStorage on init', async () => {
    localStorage.setItem(BLACKJACK_ACTIVE_GAME_STORAGE_KEY, JSON.stringify('bj-42'));

    const restoredFixture = TestBed.createComponent(Blackjack);
    restoredFixture.detectChanges();
    await restoredFixture.whenStable();

    expect(clientMock.getGame).toHaveBeenCalledWith('bj-42');
    expect(restoredFixture.componentInstance.game()?.game_id).toBe('bj-42');
    expect(restoredFixture.componentInstance.stake()).toBe(25);
  });

  it('opens exit modal with full-screen interaction lock and ignores duplicate exit requests', () => {
    component.game.set(MOCK_ACTIVE_GAME);
    const onExited = vi.fn();
    const duplicateOnStayed = vi.fn();

    expect(component.requestExit(onExited)).toBe(false);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.exit-dialog-screen-lock')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.exit-dialog-backdrop')).not.toBeNull();

    expect(component.requestExit(vi.fn(), duplicateOnStayed)).toBe(false);
    expect(duplicateOnStayed).toHaveBeenCalledOnce();
  });
});
