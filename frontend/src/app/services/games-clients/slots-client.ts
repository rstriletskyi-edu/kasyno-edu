import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface SlotsSymbol {
  id: string;
  label: string;
  probability: number | null;
}

export interface SlotsPaytableEntry {
  symbol: string;
  count: number;
  multiplier: number;
  name: string;
}

export interface SlotsConfig {
  reels: number;
  rows: number;
  min_bet_amount: number;
  max_bet_amount: number;
  symbols: SlotsSymbol[];
  paytable: SlotsPaytableEntry[];
  rtp: number | null;
}

export interface SlotsSpinRequest {
  bet_amount: number;
}

export interface SlotsSpinResponse {
  reels: string[];
  won: boolean;
  matched_combination: SlotsPaytableEntry | null;
  bet_amount: number;
  payout: number;
  net_profit: number;
  new_balance: number;
}

export interface SlotsSpinResult {
  reels: string[];
  won: boolean;
  matched_combination: SlotsPaytableEntry | null;
  bet_amount: number;
  payout: number;
  net_profit: number;
  new_balance: number;
}

@Injectable({ providedIn: 'root' })
export class SlotsClient {
  private readonly http = inject(HttpClient);

  getConfig(): Observable<SlotsConfig> {
    return this.http.get<SlotsConfig>(`${environment.apiUrl}/games/slots/config`);
  }

  spin(betAmount: number): Observable<SlotsSpinResponse> {
    const request: SlotsSpinRequest = {
      bet_amount: betAmount,
    };

    return this.http.post<SlotsSpinResponse>(`${environment.apiUrl}/games/slots/spin`, request);
  }
}
