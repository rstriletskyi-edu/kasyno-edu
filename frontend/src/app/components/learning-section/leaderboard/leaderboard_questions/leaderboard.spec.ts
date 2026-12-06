import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Leaderboard_Questions } from './leaderboard_questions';

describe('Leaderboard_Questions', () => {
  let component: Leaderboard_Questions;
  let fixture: ComponentFixture<Leaderboard_Questions>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Leaderboard_Questions],
    }).compileComponents();

    fixture = TestBed.createComponent(Leaderboard_Questions);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
