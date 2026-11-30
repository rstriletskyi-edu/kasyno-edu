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
| `current_user` | The caller's rank and value in this category, also when outside `entries`. `null` when the caller is not in the snapshot yet (e.g. registered after it was built). |
| `current_user.total_players` | Number of ranked players (every `users/{uid}` document, including players with `0`). |
| `updated_at` | When the snapshot was read from Firestore (UTC). Data can be up to the cache TTL old. |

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

## 5. Caching (backend)

To protect Firestore read quotas, both leaderboards are built from **one** projection query over `users` (`credits`, `display_name`, `stats.flashcards.correct`) and kept in memory on `app.state` (the backend runs a single Uvicorn worker).

- There is no background timer. Firestore is read on the first request after startup and then on the first request after the snapshot is older than `LEADERBOARD_CACHE_TTL_SECONDS` (default `300`, set in `backend/.env`).
- Concurrent requests during a refresh wait for a single Firestore read (`asyncio.Lock`).
- If a refresh fails while an older snapshot exists, the error is logged and the older snapshot is served; the next request retries.
- A restart clears the cache. With more than one worker or replica, each process would keep its own snapshot.

Changes in credits or flashcard results appear in the leaderboard after at most one TTL. A player's live balance stays available from `GET /api/auth/me`.
