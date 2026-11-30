import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { FirebaseAuthService } from '../../services/firebase-auth.service';
import { GameSection } from './game-section';

describe('GameSection', () => {
  let component: GameSection;
  let fixture: ComponentFixture<GameSection>;
  let authServiceMock: {
    isConfigured: boolean;
    getCurrentUser: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    authServiceMock = {
      isConfigured: true,
      getCurrentUser: vi.fn().mockResolvedValue(null),
    };

    await TestBed.configureTestingModule({
      imports: [GameSection],
      providers: [{ provide: FirebaseAuthService, useValue: authServiceMock }],
    }).compileComponents();

    fixture = TestBed.createComponent(GameSection);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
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
    await component.selectGame({ id: 'slots', name: 'Sloty', icon: '🎰' });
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

  it('should load selected game when user is authenticated', async () => {
    authServiceMock.getCurrentUser.mockResolvedValue({ uid: 'user-123' });

    await component.selectGame({ id: 'slots', name: 'Sloty', icon: '🎰' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.error-banner')).toBeNull();
    expect(fixture.nativeElement.querySelector('.dropdown-toggle')?.textContent).toContain('Sloty');
  });
});
