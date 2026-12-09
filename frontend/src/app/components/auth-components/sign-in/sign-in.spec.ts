import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { CurrentUserService } from '../../../services/current-user.service';
import { FirebaseAuthService } from '../../../services/firebase-auth.service';
import { SignIn } from './sign-in';

describe('SignIn', () => {
  let component: SignIn;
  let fixture: ComponentFixture<SignIn>;
  const auth = {
    signIn: vi.fn(),
    signInWithGoogle: vi.fn(),
    signInWithFacebook: vi.fn(),
    signOut: vi.fn(),
  };
  const users = {
    getMe: vi.fn(),
    clearMe: vi.fn(),
    register: vi.fn(),
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    auth.signIn.mockResolvedValue({ uid: 'u1', emailVerified: true });
    auth.signInWithGoogle.mockResolvedValue({ uid: 'u1', emailVerified: true });
    auth.signInWithFacebook.mockResolvedValue({ uid: 'u1', emailVerified: true });
    users.getMe.mockReturnValue(of({ uid: 'u1', email_verified: true, profile: { credits: 0 } }));
    users.register.mockReturnValue(of({}));

    await TestBed.configureTestingModule({
      imports: [SignIn],
      providers: [
        provideRouter([]),
        { provide: FirebaseAuthService, useValue: auth },
        { provide: CurrentUserService, useValue: users },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SignIn);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  async function typeEmail(value: string): Promise<void> {
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input[name="email"]');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  }

  const emailError = () =>
    (fixture.nativeElement as HTMLElement).querySelector('label span.error')?.textContent ?? '';

  it('shows an e-mail error while typing an address without @', async () => {
    await typeEmail('userexample.com');
    expect(emailError()).toContain('Podaj prawidłowy adres e-mail');
  });

  it('shows an e-mail error for a domain without a TLD', async () => {
    await typeEmail('user@localhost');
    expect(emailError()).toContain('Podaj prawidłowy adres e-mail');
  });

  it('hides the error and enables nothing extra for a valid address', async () => {
    await typeEmail('user@example.com');
    expect(emailError()).toBe('');
  });

  it('navigates to /home after verified sign-in', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    component.email = 'user@example.com';
    component.password = 'secret1';

    await component.submit();

    expect(navigate).toHaveBeenCalledWith(['/home']);
  });
});
