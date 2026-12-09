import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { FlashcardsService } from '../../../services/flashcards.service';
import {
  FLASHCARD_BROWSER_PAGE_STORAGE_KEY,
  FlashcardBrowser,
} from './flashcard-browser';

describe('FlashcardBrowser', () => {
  let component: FlashcardBrowser;
  let fixture: ComponentFixture<FlashcardBrowser>;

  let getFlashcardsMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    localStorage.clear();
    getFlashcardsMock = vi.fn().mockImplementation((page = 1) =>
      of({
        items: [],
        page,
        page_size: 10,
        total: 30,
        total_pages: 3,
      }),
    );

    await TestBed.configureTestingModule({
      imports: [FlashcardBrowser],
      providers: [
        {
          provide: FlashcardsService,
          useValue: {
            getFlashcards: getFlashcardsMock,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(FlashcardBrowser);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should restore saved page number from localStorage on init', async () => {
    localStorage.setItem(FLASHCARD_BROWSER_PAGE_STORAGE_KEY, JSON.stringify(3));

    const restoredFixture = TestBed.createComponent(FlashcardBrowser);
    await restoredFixture.whenStable();

    expect(getFlashcardsMock).toHaveBeenCalledWith(3, 10);
    expect(restoredFixture.componentInstance.page()).toBe(3);
  });
});
