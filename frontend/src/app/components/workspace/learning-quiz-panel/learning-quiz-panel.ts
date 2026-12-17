import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, finalize } from 'rxjs';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import {
  clearInAppSessionFlag,
  enableSilentSessionRecovery,
  hasActiveInAppSession,
} from '../../../services/app-storage-keys';
import { LlmEvalService, LlmSessionRequest } from '../../../services/llm-eval.service';
import { LocalStorageService } from '../../../services/local-storage.service';
import { SessionStorageService } from '../../../services/session-storage.service';
import {
  DisplayCards,
  FLASHCARD_STATE_STORAGE_KEY,
  FlashcardState,
} from '../../learning-section/display-cards/display-cards';
import {
  LLM_PROVIDER_STORAGE_KEY,
  LlmProviderSettings,
} from '../../settings-components/ai-provider-settings/ai-provider-settings';

@Component({
  selector: 'app-learning-quiz-panel',
  imports: [DisplayCards, HlmButtonImports],
  templateUrl: './learning-quiz-panel.html',
  styleUrl: './learning-quiz-panel.css',
})
export class LearningQuizPanel implements OnInit {
  private readonly evalService = inject(LlmEvalService);
  private readonly storageService = inject(LocalStorageService);
  private readonly sessionStorageService = inject(SessionStorageService);
  private readonly destroyRef = inject(DestroyRef);

  private sessionSubscription: Subscription | null = null;
  private verifySubscription: Subscription | null = null;

  protected readonly sessionId = signal<string | null>(null);
  protected readonly loading = signal<boolean>(false);
  protected readonly error = signal<boolean>(false);
  protected readonly errorMessage = signal<string>('');
  protected readonly llmSessionRequest = signal<LlmSessionRequest>({
    api_key: '',
    provider: '',
    model: '',
    base_url: '',
  });

  readonly closeRequested = output<void>();

  constructor() {
    this.destroyRef.onDestroy(() => this.cancelSessionRequest());
  }

  ngOnInit(): void {
    const savedSettings =
      this.storageService.getItem<LlmProviderSettings>(LLM_PROVIDER_STORAGE_KEY);

    if (savedSettings) {
      this.llmSessionRequest.set({
        api_key: savedSettings.apiKey ?? '',
        provider: savedSettings.provider ?? '',
        model: savedSettings.model ?? '',
        base_url: savedSettings.baseUrl ?? '',
      });
    }

    const savedFlashcardState = this.sessionStorageService.getItem<FlashcardState>(
      FLASHCARD_STATE_STORAGE_KEY,
    );

    if (savedFlashcardState?.sessionId && savedFlashcardState.sessionId.trim() !== '') {
      this.sessionId.set(savedFlashcardState.sessionId);
      this.verifyOrRecoverSession(savedFlashcardState);
      return;
    }

    this.startNewSession();
  }

  startNewSession(): void {
    this.cancelSessionRequest();
    this.error.set(false);
    this.errorMessage.set('');
    this.loading.set(true);

    this.sessionSubscription = this.evalService
      .getLlmSession(this.llmSessionRequest())
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: (sessionId) => {
          if (sessionId === null || sessionId.trim() === '') {
            this.error.set(true);
            this.errorMessage.set('Nie udało się utworzyć sesji uczenia');
            return;
          }
          this.sessionStorageService.removeItem(FLASHCARD_STATE_STORAGE_KEY);
          enableSilentSessionRecovery();
          this.sessionId.set(sessionId);
        },
        error: (err: HttpErrorResponse) => {
          this.error.set(true);
          this.errorMessage.set(this.mapSessionError(err));
        },
      });
  }

  private verifyOrRecoverSession(savedState: FlashcardState): void {
    const verification$ = this.evalService.verifyLlmSession?.(savedState.sessionId);
    if (!verification$) {
      enableSilentSessionRecovery();
      return;
    }

    this.verifySubscription?.unsubscribe();
    this.verifySubscription = verification$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        enableSilentSessionRecovery();
      },
      error: () => {
        if (hasActiveInAppSession()) {
          this.silentlyRecreateSession(savedState);
        } else {
          clearInAppSessionFlag();
          this.sessionStorageService.removeItem(FLASHCARD_STATE_STORAGE_KEY);
          this.sessionId.set(null);
          this.startNewSession();
        }
      },
    });
  }

  private silentlyRecreateSession(savedState: FlashcardState): void {
    this.sessionSubscription?.unsubscribe();
    this.sessionSubscription = this.evalService
      .getLlmSession(this.llmSessionRequest())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (newSessionId) => {
          if (!newSessionId || newSessionId.trim() === '') {
            this.error.set(true);
            this.errorMessage.set('Nie udało się utworzyć sesji uczenia');
            this.sessionId.set(null);
            return;
          }
          enableSilentSessionRecovery();
          const currentState =
            this.sessionStorageService.getItem<FlashcardState>(FLASHCARD_STATE_STORAGE_KEY) ??
            savedState;
          this.sessionStorageService.setItem<FlashcardState>(FLASHCARD_STATE_STORAGE_KEY, {
            ...currentState,
            sessionId: newSessionId,
          });
          this.sessionId.set(newSessionId);
        },
        error: (err: HttpErrorResponse) => {
          clearInAppSessionFlag();
          this.sessionStorageService.removeItem(FLASHCARD_STATE_STORAGE_KEY);
          this.sessionId.set(null);
          this.error.set(true);
          this.errorMessage.set(this.mapSessionError(err));
        },
      });
  }

  private mapSessionError(err: HttpErrorResponse): string {
    let message = 'Nie udało się utworzyć sesji uczenia';
    const statusCode = err.status ?? err.error?.status;
    const detail = err.error?.detail ?? err.error?.description;

    switch (statusCode) {
      case 401:
        message = 'Użytkownik niezalogowany. Zaloguj się, aby rozpocząć naukę.';
        break;
      case 403:
        message = 'Wymagane potwierdzenie adresu email';
        break;
      case 503:
        message = 'Nie skonfigurowano modelu walidacji';
        break;
      default:
        if (detail === 'Missing or invalid Firebase ID token') {
          message = 'Błąd autoryzacji użytkownika';
        } else if (detail === 'Email verification required') {
          message = 'Wymagane potwierdzenie adresu email';
        } else if (detail === 'No LLM API key is configured') {
          message = 'Nie skonfigurowano modelu walidacji';
        }
        break;
    }

    return message;
  }

  private cancelSessionRequest(): void {
    if (this.sessionSubscription) {
      this.sessionSubscription.unsubscribe();
      this.sessionSubscription = null;
    }
    if (this.verifySubscription) {
      this.verifySubscription.unsubscribe();
      this.verifySubscription = null;
    }
    this.loading.set(false);
  }
}
