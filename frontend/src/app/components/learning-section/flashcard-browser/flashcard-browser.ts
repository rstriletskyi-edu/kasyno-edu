import { Component, DestroyRef, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { finalize } from 'rxjs';
import {
  Flashcard,
  FlashcardsService,
  PaginatedFlashcards,
} from '../../../services/flashcards.service';
import { LocalStorageService } from '../../../services/local-storage.service';

export const FLASHCARD_BROWSER_PAGE_STORAGE_KEY = 'flashcard_browser_page';

@Component({
  imports: [],
  selector: 'flashcard-browser',
  styleUrl: './flashcard-browser.css',
  templateUrl: './flashcard-browser.html',
})
export class FlashcardBrowser {
  private readonly flashcardsService = inject(FlashcardsService);
  private readonly storageService = inject(LocalStorageService);
  private readonly destroyRef = inject(DestroyRef);

  readonly returnToMenuEvent = output<void>();
  readonly flashcards = signal<Flashcard[]>([]);
  readonly page = signal(1);
  readonly pageSize = signal(10);
  readonly totalPages = signal(0);
  readonly loading = signal(true);
  readonly loadError = signal(false);
  readonly revealedIds = signal<Set<string>>(new Set());

  constructor() {
    const savedPage = this.storageService.getItem<number>(FLASHCARD_BROWSER_PAGE_STORAGE_KEY);
    const initialPage =
      typeof savedPage === 'number' && Number.isInteger(savedPage) && savedPage >= 1
        ? savedPage
        : 1;
    this.loadPage(initialPage);
  }

  loadPage(page = this.page()): void {
    this.loading.set(true);
    this.loadError.set(false);

    this.flashcardsService
      .getFlashcards(page, this.pageSize())
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: (response: PaginatedFlashcards) => {
          this.flashcards.set(response.items);
          this.page.set(response.page);
          this.totalPages.set(response.total_pages);
          this.storageService.setItem<number>(FLASHCARD_BROWSER_PAGE_STORAGE_KEY, response.page);
        },
        error: (_error: HttpErrorResponse) => {
          this.loadError.set(true);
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
    this.storageService.removeItem(FLASHCARD_BROWSER_PAGE_STORAGE_KEY);
    this.returnToMenuEvent.emit();
  }
}
