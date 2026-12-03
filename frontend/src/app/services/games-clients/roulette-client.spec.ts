import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { environment } from '../../../environments/environment';
import { RouletteClient, RuletaSpinResponse } from './roulette-client';

describe('RouletteClient', () => {
  let client: RouletteClient;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    client = TestBed.inject(RouletteClient);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpTesting.verify());

  it('posts the bets to the roulette spin endpoint', () => {
    const payload = { bets: [{ bet_type: 'red' as const, amount: 10 }] };
    const response: RuletaSpinResponse = {
      winning_number: 7,
      color: 'red',
      total_bet: 10,
      total_payout: 20,
      net_profit: 10,
      new_balance: 510,
      bets: [
        {
          bet_type: 'red',
          numbers: null,
          selection: null,
          amount: 10,
          won: true,
          payout: 20,
        },
      ],
    };
    let result: RuletaSpinResponse | undefined;

    client.spin(payload).subscribe((value) => (result = value));

    const request = httpTesting.expectOne(`${environment.apiUrl}/games/ruleta/spin`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(payload);
    request.flush(response);

    expect(result).toEqual(response);
  });
});
