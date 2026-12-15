import { DatePipe } from '@angular/common';
import { Component, computed, inject, viewChild } from '@angular/core';
import { GameSection } from '../game-section/game-section';
import { LearningSection } from '../learning-section/learning-section';
import { LeaderboardControlsService } from '../learning-section/leaderboard/leaderboard-controls.service';

@Component({
  imports: [DatePipe, GameSection, LearningSection],
  selector: 'homepage',
  styleUrl: './homepage.css',
  templateUrl: './homepage.html',
})
export class Homepage {
  private readonly gameSection = viewChild(GameSection);
  private readonly learningSection = viewChild(LearningSection);
  protected readonly leaderboardControls = inject(LeaderboardControlsService);

  readonly isLeaderboardOpen = computed(
    () =>
      this.learningSection()?.activeView() === 'leaderboard' ||
      this.gameSection()?.activeView() === 'leaderboard-coins',
  );

  openBothLeaderboards(): void {
    this.gameSection()?.openLeaderboard();
  }

  returnBothToMenu(): void {
    this.leaderboardControls.reset();
    this.gameSection()?.returnToMenu();
    if (this.learningSection()?.activeView() === 'leaderboard') {
      this.learningSection()?.goBackToMenu();
    }
  }
}
