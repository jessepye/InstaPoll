# InstaPoll

**Ask the room.** Make a poll in seconds, share a link or QR code, and watch the answers
arrive live on every screen. No sign-up.

Live at **[instapoll.online](https://instapoll.online)**.

- **Three ways to vote:** pick one, pick any (approval), or rank the choices. Ranked polls
  are counted by instant runoff, and the results replay the count round by round, saying
  in words who was dropped and why.
- **Live:** votes, counts and how many people are here update on every screen within a
  moment. Votes cast offline are sent when the connection comes back.
- **Share and present:** a short link, a poll code (`k3x9-qz7m`), a QR code, and a
  presenter view for a projector (H hides the results, F goes full screen).
- **For the person who made it:** close and reopen voting, choose who sees results (as
  votes come in, after voting, or when voting closes), an optional timer, duplicate,
  delete. Recognised by a key kept in their browser; no account.
- **Built to be pleasant:** light and dark themes, keyboard all the way (Enter moves
  through the form, paste a list to fill the options, ⌘/Ctrl+Enter creates), screen
  reader labels and announcements, reduced-motion support, phone to projector layouts.

## How it works

```
browser ── https://instapoll.online ──▶ CloudFront ──▶ S3 (the built frontend)
        └─ wss://ws.instapoll.online ──▶ API Gateway (WebSocket) ──▶ Lambda ──▶ DynamoDB
```

Serverless on AWS: nothing runs (or costs) while nobody votes. One WebSocket per open
poll carries everything; the service gathers votes into one update for everyone, a few
times a second at most, so a room of hundreds stays cheap. A cost breaker switches the
service off if it ever costs too much. Design: [`docs/architecture.md`](docs/architecture.md).
Running it on AWS: [`infra/README.md`](infra/README.md).

| | |
|---|---|
| `shared/` | the poll model, wire protocol, limits, and the instant-runoff count (used by both sides) |
| `backend/` | the realtime service (Lambda), its DynamoDB and in-memory stores, retention cleanup, the cost breaker, and a local server |
| `frontend/` | the React app |
| `infra/` | the AWS stack (SAM), deploy script, GitHub deploy role |
| `scripts/` | `dev.mjs` (local development), `e2e.mjs` (end-to-end test in a browser) |

## Develop

Node 26 (`.nvmrc`).

```bash
npm install
```

```bash
npm run dev            # realtime service on ws://localhost:3001 (in memory) + the app on http://localhost:5173
```

```bash
npm run dev -- --host  # the same, reachable from a phone on the same Wi-Fi (scan a poll's QR code)
```

```bash
npm run check          # lint, types, and every unit test
```

```bash
npm run e2e            # build the app and play a poll from start to finish in Chromium
```

The DynamoDB store's tests run against [DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.html)
when `DYNAMODB_ENDPOINT` is set (CI does this):

```bash
docker run -p 8000:8000 amazon/dynamodb-local
```

```bash
DYNAMODB_ENDPOINT=http://localhost:8000 AWS_REGION=us-east-1 AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local npm test
```

`npm run dev` uses DynamoDB Local too when `DYNAMODB_ENDPOINT` is set (it creates the table).

## Deploy

Every merge to `main` deploys (`.github/workflows/deploy.yml` runs `infra/deploy.sh`) once
the one-time setup in [`infra/README.md`](infra/README.md) is done.

## Privacy

No accounts, no tracking, no cookies. A browser keeps a random voter token (one ballot per
poll) and the keys of polls it made; the service stores only hashes of them. Polls and
their ballots are deleted 90 days after their last use, or at once when their creator
deletes them.
