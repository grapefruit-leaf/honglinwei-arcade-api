# honglinwei-arcade-api

The backend for the multiplayer games on my arcade site, built with [Hono](https://hono.dev) on Node and MongoDB. All of
its data goes through one GraphQL endpoint, `/graphql`, served by [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server).
The game rules (Battleship shots and fleets, Liar's Dice bids and challenges) and the message types the services share
come from [`@honglinwei/arcade-core`](https://www.npmjs.com/package/@honglinwei/arcade-core), so the frontend, this API and
the realtime service all use the same logic and agree on the same shapes.

Two services call this API, and the browser never does:

- the SvelteKit server of [honglinwei-arcade](https://github.com/grapefruit-leaf/honglinwei-arcade), for every page and
  form, with the user's session token;
- [honglinwei-arcade-realtime](https://github.com/grapefruit-leaf/honglinwei-arcade-realtime), the WebSocket service that
  runs live Liar's Dice rooms and the chat, with a service secret.

## Run locally

Needs Node 22.18 or later (the TypeScript source runs directly) and MongoDB: a local server (for example
`docker run -d -p 27017:27017 mongo:8`) or a free Atlas cluster.

```sh
npm install
cp .env.example .env   # then put two long random strings in it, e.g. from `openssl rand -hex 32`
npm run dev            # http://localhost:3000, GraphiQL at http://localhost:3000/graphql
npm run check          # type-check with tsc --noEmit
```

The indexes are created on startup, and `GET /` returns `{ "name": "arcade-api", "status": "ok" }` as a health check.
`npm run dev` loads `.env` if there is one. On Render, set the variables in the dashboard instead.

| Variable | Default | |
| --- | --- | --- |
| `MONGODB_URI` | `mongodb://localhost:27017` | Connection string, for example an Atlas `mongodb+srv://` string. The data lives in the `arcade` database. |
| `TICKET_SECRET` | none, required | Signs the short-lived socket tickets. The realtime service needs the same value. |
| `SERVICE_SECRET` | none, required | What the realtime service sends to prove it's the realtime service. Must differ from `TICKET_SECRET`. |
| `NODE_ENV` | | Set to `production` on Render: it turns off GraphiQL and schema introspection. |
| `PORT` | `3000` | Render sets this for you. |

## Deploying on Render

Create a **Web Service** from this repo (Node runtime):

| Setting | Value |
| --- | --- |
| Build command | `npm install` |
| Start command | `npm start` |
| Health check path | `/` |
| Environment | `MONGODB_URI` (Atlas), `TICKET_SECRET`, `SERVICE_SECRET` (an Environment Group shared with the realtime service keeps both secrets in step), `NODE_ENV=production` |

With `NODE_ENV=production`, `npm install` skips the dev dependencies, which only type-check: Node runs the TypeScript
source directly. `engines` in `package.json` has an upper bound (`<25`) because Render resolves an open range such as
`>=22.18` to the newest Node release. On the free plan the API sleeps after 15 minutes without requests. The frontend
tells users it's waking up, and the realtime service keeps retrying its saves until it's back.

## Data

- `users`: `email` has a unique index and is stored in lower case. Passwords are hashed with bcrypt before they're stored
  and are never returned.
- `sessions`: a random 32-byte token is given to the client at login; only its SHA-256 hash is stored, as the `_id`, with
  an `expiresAt` 7 days out. A TTL index makes MongoDB delete expired sessions, and logging out deletes the document.
- `games` (Battleship): `players` and `boards` are arrays in seat order (seat 0 created the game), and `turn` and `winner`
  are seats (0 or 1). `version` goes up on every write, and a shot is only saved if the version is unchanged since the
  game was read, so two requests can't both land on the same turn.
- `liarsDiceGames`: `players` in seat order (join order), `status`, `winner` (a seat, or null) and `reveals`. The dice of
  a game in progress never reach the API: the realtime service holds them, and saves every challenge (`reveals`, which
  include everyone's dice) only when the game ends.
- `chatMessages`: every message, with the sender's id and username.
- `counters`: sequential ids, so game links stay short (`/games/liars-dice/12`).

## GraphQL

`POST /graphql` with `{ "query": "...", "variables": { ... } }`. Reads are queries and changes are mutations; every REST
endpoint of the last version has a counterpart:

| Before (REST) | Now (GraphQL) |
| --- | --- |
| `POST /api/auth/signup` | `mutation { signup(email, password) { id email username } }` |
| `POST /api/auth/login` | `mutation { login(email, password) { token user { ... } } }` |
| `POST /api/auth/logout` | `mutation { logout }` |
| `GET /api/auth/me` | `query { me { id email username } }` |
| `GET /api/games` | `query { battleshipGames { waiting mine finished } }` |
| `POST /api/games` | `mutation { createBattleshipGame(opponent: "human" \| "ai") { ... } }` |
| `GET /api/games/:id` | `query { battleshipGame(id) { ... } }` |
| `POST /api/games/:id/players` | `mutation { joinBattleshipGame(id) { ... } }` |
| `POST /api/games/:id/shots` | `mutation { fireShot(id, x, y) { shot { x y hit sunk } game { ... } } }` |

The Battleship resolvers keep the REST routes' rules and messages. Their arguments go through the same zod schemas, so
game ids are `ID`s that arrive as strings, the way they came in the URL, and `"abc"` still gets "Game ids are whole
numbers" with status 400. `me` still fails with 401 when no one is logged in.

New in this version:

| Operation | Who | What it does |
| --- | --- | --- |
| `query liarsDiceGames` | anyone | The Liar's Dice lobby: `waiting`, `mine`, `playing` and `finished` lists. |
| `query liarsDiceGame(id)` | anyone | One game: players, status, winner, and the challenges once it's over. |
| `mutation createLiarsDiceGame` | logged in | A new waiting game with you in seat 0. |
| `mutation joinLiarsDiceGame(id)` | logged in | Takes a seat, up to 6. **409** once the game has started, when it's full, or if you're in it. |
| `mutation ticket` | anyone | A ticket for the realtime service, valid 30 seconds (see below). |
| `query highScores(limit = 10)` | anyone | Players with the most Battleship and Liar's Dice wins, most first. The computer's wins don't count. |
| `query chatMessages(limit = 50)` | anyone | The latest chat messages, oldest first. |
| `mutation startLiarsDiceGame(id, playerIds)` | realtime service | Keeps the connected players, in seat order, and marks the game started. Needs at least 3. |
| `mutation finishLiarsDiceGame(id, winner, reveals)` | realtime service | Saves the result. Calling it again for a finished game changes nothing, so the service can retry safely. |
| `mutation endInterruptedLiarsDiceGames(keep)` | realtime service | Ends without a winner every running game but the ones in `keep`, for games whose realtime process crashed (their dice are gone). |
| `mutation postChatMessage(userId, text)` | realtime service | Saves a message of up to 500 characters. |

The full schema is in the `*TypeDefs` strings next to each resolver (`src/auth.ts`, `src/tickets.ts`,
`src/battleship/games.ts`, `src/liarsDice/games.ts`, `src/highScores.ts`, `src/chat.ts`), and in development GraphiQL
at `/graphql` shows it with every description.

### Auth

- Users: send the token from `login` as `Authorization: Bearer <token>`. Operations marked "logged in" fail with
  status 401 without a valid one.
- The realtime service: sends `X-Service-Secret: <SERVICE_SECRET>`. Operations marked "realtime service" fail with
  status 403 without it. The comparison hashes both values first and uses `timingSafeEqual`, so it takes the same time
  however much of a guess is right.

### Tickets

A socket can't carry the `httpOnly` session cookie to another host, so a connection proves who it is with a ticket. The
browser asks its SvelteKit server (`POST /ticket`), which calls `mutation { ticket }` with the session token and passes the
ticket back; the browser sends it as its first socket message. A ticket is `base64url(payload).base64url(HMAC-SHA256)`,
signed with `TICKET_SECRET`, where the payload is `{ user: { id, username } | null, expiresAt }` (the `Ticket` type in
arcade-core) and `expiresAt` is 30 seconds out. The realtime service checks the signature and the time with the same
secret, without calling the API.

Logged-out visitors get a ticket whose `user` is null. That is how spectators get in without a session: the socket still
starts with something this API signed seconds ago, and a null user can only watch.

### Errors

Errors follow GraphQL: `{ "errors": [{ "message": "...", "extensions": { "status": 409 } }], "data": null }`.
`message` is written for the user and `extensions.status` means what the HTTP status code would (400 invalid input,
401 not logged in, 403 not allowed, 404 not found, 409 clashes with the game's current state), so the frontend turns it
straight into an error page or a form message. Unexpected errors are logged and reach the client only as
`Unexpected error.`, with no stack trace or internals.

## No secrets from games in progress

- Battleship, as in Project 3: a player gets their own board in full, and the opponent's board with every shot but only
  the ships that are already sunk. Nobody else can see a game in progress (401 when logged out, 403 when logged in),
  a waiting game has no boards, and once a game is finished both boards are shown in full to anyone. Lobby lists never
  include boards.
- Liar's Dice: there is nothing to leak, because the dice of a running game only exist in the realtime service's memory.
  The realtime service sends each socket only that player's own dice.
- Nothing in the schema exposes password hashes, sessions, other users' emails, or the raw `boards` field.

### What if an attacker uses GraphQL to dig for more?

GraphQL hands the client a query language, so the main risks are reading fields the UI never shows, mapping the schema,
and making the server do a lot of work with one request. What this API does, and what I'd add:

- **Authorization lives in the resolvers, not in the UI.** Hiding a field on the page protects nothing, so every
  resolver decides what this viewer may see (`toGame` in Battleship) and secrets simply aren't fields of any type. A
  query asking for a field that doesn't exist fails validation.
- **No introspection in production.** With `NODE_ENV=production` the schema can't be queried and GraphiQL is off, so
  the schema isn't handed out. Error messages can still suggest field names ("Did you mean ...?"); a plugin such as
  GraphQL Armor's block-field-suggestions would hide those too.
- **Bounded work per request.** The schema has no cycles (a game doesn't link back to users, a user doesn't list games),
  so a query can't nest deeper than the types do. Lists are capped (`highScores` at 50, `chatMessages` at 100, the
  lobby lists of other people's games at 20) and batched requests are off. A depth or cost limit would keep this true
  if the schema grows.
- **Aliases can multiply one request**, for example 1000 `login` guesses in one POST. Rate limiting by IP and by email,
  and a cap on root fields per operation, would close that; the bcrypt cost already slows each guess.
- **Only known clients.** Since only my two servers call `/graphql`, the next step would be persisted queries: the
  server keeps an allowlist of the operations in `src/lib/server/queries.ts` of the frontend and rejects anything else.

## Nested fields and N+1

No nested field runs a database query per item, so there is nothing to batch: a game's players, boards, reveals and
usernames are stored inside the game document when someone joins, so they come back with the game. Every list is one
`find`, and every nested field is read from documents already fetched.

I counted the database calls per operation (wrapping each collection method) on test data:

| Operation | Items returned | Database calls |
| --- | --- | --- |
| `liarsDiceGames` with players and every reveal's dice | 22 games | 3 (4 when logged in) |
| `battleshipGames` with players | 3 lists | 2 (3 when logged in) |
| `liarsDiceGame(id)` with players and reveals | 1 game, 6 players | 1 |
| `highScores(limit: 50)` | 5 players | 1 aggregate over both games |
| `chatMessages(limit: 100)` | 6 messages | 1 |

Every request with a token adds 2 for the session check. The counts don't grow with the number of games or players.
If players ever needed live user data (say, a changing display name), a per-request DataLoader keyed by user id would
turn the lookups into one `$in` query.

## The computer opponent

The Battleship AI lives only in `src/battleship/ai.ts`. It looks at the board the way a player would (shots and sunk
ships only): if it has hit a ship that isn't sunk yet, it fires next to that hit; otherwise it picks a random square it
hasn't tried.

## Source

- `src/index.ts` starts the server, and `src/app.ts` wires the health check, the session middleware and `/graphql`.
- `src/graphql.ts` builds the Yoga server from each module's type definitions and resolvers.
- `src/auth.ts` (sessions, signup, login, the service-secret check), `src/tickets.ts`, `src/battleship/`,
  `src/liarsDice/games.ts`, `src/highScores.ts` and `src/chat.ts` each hold one part of the schema.
- `src/validate.ts` has `gameParams` (the game id check), `parse` (zod input checks), `fail` (an error with a status)
  and `requiredEnv`.
