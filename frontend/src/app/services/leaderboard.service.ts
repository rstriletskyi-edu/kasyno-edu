import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

export interface LeaderboardEntry {
  rank: number;
  display_name: string;
  value: number;
  is_current_user: boolean;
}

export interface CurrentUserRank {
  rank: number;
  display_name: string;
  value: number;
  total_players: number;
}

export interface LeaderboardResponse {
  category: 'credits' | 'questions';
  entries: LeaderboardEntry[];
  current_user: CurrentUserRank | null;
  updated_at: string;
}

@Injectable({
  providedIn: 'root',
})
export class LeaderboardService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${environment.apiUrl}/leaderboards`;

  getCreditsLeaderboard(limit = 100): Observable<LeaderboardResponse> {
    return this.http.get<LeaderboardResponse>(`${this.apiUrl}/credits`, { params: { limit } });
  }

  getQuestionsLeaderboard(limit = 100): Observable<LeaderboardResponse> {
    return this.http.get<LeaderboardResponse>(`${this.apiUrl}/questions`, { params: { limit } });
  }
}
