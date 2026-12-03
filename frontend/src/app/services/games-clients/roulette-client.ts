import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../../environments/environment';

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

export interface RuletaBetRequest {
  bet_type: RuletaBetType;
  amount: number;
  numbers?: number[];
  selection?: 1 | 2 | 3;
}

export interface RuletaSpinRequest {
  bets: RuletaBetRequest[];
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

@Injectable({ providedIn: 'root' })
export class RouletteClient {
  private readonly http = inject(HttpClient);

  spin(payload: RuletaSpinRequest): Observable<RuletaSpinResponse> {
    return this.http.post<RuletaSpinResponse>(`${environment.apiUrl}/games/ruleta/spin`, payload);
  }
}
