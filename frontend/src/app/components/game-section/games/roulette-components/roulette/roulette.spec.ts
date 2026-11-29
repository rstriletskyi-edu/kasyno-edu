import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Roulette } from './roulette';

describe('Roulette', () => {
  let fixture: ComponentFixture<Roulette>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Roulette],
    }).compileComponents();

    fixture = TestBed.createComponent(Roulette);
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('emits the selected number bet without calling a backend', () => {
    const requestedBets: unknown[] = [];
    fixture.componentInstance.spinRequested.subscribe((bet) => requestedBets.push(bet));
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.spin-button').click();

    expect(requestedBets).toEqual([
      {
        bet_type: 'straight',
        numbers: [7],
        amount: 10,
      },
    ]);
  });

  it('emits the selected outside bet', () => {
    const requestedBets: unknown[] = [];
    fixture.componentInstance.spinRequested.subscribe((bet) => requestedBets.push(bet));
    fixture.detectChanges();

    fixture.nativeElement.querySelectorAll('.bet-mode button')[1].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.black-bet').click();
    fixture.nativeElement.querySelector('.spin-button').click();

    expect(requestedBets).toEqual([{ bet_type: 'black', amount: 10 }]);
  });

  it('emits a selected dozen with its selection and stake', () => {
    const requestedBets: unknown[] = [];
    fixture.componentInstance.spinRequested.subscribe((bet) => requestedBets.push(bet));
    fixture.detectChanges();

    fixture.nativeElement.querySelectorAll('.bet-mode button')[1].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelectorAll('.outside-bets button')[6].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelectorAll('.selection-options button')[1].click();
    fixture.nativeElement.querySelectorAll('.quick-stakes button')[3].click();
    fixture.nativeElement.querySelector('.spin-button').click();

    expect(requestedBets).toEqual([{ bet_type: 'dozen', amount: 25, selection: 2 }]);
  });

  it('ends the visual spin and explains that a round result needs backend integration', () => {
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.spin-button').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Wheel is spinning');

    const wheel = fixture.nativeElement.querySelector('.wheel-face');
    const transitionEnd = new Event('transitionend', { bubbles: true });
    Object.defineProperty(transitionEnd, 'propertyName', { value: 'transform' });
    wheel.dispatchEvent(transitionEnd);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('View-only demo');
    expect(fixture.nativeElement.textContent).toContain('backend integration is needed');
    expect(fixture.nativeElement.querySelector('.spin-button').disabled).toBe(false);
  });

  it('renders the supplied round values without recalculating them', () => {
    fixture.componentRef.setInput('roundResult', {
      winning_number: 0,
      color: 'green',
      total_bet: 10,
      total_payout: 23,
      net_profit: -7,
      new_balance: 493,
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
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('0');
    expect(text).toContain('green');
    expect(text).toContain('You lost');
    expect(text).toContain('23 credits');
    expect(text).toContain('493 credits');
  });
});
