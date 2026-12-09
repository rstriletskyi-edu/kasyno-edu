import { Component, ViewChild } from '@angular/core';
import { GameSection } from '../game-section/game-section';
import { LearningSection } from '../learning-section/learning-section';
@Component({
  imports: [GameSection, LearningSection],
  selector: 'homepage',
  styleUrl: './homepage.css',
  templateUrl: './homepage.html',
})
export class Homepage {
  @ViewChild(GameSection) gameSection!: GameSection;
  @ViewChild(LearningSection) learningSection?: LearningSection;

  openBothLeaderboards(): void {
    this.gameSection.openLeaderboard();
  }

  returnBothToMenu(): void {
    this.gameSection.returnToMenu();
    if (this.learningSection && this.learningSection.activeView() === 'leaderboard') {
      this.learningSection.goBackToMenu();
    }
  }
}
