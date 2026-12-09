import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { CurrentUser, CurrentUserService } from '../../services/current-user.service';
import {
  GAME_SECTION_STATE_STORAGE_KEY,
  GameSection,
} from './game-section';

const MOCK_USER: CurrentUser = {
  uid: 'user-123',
  email: 'player@example.com',
  email_verified: true,
  display_name: 'Player',
  profile: { created_at: '2026-01-01T00:00:00Z', credits: 100 },
};

describe('GameSection', () => {
  let component: GameSection;
  let fixture: ComponentFixture<GameSection>;
  let isSignedIn: ReturnType<typeof signal<boolean>>;
  let usersServiceMock: {
    isSignedIn: ReturnType<typeof signal<boolean>>;
    getMe: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    localStorage.clear();
    isSignedIn = signal(false);
    usersServiceMock = {
      isSignedIn,
      getMe: vi
        .fn()
        .mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 }))),
    };

    await TestBed.configureTestingModule({
      imports: [GameSection],
      providers: [{ provide: CurrentUserService, useValue: usersServiceMock }],
    }).compileComponents();

    fixture = TestBed.createComponent(GameSection);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('should create and render single game selector above game-window without Play button', () => {
    expect(component).toBeTruthy();

    expect(fixture.nativeElement.querySelector('.play-button')).toBeNull();

    const selectors = fixture.nativeElement.querySelectorAll('.dropdown-wrapper');
    const gameWindow = fixture.nativeElement.querySelector('game-window');

    expect(selectors.length).toBe(1);
    expect(gameWindow).toBeTruthy();
    expect(
      selectors[0].compareDocumentPosition(gameWindow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('should block game loading and display error below selector when user is unauthenticated', async () => {
    component.selectGame({ id: 'slots', name: 'Sloty', icon: '🎰' });
    fixture.detectChanges();
    await fixture.whenStable();

    const selector = fixture.nativeElement.querySelector('.dropdown-wrapper') as HTMLElement;
    const errorBanner = fixture.nativeElement.querySelector('.error-banner') as HTMLElement;
    const gameWindow = fixture.nativeElement.querySelector('game-window') as HTMLElement;

    expect(errorBanner).toBeTruthy();
    expect(errorBanner.textContent).toContain('Użytkownik niezalogowany');
    expect(
      selector.compareDocumentPosition(errorBanner) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      errorBanner.compareDocumentPosition(gameWindow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(gameWindow.textContent).toContain('Wybierz grę i rozpocznij rozgrywkę');
  });

  it('should load selected game when user is already signed in', async () => {
    isSignedIn.set(true);

    component.selectGame({ id: 'slots', name: 'Sloty', icon: '🎰' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(usersServiceMock.getMe).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.error-banner')).toBeNull();
    expect(fixture.nativeElement.querySelector('.dropdown-toggle')?.textContent).toContain('Sloty');
  });

  it('should fall back to getMe and load selected game when user state was not populated yet', async () => {
    usersServiceMock.getMe.mockReturnValue(of(MOCK_USER));

    component.selectGame({ id: 'slots', name: 'Sloty', icon: '🎰' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(usersServiceMock.getMe).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.querySelector('.error-banner')).toBeNull();
    expect(fixture.nativeElement.querySelector('.dropdown-toggle')?.textContent).toContain('Sloty');
  });

  it('should restore saved selected game from localStorage on init when authenticated', async () => {
    localStorage.setItem(
      GAME_SECTION_STATE_STORAGE_KEY,
      JSON.stringify({ activeView: 'menu', selectedGameId: 'roulette' }),
    );
    isSignedIn.set(true);

    const restoredFixture = TestBed.createComponent(GameSection);
    restoredFixture.detectChanges();
    await restoredFixture.whenStable();
    restoredFixture.detectChanges();

    expect(restoredFixture.nativeElement.querySelector('.dropdown-toggle')?.textContent).toContain(
      'Ruletka',
    );
  });

  it('should silently clear saved game on init when user is unauthenticated', async () => {
    localStorage.setItem(
      GAME_SECTION_STATE_STORAGE_KEY,
      JSON.stringify({ activeView: 'menu', selectedGameId: 'roulette' }),
    );
    isSignedIn.set(false);

    const restoredFixture = TestBed.createComponent(GameSection);
    restoredFixture.detectChanges();
    await restoredFixture.whenStable();
    restoredFixture.detectChanges();

    expect(restoredFixture.nativeElement.querySelector('.error-banner')).toBeNull();
    expect(localStorage.getItem(GAME_SECTION_STATE_STORAGE_KEY)).toBeNull();
  });

  it('should restore saved leaderboard view from localStorage on init', async () => {
    localStorage.setItem(
      GAME_SECTION_STATE_STORAGE_KEY,
      JSON.stringify({ activeView: 'leaderboard-coins', selectedGameId: null }),
    );

    const restoredFixture = TestBed.createComponent(GameSection);
    restoredFixture.detectChanges();
    await restoredFixture.whenStable();

    expect(restoredFixture.nativeElement.querySelector('leaderboard-coins')).toBeTruthy();
  });
});
