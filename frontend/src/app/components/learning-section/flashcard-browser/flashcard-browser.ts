import { Component, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { output } from '@angular/core';
import {
  Flashcard,
  FlashcardsService,
  PaginatedFlashcards,
} from '../../../services/flashcards.service';

@Component({
  imports: [],
  selector: 'flashcard-browser',
  styleUrl: './flashcard-browser.css',
  templateUrl: './flashcard-browser.html',
})
export class FlashcardBrowser {
  private readonly flashcardsService = inject(FlashcardsService);

  readonly returnToMenuEvent = output<void>();
  readonly flashcards = signal<Flashcard[]>([]);
  readonly page = signal(1);
  readonly pageSize = signal(10);
  readonly totalPages = signal(0);
  readonly loading = signal(true);
  readonly loadError = signal(false);
  readonly revealedIds = signal<Set<string>>(new Set());

  constructor() {
    this.loadPage();
  }

  loadPage(page = this.page()): void {
    this.loading.set(true);
    this.loadError.set(false);

    this.flashcardsService.getFlashcards(page, this.pageSize()).subscribe({
      next: (response: PaginatedFlashcards) => {
        this.flashcards.set(response.items);
        this.page.set(response.page);
        this.totalPages.set(response.total_pages);
        this.loading.set(false);
      },
      error: (_error: HttpErrorResponse) => {
        this.loadError.set(true);
        this.loading.set(false);
      },
    });
  }

  previousPage(): void {
    if (this.page() > 1 && !this.loading()) {
      this.loadPage(this.page() - 1);
    }
  }

  nextPage(): void {
    if (this.page() < this.totalPages() && !this.loading()) {
      this.loadPage(this.page() + 1);
    }
  }

  toggleAnswer(flashcardId: string): void {
    const revealed = new Set(this.revealedIds());
    if (revealed.has(flashcardId)) {
      revealed.delete(flashcardId);
    } else {
      revealed.add(flashcardId);
    }
    this.revealedIds.set(revealed);
  }

  isAnswerRevealed(flashcardId: string): boolean {
    return this.revealedIds().has(flashcardId);
  }

  returnToMenu(): void {
    this.returnToMenuEvent.emit();
  }
}
