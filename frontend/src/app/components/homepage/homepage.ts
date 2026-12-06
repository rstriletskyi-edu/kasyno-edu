import { Component, signal, output } from '@angular/core';
import { GameSection } from '../game-section/game-section';
import { LearningSection } from '../learning-section/learning-section';
@Component({
  imports: [GameSection, LearningSection],
  selector: 'homepage',
  styleUrl: './homepage.css',
  templateUrl: './homepage.html',
})
export class Homepage {
  readonly resetGameView = signal(false);
  readonly openGameLeaderboard = signal(false);

  returnBothToMenu(): void {
    this.resetGameView.update((value) => !value);
  }
  openBothLeaderboards(): void {
    this.openGameLeaderboard.update((value) => !value);
  }
}
