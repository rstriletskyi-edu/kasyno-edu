import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

export enum GameType {
  RULETA = 'ruleta',
  SLOTS = 'slots',
  BLACKJACK = 'blackjack',
}

export interface FlashcardStatsResponse {
  answered: number;
  correct: number;
  partial: number;
  incorrect: number;
  total_score_sum: number;
  credits_earned: number;
  average_score: number;
  accuracy_rate: number;
}

export interface SingleGameStatsResponse {
  rounds_played: number;
  games_won: number;
  total_wagered: number;
  total_payout: number;
  net_credits: number;
  biggest_bet: number;
  biggest_win: number;
}

export interface GamesStatsResponse {
  ruleta: SingleGameStatsResponse;
  slots: SingleGameStatsResponse;
  blackjack: SingleGameStatsResponse;
  games_played: number;
  games_won: number;
  total_wagered: number;
  total_payout: number;
  net_game_profit: number;
  biggest_bet: number;
  biggest_win: number;
}

export interface UserStatsResponse {
  flashcards: FlashcardStatsResponse;
  games: GamesStatsResponse;
}

@Injectable({ providedIn: 'root' })
export class UserStatsService {
  private readonly http = inject(HttpClient);

  getUserStats(): Observable<UserStatsResponse> {
    return this.http.get<UserStatsResponse>(`${environment.apiUrl}/users/me/stats`);
  }
}
