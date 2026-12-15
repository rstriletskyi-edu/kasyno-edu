import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

export interface CreditTransaction {
  id: string;
  value: number;
  reason: string;
  timestamp: string;
}

export interface TransactionHistoryResponse {
  items: CreditTransaction[];
  limit: number;
  next_cursor: string | null;
  has_more: boolean;
}

@Injectable({ providedIn: 'root' })
export class TransactionHistoryService {
  private readonly http = inject(HttpClient);

  getTransactions(
    limit = 20,
    cursor: string | null = null,
  ): Observable<TransactionHistoryResponse> {
    let params = new HttpParams().set('limit', limit);
    if (cursor) {
      params = params.set('cursor', cursor);
    }

    return this.http.get<TransactionHistoryResponse>(
      `${environment.apiUrl}/users/me/transactions`,
      { params },
    );
  }
}
