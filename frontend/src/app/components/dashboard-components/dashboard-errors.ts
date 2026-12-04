import { HttpErrorResponse } from '@angular/common/http';

/**
 * Wspólny słownik komunikatów błędów HTTP dla komponentów w obszarze Dashboard
 * (`dashboard`, `user-stats` oraz `transactions-history`).
 *
 * UWAGA (dla osoby lub agenta implementującego widok listy transakcji w `transactions-history`):
 * Korzystaj z tego słownika oraz funkcji `getDashboardApiErrorMessage` przy obsłudze błędów
 * pobierania transakcji i w razie potrzeby rozbuduj go o dodatkowe kody HTTP zwracane przez endpoint.
 */
export const DASHBOARD_API_ERROR_MESSAGES: Record<number, string> = {
  0: 'Nie można połączyć się z API. Sprawdź serwer i ustawienia CORS.',
  401: 'Sesja wygasła lub jest nieprawidłowa. Zaloguj się ponownie.',
  403: 'Potwierdź adres e-mail przed otwarciem konta.',
  404: 'Nie znaleziono żądanego zasobu API.',
  503: 'Usługi Firebase na backendzie są niedostępne. Sprawdź konfigurację serwera.',
};

export function getDashboardApiErrorMessage(
  error: HttpErrorResponse,
  fallbackMessage: string,
): string {
  return DASHBOARD_API_ERROR_MESSAGES[error?.status] ?? fallbackMessage;
}
