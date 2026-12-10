import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AiProviderSettings, LLM_PROVIDER_STORAGE_KEY } from './ai-provider-settings';
import { FLASHCARD_STATE_STORAGE_KEY } from '../../learning-section/display-cards/display-cards';
import { CurrentUser, CurrentUserService } from '../../../services/current-user.service';

const MOCK_VERIFIED_USER: CurrentUser = {
  uid: 'user-1',
  email: 'user@example.com',
  email_verified: true,
  display_name: 'User',
  profile: { created_at: '2026-01-01T00:00:00Z', credits: 100 },
};

describe('AiProviderSettings', () => {
  let component: AiProviderSettings;
  let fixture: ComponentFixture<AiProviderSettings>;
  let currentUser: ReturnType<typeof signal<CurrentUser | null>>;
  let usersServiceMock: {
    user: ReturnType<typeof signal<CurrentUser | null>>;
    getMe: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();

    currentUser = signal<CurrentUser | null>(MOCK_VERIFIED_USER);
    usersServiceMock = {
      user: currentUser,
      getMe: vi.fn().mockReturnValue(of(MOCK_VERIFIED_USER)),
    };

    await TestBed.configureTestingModule({
      imports: [AiProviderSettings],
      providers: [{ provide: CurrentUserService, useValue: usersServiceMock }],
    }).compileComponents();

    fixture = TestBed.createComponent(AiProviderSettings);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should create in collapsed state', () => {
    expect(component).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.edit-button')).toBeTruthy();
  });

  it('should show login error banner and prevent editing when user is not logged in (401)', async () => {
    currentUser.set(null);
    usersServiceMock.getMe.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 401 })),
    );

    const editBtn = fixture.nativeElement.querySelector('.edit-button') as HTMLButtonElement;
    editBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    const banner = fixture.nativeElement.querySelector('.session-error-banner') as HTMLElement;
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain('Ta akcja wymaga logowania');
    expect(fixture.nativeElement.querySelector('form.provider-form')).toBeNull();
  });

  it('should show verification error banner when email is not verified (403)', async () => {
    currentUser.set(null);
    usersServiceMock.getMe.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 403 })),
    );

    const editBtn = fixture.nativeElement.querySelector('.edit-button') as HTMLButtonElement;
    editBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    const banner = fixture.nativeElement.querySelector('.session-error-banner') as HTMLElement;
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain('Wymagane potwierdzenie adresu email');
    expect(fixture.nativeElement.querySelector('form.provider-form')).toBeNull();
  });

  it('should show generic auth error banner on unexpected error', async () => {
    currentUser.set(null);
    usersServiceMock.getMe.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 503 })),
    );

    const editBtn = fixture.nativeElement.querySelector('.edit-button') as HTMLButtonElement;
    editBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    const banner = fixture.nativeElement.querySelector('.session-error-banner') as HTMLElement;
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain('Błąd autoryzacji użytkownika');
    expect(fixture.nativeElement.querySelector('form.provider-form')).toBeNull();
  });

  it('should preserve active learning session when clicking Save without changing settings, and clear session only when settings actually change', () => {
    localStorage.setItem(
      LLM_PROVIDER_STORAGE_KEY,
      JSON.stringify({
        provider: 'ollama',
        apiKey: 'ollama',
        model: 'gemma3:4b',
        baseUrl: 'http://localhost:11434',
      }),
    );
    sessionStorage.setItem(
      FLASHCARD_STATE_STORAGE_KEY,
      JSON.stringify({ sessionId: 'active-session-1' }),
    );

    const savedFixture = TestBed.createComponent(AiProviderSettings);
    const savedComp = savedFixture.componentInstance as unknown as {
      startEditing: () => void;
      saveSettings: () => void;
      llmProviderForm: AiProviderSettings['llmProviderForm'];
    };

    savedComp.startEditing();
    savedComp.saveSettings();
    expect(sessionStorage.getItem(FLASHCARD_STATE_STORAGE_KEY)).not.toBeNull();

    savedComp.startEditing();
    savedComp.llmProviderForm.controls.model.setValue('llama3:8b');
    savedComp.saveSettings();
    expect(sessionStorage.getItem(FLASHCARD_STATE_STORAGE_KEY)).toBeNull();
  });
});
