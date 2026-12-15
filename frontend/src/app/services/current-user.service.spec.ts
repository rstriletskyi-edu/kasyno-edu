import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { environment } from '../../environments/environment';
import { CurrentUserService } from './current-user.service';

describe('CurrentUserService.register', () => {
  let service: CurrentUserService;
  let http: HttpTestingController;
  const url = `${environment.apiUrl}/auth/register`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(CurrentUserService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('returns the created profile on 201', async () => {
    const result = firstValueFrom(service.register());
    http.expectOne(url).flush({ uid: 'u1' }, { status: 201, statusText: 'Created' });
    expect(await result).toEqual({ uid: 'u1' });
  });

  it('sends the trimmed username in the body, or an empty body without one', async () => {
    const withName = firstValueFrom(service.register('  LuckyAce '));
    const named = http.expectOne(url);
    expect(named.request.body).toEqual({ username: 'LuckyAce' });
    named.flush({ uid: 'u1' }, { status: 201, statusText: 'Created' });
    await withName;

    const withoutName = firstValueFrom(service.register());
    const anonymous = http.expectOne(url);
    expect(anonymous.request.body).toEqual({});
    anonymous.flush({ uid: 'u1' }, { status: 201, statusText: 'Created' });
    await withoutName;
  });

  it('treats 409 (profile already exists) as success', async () => {
    const result = firstValueFrom(service.register());
    http.expectOne(url).flush({ detail: 'exists' }, { status: 409, statusText: 'Conflict' });
    expect(await result).toBeNull();
  });

  it('rethrows other errors', async () => {
    const result = firstValueFrom(service.register());
    http.expectOne(url).flush({ detail: 'down' }, { status: 503, statusText: 'Unavailable' });
    await expect(result).rejects.toMatchObject({ status: 503 });
  });
});

describe('CurrentUserService state', () => {
  let service: CurrentUserService;
  let http: HttpTestingController;
  const meUrl = `${environment.apiUrl}/auth/me`;
  const mockUser = {
    uid: 'u1',
    email: 'user@example.com',
    email_verified: true,
    display_name: 'Player',
    profile: { created_at: '2026-01-01T00:00:00Z', credits: 150 },
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(CurrentUserService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('starts signed out with 0 credits', () => {
    expect(service.isSignedIn()).toBe(false);
    expect(service.credits()).toBe(0);
    expect(service.user()).toBeNull();
  });

  it('populates user state on getMe, updates credits immutably, and resets on clearMe', async () => {
    const result = firstValueFrom(service.getMe());
    http.expectOne(meUrl).flush(mockUser);
    await result;

    expect(service.isSignedIn()).toBe(true);
    expect(service.credits()).toBe(150);

    service.updateCredits(240);
    expect(service.credits()).toBe(240);
    expect(service.isSignedIn()).toBe(true);

    service.clearMe();
    expect(service.isSignedIn()).toBe(false);
    expect(service.credits()).toBe(0);
    expect(service.user()).toBeNull();
  });

  it('clears user state when getMe returns 401', async () => {
    const initial = firstValueFrom(service.getMe());
    http.expectOne(meUrl).flush(mockUser);
    await initial;
    expect(service.isSignedIn()).toBe(true);

    const expired = firstValueFrom(service.getMe());
    http
      .expectOne(meUrl)
      .flush({ detail: 'Unauthorized' }, { status: 401, statusText: 'Unauthorized' });
    await expect(expired).rejects.toMatchObject({ status: 401 });

    expect(service.isSignedIn()).toBe(false);
    expect(service.credits()).toBe(0);
  });
});
