import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { FlashcardsService } from '../../../services/flashcards.service';
import { FlashcardBrowser } from './flashcard-browser';

describe('FlashcardBrowser', () => {
  let component: FlashcardBrowser;
  let fixture: ComponentFixture<FlashcardBrowser>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FlashcardBrowser],
      providers: [
        {
          provide: FlashcardsService,
          useValue: {
            getFlashcards: vi.fn().mockReturnValue(
              of({
                items: [],
                page: 1,
                page_size: 10,
                total: 0,
                total_pages: 0,
              }),
            ),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(FlashcardBrowser);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
