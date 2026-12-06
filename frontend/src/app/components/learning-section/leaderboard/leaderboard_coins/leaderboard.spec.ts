import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Leaderboard_Coins } from './leaderboard_coins';

describe('Leaderboard_Coins', () => {
  let component: Leaderboard_Coins;
  let fixture: ComponentFixture<Leaderboard_Coins>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Leaderboard_Coins],
    }).compileComponents();

    fixture = TestBed.createComponent(Leaderboard_Coins);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
