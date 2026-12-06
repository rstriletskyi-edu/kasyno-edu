import { Component, input } from '@angular/core';

import { CurrentUser } from '../../../services/current-user.service';

/**
 * Kontener na widok historii transakcji użytkownika (do rozbudowy w osobnym tasku).
 * Przy implementacji zapytań HTTP korzystaj ze wspólnego słownika `DASHBOARD_API_ERROR_MESSAGES`
 * oraz funkcji `getDashboardApiErrorMessage` z `../dashboard-errors`.
 */
@Component({
  selector: 'transactions-history',
  styleUrls: ['../dashboard-shared.css', './transactions-history.css'],
  templateUrl: './transactions-history.html',
})
export class TransactionsHistory {
  readonly user = input<CurrentUser | null>(null);
  readonly profileLoading = input<boolean>(false);
  readonly profileError = input<string>('');
}
