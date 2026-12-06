import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../../environments/environment';

export interface BlackjackCard {
  rank: string;
  suit: string;
}

export interface BlackjackStartRequest {
  bet_amount: number;
}

export interface BlackjackGameResponse {
  game_id: string;
  status: 'in_progress' | 'finished';
  outcome: string | null;
  bet_amount: number;
  payout: number;
  net_profit: number;
  new_balance: number;
  player_cards: BlackjackCard[];
  player_value: number;
  player_is_soft: boolean;
  dealer_cards: BlackjackCard[];
  dealer_value: number;
  dealer_hidden_cards: number;
  available_actions: ('hit' | 'stand' | 'double')[];
}

@Injectable({ providedIn: 'root' })
export class BlackjackClient {
  private readonly http = inject(HttpClient);

  start(payload: BlackjackStartRequest): Observable<BlackjackGameResponse> {
    return this.http.post<BlackjackGameResponse>(
      `${environment.apiUrl}/games/blackjack/start`,
      payload,
    );
  }

  getGame(gameId: string): Observable<BlackjackGameResponse> {
    return this.http.get<BlackjackGameResponse>(`${environment.apiUrl}/games/blackjack/${gameId}`);
  }

  hit(gameId: string): Observable<BlackjackGameResponse> {
    return this.http.post<BlackjackGameResponse>(
      `${environment.apiUrl}/games/blackjack/${gameId}/hit`,
      null,
    );
  }

  stand(gameId: string): Observable<BlackjackGameResponse> {
    return this.http.post<BlackjackGameResponse>(
      `${environment.apiUrl}/games/blackjack/${gameId}/stand`,
      null,
    );
  }

  double(gameId: string): Observable<BlackjackGameResponse> {
    return this.http.post<BlackjackGameResponse>(
      `${environment.apiUrl}/games/blackjack/${gameId}/double`,
      null,
    );
  }

  exit(gameId: string): Observable<BlackjackGameResponse> {
    return this.http.post<BlackjackGameResponse>(
      `${environment.apiUrl}/games/blackjack/${gameId}/exit`,
      null,
    );
  }
}
