import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

export interface Flashcard {
  id: string;
  question: string;
  expected_answer: string;
  category: string;
}

export interface PaginatedFlashcards {
  items: Flashcard[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
}

@Injectable({ providedIn: 'root' })
export class FlashcardsService {
  private readonly http = inject(HttpClient);

  getRandomFlashcard(excludedIds: string[]): Observable<Flashcard> {
    return this.http.post<Flashcard>(`${environment.apiUrl}/flashcards/random`, {
      excluded_ids: excludedIds,
    });
  }

  getConcreteFlashcard(flashcardId: string): Observable<Flashcard> {
    return this.http.get<Flashcard>(`${environment.apiUrl}/flashcards/${flashcardId}`);
  }

  getFlashcards(page: number, pageSize: number): Observable<PaginatedFlashcards> {
    const params = new HttpParams().set('page', page).set('page_size', pageSize);
    return this.http.get<PaginatedFlashcards>(`${environment.apiUrl}/flashcards`, { params });
  }
}
