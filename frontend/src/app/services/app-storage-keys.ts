export const FLASHCARD_STATE_STORAGE_KEY = 'flashcard_state';
export const FLASHCARD_BROWSER_PAGE_STORAGE_KEY = 'flashcard_browser_page';
export const LEARNING_VIEW_STORAGE_KEY = 'learning_section_view';
export const RESET_LEARNING_SESSION_EVENT = 'reset-learning-session';
export const GAME_SECTION_STATE_STORAGE_KEY = 'game_section_state';
export const BLACKJACK_ACTIVE_GAME_STORAGE_KEY = 'blackjack_active_game_id';
export const LEADERBOARD_STATE_STORAGE_KEY = 'leaderboard_state';
export const WORKSPACE_LAYOUT_STORAGE_KEY = 'workspace_panel_layout';

let activeInAppSession = false;

export function hasActiveInAppSession(): boolean {
  return activeInAppSession;
}

export function clearInAppSessionFlag(): void {
  activeInAppSession = false;
}

export function enableSilentSessionRecovery(): void {
  activeInAppSession = true;
}
