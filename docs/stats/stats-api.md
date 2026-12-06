# User Statistics API

Guide for frontend developers integrating the **User Statistics** view (`Konto` / Dashboard) with the FastAPI backend.
The API base URL is `http://localhost:8000/api` (configured in Angular as `environment.apiUrl`). Interactive OpenAPI docs are available at `http://localhost:8000/docs`.

---

## 1. Overview & Authentication

User learning and minigame statistics are **server-authoritative** and stored in Firestore on the user's profile document (`users/{uid}`), updated atomically inside backend transactions whenever an activity completes.

- The stats endpoint (`GET /api/users/me/stats`) is kept separate from `GET /api/auth/me` so frequent credit balance refreshes remain lightweight and existing auth contracts stay unchanged.
- Requires a verified Firebase user (`Authorization: Bearer <Firebase-ID-token>`, attached automatically in Angular by `authInterceptor`).
- Sets `Cache-Control: no-store` on every response.
- Legacy `users/{uid}` documents created without a `stats` field are handled cleanly and return zeroed counters without validation errors.

---

## 2. Endpoint (`GET /api/users/me/stats`)

| Method & Path | Status | Purpose |
| --- | --- | --- |
| `GET /api/users/me/stats` | `200` | Fetch the authenticated user's flashcard learning and minigame statistics (per-game and aggregated). |

Takes no query parameters and no request body.

### Response Schema (`UserStatsResponse`)

| Field | Type | Meaning |
| --- | --- | --- |
| `flashcards` | `FlashcardStatsResponse` | Learning statistics accumulated from evaluated flashcard answers. |
| `games` | `GamesStatsResponse` | Per-game statistics (`ruleta`, `slots`, `blackjack`) and aggregated totals across all minigames. |

#### `FlashcardStatsResponse`

| Field | Type | Meaning |
| --- | --- | --- |
| `answered` | integer | Total number of evaluated flashcards (includes `0`-credit / incorrect answers). |
| `correct` | integer | Number of answers graded with `verdict = "correct"`. |
| `partial` | integer | Number of answers graded with `verdict = "partial"`. |
| `incorrect` | integer | Number of answers graded with `verdict = "incorrect"`. |
| `total_score_sum` | integer | Cumulative sum of `score` (`0`–`100`) across all evaluated flashcards. |
| `credits_earned` | integer | Total credits awarded from flashcard evaluations. |
| `average_score` | number | Derived average score (`round(total_score_sum / answered, 2)`), or `0.0` when `answered == 0`. |
| `accuracy_rate` | number | Derived strict accuracy percentage (`round((correct / answered) * 100, 2)`), or `0.0` when `answered == 0`. |

#### `SingleGameStatsResponse` (`games.ruleta`, `games.slots`, `games.blackjack`)

| Field | Type | Meaning |
| --- | --- | --- |
| `rounds_played` | integer | Total finished rounds for this game. |
| `games_won` | integer | Number of rounds where `payout > bet`. |
| `total_wagered` | integer | Sum of credits wagered in this game. |
| `total_payout` | integer | Sum of gross payouts returned in this game. |
| `net_credits` | integer | Net credit profit/loss (`total_payout - total_wagered`). Can be negative. |
| `biggest_bet` | integer | Largest single-round bet placed in this game. |
| `biggest_win` | integer | Largest single-round win in this game (see game-specific rules below). |

**Per-game calculation rules:**
- **Ruleta (`ruleta`):** `bet` is `total_bet` across all chips placed on a spin; `biggest_win` is the largest **net profit** `max(0, payout - bet)`.
- **Slots (`slots`):** `biggest_win` is the largest **gross payout** (`payout`).
- **Blackjack (`blackjack`):** `bet` is the final settled `bet_amount` (including the doubled wager on `POST /double`); `biggest_win` is the largest **net profit** `max(0, payout - bet)`. A `push` (`payout == bet`) does **not** increment `games_won` or `biggest_win`.

#### `GamesStatsResponse` (Aggregate Summary Fields)

