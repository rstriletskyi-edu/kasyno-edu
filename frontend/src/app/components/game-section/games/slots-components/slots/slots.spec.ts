import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { CurrentUserService } from '../../../../../services/current-user.service';
import { SlotsClient, SlotsConfig } from '../../../../../services/games-clients/slots-client';
import { Slots } from './slots';

const MOCK_SLOTS_CONFIG: SlotsConfig = {
  reels: 3,
  rows: 1,
  min_bet_amount: 1,
  max_bet_amount: 100,
  symbols: [{ id: 'cherry', label: 'Cherry', probability: 0.5 }],
  paytable: [{ symbol: 'cherry', count: 3, multiplier: 5, name: '3x Cherry' }],
  rtp: 0.95,
};

describe('Slots', () => {
  let component: Slots;
  let fixture: ComponentFixture<Slots>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Slots],
      providers: [
        {
          provide: SlotsClient,
          useValue: {
            getConfig: vi.fn().mockReturnValue(of(MOCK_SLOTS_CONFIG)),
            spin: vi.fn(),
          },
        },
        {
          provide: CurrentUserService,
          useValue: {
            getMe: vi.fn().mockReturnValue(of({ profile: { credits: 500 } })),
            credits: { set: vi.fn() },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Slots);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
