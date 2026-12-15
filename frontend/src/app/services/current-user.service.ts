import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { tap } from 'rxjs';
import { catchError, of, throwError } from 'rxjs';

import { environment } from '../../environments/environment';

export interface CurrentUser {
  uid: string;
  email: string | null;
  email_verified: boolean;
  display_name: string | null;
  profile: { created_at: string | null; credits: number };
}

@Injectable({ providedIn: 'root' })
export class CurrentUserService {
  private readonly http = inject(HttpClient);

  private readonly _user = signal<CurrentUser | null>(null);

  readonly user = this._user.asReadonly();
  readonly isSignedIn = computed(() => this._user() != null);
  readonly credits = computed(() => this._user()?.profile.credits ?? 0);

  getMe() {
    return this.http.get<CurrentUser>(`${environment.apiUrl}/auth/me`).pipe(
      tap({
        next: (user) => this._user.set(user),
        error: (error: unknown) => {
          if (error instanceof HttpErrorResponse && error.status === 401) this.clearMe();
        },
      }),
    );
  }

  clearMe() {
    this._user.set(null);
  }

  updateCredits(amount: number) {
    this._user.update((u) => (u ? { ...u, profile: { ...u.profile, credits: amount } } : u));
  }

  /**
   * Creates users/{uid} on the backend (201), storing `username` as the player's display name
   * (shown on the leaderboard). Without a username the backend falls back to the token's name. A 409 means the profile already exists,
   * which is fine here, so it resolves with `null`; any other error is rethrown.
   */
  register(username?: string) {
    const body = username?.trim() ? { username: username.trim() } : {};
    return this.http
      .post<CurrentUser>(`${environment.apiUrl}/auth/register`, body)
      .pipe(
        catchError((error: unknown) =>
          error instanceof HttpErrorResponse && error.status === 409
            ? of(null)
            : throwError(() => error),
        ),
      );
  }
}
