# Leaderboards (`Tabela liderów`) API

Guide for frontend developers integrating the `Żetony` (Credits) and `Fiszki` (Questions) leaderboards (#99, #104) with the FastAPI backend.
The API base URL is `http://localhost:8000/api` (configured in Angular as `environment.apiUrl`). Interactive OpenAPI docs are available at `http://localhost:8000/docs`.

---

## 1. Overview & Authentication

- `GET /api/leaderboards/{category}` returns the top players for one category and the caller's own position, even when the caller is outside the top list.
- `category` is `credits` (ranked by `users/{uid}.credits`) or `questions` (ranked by `users/{uid}.stats.flashcards.correct`, the number of correctly answered flashcards).
- Requires a verified Firebase user. The ID token is attached automatically in Angular by `authInterceptor`.

```http
GET /api/leaderboards/credits?limit=10 HTTP/1.1
Authorization: Bearer <Firebase-ID-token>
Accept: application/json
```

Responses include `Cache-Control: no-store`, because the body contains the caller's own rank.

---

## 2. Request

| Parameter | In | Type | Default | Rules |
|---|---|---|---|---|
| `category` | path | `credits` \| `questions` | — | Case-sensitive; anything else returns `422` |
| `limit` | query | integer | `10` | `1`–`100`; otherwise `422` |

The player is always identified from the token. Query parameters such as `uid` are ignored.

---

## 3. Response `200 OK`

```json
{
  "category": "credits",
  "entries": [
    { "rank": 1, "display_name": "Bartek", "value": 900, "is_current_user": false },
    { "rank": 2, "display_name": "Anna", "value": 500, "is_current_user": true }
  ],
  "current_user": { "rank": 2, "display_name": "Anna", "value": 500, "total_players": 4 },
  "updated_at": "2026-11-30T12:00:00Z"
}
```

| Field | Meaning |
|---|---|
| `entries` | Top `limit` players, highest `value` first. The caller's row (if present) has `is_current_user: true`. |
| `current_user` | The caller's rank and value in this category, also when outside `entries`. `null` when the caller has no `users/{uid}` profile in the leaderboard (e.g. a profile created outside the backend since the last full read). |
| `current_user.total_players` | Number of ranked players (every `users/{uid}` document, including players with `0`). |
| `updated_at` | When all users were last read from Firestore (UTC). Live updates after games and flashcards do not change it. |

Ranking rules:

- Ranks are sequential (`1, 2, 3, …`). Players with equal values are ordered by an internal, stable tie-breaker, so the order does not change between requests.
- A missing `display_name` is shown as `"Gracz"`. Missing or malformed counters count as `0`.
- Entries never contain emails, UIDs or any other profile data.

---

## 4. Errors

| Status | When |
|---|---|
| `401` | Missing or invalid Firebase ID token |
| `403` | Email not verified (`{"detail": "Email verification required"}`) |
| `422` | Unknown `category` or `limit` outside `1`–`100` |
| `503` | No snapshot yet and Firestore is unavailable (`{"detail": "Leaderboard temporarily unavailable"}`) |

---

## 5. Live updates & caching (backend)

Both leaderboards are kept in memory on `app.state` (the backend runs a single Uvicorn worker).

- **Live updates.** After every successful Firestore write, `UserService` pushes the player's new values to the leaderboard: Roulette, Slots and Blackjack (bet and payout), flashcard evaluation (`credits` and `correct`), registration (new player with `0`) and the `display_name` backfill. Rankings change immediately, in both directions (a lost bet moves the player down), without reading Firestore.
- **Safety-net full read.** All users are read with one projection query (`credits`, `display_name`, `stats.flashcards.correct`) on the first request after startup and then on the first request after `LEADERBOARD_CACHE_TTL_SECONDS` (default `3600`). There is no background timer. Each full read logs `Leaderboard refreshed from Firestore: N players`.
- Changes made outside the backend (e.g. by hand in the Firebase console) appear after the next full read.
- Concurrent requests during a full read wait for a single Firestore read (`asyncio.Lock`); changes that arrive during the read are replayed onto the new snapshot. A `threading.Lock` protects the snapshot, because `UserService` runs in FastAPI's thread pool.
- If a full read fails while an older snapshot exists, the error is logged and the older snapshot is served; the next request retries.
- A restart clears the memory. With more than one worker or replica, each process would only see its own writes live.