| Field | Type | Meaning |
| --- | --- | --- |
| `ruleta` | `SingleGameStatsResponse` | Breakdown for European Roulette. |
| `slots` | `SingleGameStatsResponse` | Breakdown for Classic 3x1 Slots. |
| `blackjack` | `SingleGameStatsResponse` | Breakdown for Classic Blackjack. |
| `games_played` | integer | Sum of `rounds_played` across all games. |
| `games_won` | integer | Sum of `games_won` across all games. |
| `total_wagered` | integer | Sum of `total_wagered` across all games. |
| `total_payout` | integer | Sum of `total_payout` across all games. |
| `net_game_profit` | integer | Sum of `net_credits` across all games. Can be negative. |
| `biggest_bet` | integer | Maximum `biggest_bet` across all games. |
| `biggest_win` | integer | Maximum `biggest_win` across all games. |

#### Example 1 — Active Player (`200 OK`)

```json
{
  "flashcards": {
    "answered": 4,
    "correct": 2,
    "partial": 1,
    "incorrect": 1,
    "total_score_sum": 295,
    "credits_earned": 25,
    "average_score": 73.75,
    "accuracy_rate": 50.0
  },
  "games": {
    "ruleta": {
      "rounds_played": 3,
      "games_won": 1,
      "total_wagered": 100,
      "total_payout": 60,
      "net_credits": -40,
      "biggest_bet": 50,
      "biggest_win": 40
    },
    "slots": {
      "rounds_played": 2,
      "games_won": 1,
      "total_wagered": 30,
      "total_payout": 150,
      "net_credits": 120,
      "biggest_bet": 20,
      "biggest_win": 150
    },
    "blackjack": {
      "rounds_played": 1,
      "games_won": 0,
      "total_wagered": 40,
      "total_payout": 0,
      "net_credits": -40,
      "biggest_bet": 40,
      "biggest_win": 0
    },
    "games_played": 6,
    "games_won": 2,
    "total_wagered": 170,
    "total_payout": 210,
    "net_game_profit": 40,
    "biggest_bet": 50,
    "biggest_win": 150
  }
}
```

#### Example 2 — New or Legacy Account (`200 OK`, Zero Activity)

```json
{
  "flashcards": {
    "answered": 0,
    "correct": 0,
    "partial": 0,
    "incorrect": 0,
    "total_score_sum": 0,
    "credits_earned": 0,
    "average_score": 0.0,
    "accuracy_rate": 0.0
  },
  "games": {
    "ruleta": {
      "rounds_played": 0,
      "games_won": 0,
      "total_wagered": 0,
      "total_payout": 0,
      "net_credits": 0,
      "biggest_bet": 0,
      "biggest_win": 0
    },
    "slots": {
      "rounds_played": 0,
      "games_won": 0,
      "total_wagered": 0,
      "total_payout": 0,
      "net_credits": 0,
      "biggest_bet": 0,
      "biggest_win": 0
    },
    "blackjack": {
      "rounds_played": 0,
      "games_won": 0,
      "total_wagered": 0,
      "total_payout": 0,
      "net_credits": 0,
      "biggest_bet": 0,
      "biggest_win": 0
    },
    "games_played": 0,
    "games_won": 0,
    "total_wagered": 0,
    "total_payout": 0,
    "net_game_profit": 0,
    "biggest_bet": 0,
    "biggest_win": 0
  }
}
```

---

## 3. Error Responses

| HTTP Status | Example `detail` | Cause & Frontend Handling |
| --- | --- | --- |
| `401` | `"Authentication required or credentials invalid"` | Missing, invalid, expired, or revoked Bearer token (`WWW-Authenticate: Bearer`), or unsafe UID. |
| `403` | `"Email verification required"` | Token valid, email unverified. |
| `503` | `"User profile service unavailable"` / `"Authentication service unavailable"` | Missing `users/{uid}` profile, Firestore/Firebase outage, or Firebase Admin SDK uninitialized. |

---

## 4. How Statistics Are Recorded & Firestore Schema

Statistics are stored as nested maps on `users/{uid}` (not in a subcollection) and updated atomically inside existing Firestore transactions via dotted paths (`stats.flashcards` and `stats.games.<game>`):

