# honglinwei-arcade-api

Hono + MongoDB backend for my arcade, written in TypeScript. All data goes through one GraphQL endpoint, `/graphql` ([GraphQL Yoga](https://the-guild.dev/graphql/yoga-server)). Only two servers call it: the SvelteKit server, with the user's session token, and the realtime service, with a service secret. The browser never calls it.

## Run locally

You need Node 22.18+ and MongoDB, either local (`docker run -d -p 27017:27017 mongo:8`) or Atlas.

Create a `.env` file in the repo root. Make each secret with `openssl rand -hex 32`:

```sh
MONGODB_URI=mongodb://localhost:27017
TICKET_SECRET=long-random-string
SERVICE_SECRET=different-long-random-string
```

```sh
npm install
npm run dev     # http://localhost:3000, GraphiQL at /graphql
npm run check   # tsc --noEmit
```

| Variable | Default | |
| --- | --- | --- |
| `MONGODB_URI` | `mongodb://localhost:27017` | Uses the `arcade` database. |
| `TICKET_SECRET` | required | Signs socket tickets. Same value as the realtime service. |
| `SERVICE_SECRET` | required | Proves a call comes from the realtime service. Same value as the realtime service, but different from `TICKET_SECRET`. |
| `NODE_ENV` | | Set to `production` on Render. Turns off GraphiQL and introspection. |
| `PORT` | `3000` | Set by Render. |

`npm run dev` reads `.env`, but `npm start` doesn't, so on Render set the variables in the dashboard.

**Render:** Web Service. Build `npm install`, start `npm start`, health check `/`.

## GraphQL

Reads are queries and changes are mutations. "Logged in" means sending `Authorization: Bearer <token>` (otherwise 401). "Service only" means sending `X-Service-Secret` (otherwise 403).

- **Auth:** `signup`, `login`, `logout`, `me`
- **Battleship** (replaces the Project 3 REST routes): `battleshipGames`, `battleshipGame`, `createBattleshipGame`, `joinBattleshipGame`, `fireShot`
- **Liar's Dice:** `liarsDiceGames`, `liarsDiceGame`, `createLiarsDiceGame`, `joinLiarsDiceGame` (409 once the game has started or is full)
- **Other:** `ticket`, `highScores`, `chatMessages`
- **Service only:** `startLiarsDiceGame`, `finishLiarsDiceGame` (safe to retry), `endInterruptedLiarsDiceGames`, `postChatMessage`

Errors: `message` is written for the user, and `extensions.status` uses HTTP codes (400, 401, 403, 404, 409). Unexpected errors only show `Unexpected error.` The schema is in the `*TypeDefs` strings in `src/`.

## Tickets and spectators

The browser opens a socket, then gets a ticket from SvelteKit's `POST /ticket`, which calls `mutation { ticket }` with the session token. A ticket is `{ user, expiresAt }`, signed with HMAC-SHA256 using `TICKET_SECRET`, and lasts 30 seconds. The realtime service checks it with the same secret. Logged-out visitors get a ticket with `user: null`, which can only watch.

## No secrets from games in progress

- **Battleship:** you see your own board in full, but only shots and sunk ships on the opponent's board. Non-players can't see a game in progress (401 or 403). Finished games show both boards.
- **Liar's Dice:** dice of a running game only exist in the realtime service's memory, never in the API.
- No type includes password hashes, sessions or other users' emails.

### Stopping attackers from digging with GraphQL

- Access checks happen in the resolvers, and secret data isn't a field on any type, so no query can reach it.
- Introspection and GraphiQL are off in production. GraphQL Armor could also hide the field suggestions in error messages.
- The schema has no cycles, so queries can't nest deeply. Lists are capped (high scores 50, chat 100, other people's games in the lobby 20), and batching is off.
- Aliases could pack many `login` guesses into one request. bcrypt makes each guess slow, and rate limiting plus a root-field limit would stop it.
- Only my two servers call the API, so persisted queries (an allowlist of their operations) could reject everything else.

## N+1

No nested field runs its own query. Players, boards and reveals are stored inside each game document, so every list is one `find`. Measured on test data:

| Operation | Items | DB calls |
| --- | --- | --- |
| `liarsDiceGames` with players and reveals | 22 games | 3 (4 logged in) |
| `battleshipGames` | 3 lists | 2 (3 logged in) |
| `liarsDiceGame(id)` | 1 game, 6 players | 1 |
| `highScores(limit: 50)` | 5 players | 1 |
| `chatMessages(limit: 100)` | 6 messages | 1 |

A logged-in request adds 2 calls for the session check. The counts don't grow as the data grows. If live user data were ever needed, a DataLoader would batch it into one `$in` query.

## Data

`users` (unique email, bcrypt hash, and the username is the part of the email before `@`), `sessions` (SHA-256 of the token, 7-day TTL), `games` (Battleship), `liarsDiceGames`, `chatMessages`, `counters` (short game ids).