```json
{
  "created_at": "<SERVER_TIMESTAMP>",
  "credits": 200,
  "display_name": "Learner",
  "stats": {
    "flashcards": {
      "answered": 4,
      "correct": 2,
      "partial": 1,
      "incorrect": 1,
      "total_score_sum": 295,
      "credits_earned": 25
    },
    "games": {
      "ruleta": {
        "rounds_played": 3,
        "games_won": 1,
        "total_wagered": 100,
        "total_payout": 60,
        "net_credits": -40,
        "biggest_bet": 50,
        "biggest_win": 40
      },
      "slots": {
        "rounds_played": 2,
        "games_won": 1,
        "total_wagered": 30,
        "total_payout": 150,
        "net_credits": 120,
        "biggest_bet": 20,
        "biggest_win": 150
      },
      "blackjack": {
        "rounds_played": 1,
        "games_won": 0,
        "total_wagered": 40,
        "total_payout": 0,
        "net_credits": -40,
        "biggest_bet": 40,
        "biggest_win": 0
      }
    }
  }
}
```

### Backend Triggers

| Activity | Backend Method | Behavior |
| --- | --- | --- |
| **Flashcards** | `EvaluationService.evaluate` → `UserService.record_flashcard_evaluation` | Always updates `stats.flashcards` (even when `credits_received == 0`); logs a credit transaction only when `credits_received > 0`. |
| **Ruleta** | `RuletaService.spin` → `UserService.settle_game_wager(..., game="ruleta")` | Updates `stats.games.ruleta` atomically in the wager/payout transaction using `total_bet`. |
| **Slots** | `SlotsService.spin` → `UserService.settle_game_wager(..., game="slots")` | Updates `stats.games.slots` atomically in the wager/payout transaction (`biggest_win` tracks gross `payout`). |
| **Blackjack** | `BlackjackService` (`start`, `hit`, `stand`, `double_down`, `exit_game`) | Records `stats.games.blackjack` only when a round reaches `finished`: natural Blackjack (`settle_game_wager`), dealer turn with `payout > 0` (`credit_game_payout`), dealer win with `payout == 0` / `hit` bust / `double_down` bust / `exit_game` forfeit (`record_game_result`). Rounds still `in_progress` are not counted. |
| **Display Name Sync** | `UserService.register_user` / `UserService.get_current_user` | Persists normalized non-empty `display_name` on `users/{uid}` on registration and performs best-effort backfill on profile read if absent (without changing `GET /api/auth/me` output). |

---

## 5. Angular Integration Example

```typescript
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

export interface FlashcardStatsResponse {
  answered: number;
  correct: number;
  partial: number;
  incorrect: number;
  total_score_sum: number;
  credits_earned: number;
  average_score: number;
  accuracy_rate: number;
}

export interface SingleGameStatsResponse {
  rounds_played: number;
  games_won: number;
  total_wagered: number;
  total_payout: number;
  net_credits: number;
  biggest_bet: number;
  biggest_win: number;
}

export interface GamesStatsResponse {
  ruleta: SingleGameStatsResponse;
  slots: SingleGameStatsResponse;
  blackjack: SingleGameStatsResponse;
  games_played: number;
  games_won: number;
  total_wagered: number;
  total_payout: number;
  net_game_profit: number;
  biggest_bet: number;
  biggest_win: number;
}

export interface UserStatsResponse {
  flashcards: FlashcardStatsResponse;
  games: GamesStatsResponse;
}

@Injectable({ providedIn: 'root' })
export class UserStatsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/users`;

  getMyStats(): Observable<UserStatsResponse> {
    return this.http.get<UserStatsResponse>(`${this.baseUrl}/me/stats`);
  }
}
```

### Frontend UI Recommendations

1. **Render backend values directly:** Display `average_score`, `accuracy_rate`, `net_credits`, and `net_game_profit` as returned by the backend without recalculating them in Angular.
2. **Handle all view states:** Provide a loading indicator, a clean zero-activity empty state (`answered === 0 && games_played === 0`), and an error state with a retry button.
3. **Expect negative net values:** Format `net_credits` and `net_game_profit` with explicit sign/color styling because players can have negative net results.
