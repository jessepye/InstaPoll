# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

InstaPoll is a real-time polling app: make a poll in seconds (pick one, pick any, or ranked choice counted by instant runoff), share a link or QR code, watch results arrive live. No accounts. Serverless on AWS, modelled on the author's other projects (grooveboard, wnit). Design: `docs/architecture.md`. AWS setup and costs: `infra/README.md`.

## Repo layout

npm workspaces (root `package.json`), Node 26 (`.nvmrc`; `engine-strict` in `.npmrc`), TypeScript 6 strict, Vitest, ESLint (root `eslint.config.js`).

- `shared/` (`@instapoll/shared`, imported from source by both sides) — `model.ts` (Poll, PollDraft, kinds, results visibility, `isOpen`, `canSeeResults`, `normalizeBallot`), `protocol.ts` (client/server messages, `checkDraft`, parsing), `tally.ts` (counts and instant runoff with tie-breaks), `ids.ts` (poll ids, creator keys, voter tokens), `limits.ts`.
- `backend/` — `src/realtime/app.ts` is the service's logic, independent of AWS (connect, disconnect, messages; broadcast coalescing via `pace` and `store.claimBroadcast`); `lambda.ts` adapts API Gateway WebSocket events; `sender.ts` posts to connections. Storage behind the `Store` interface (`src/store/types.ts`): `DynamoStore` (single table; layout at the top of `dynamo.ts`) and `MemoryStore`, both run through `store.contract.ts`. `src/cleanup/` deletes an expired poll's ballots; `src/breaker/` is the cost breaker; `src/local/server.ts` runs the service locally (memory, or DynamoDB Local with `DYNAMODB_ENDPOINT`). `build.mjs` bundles each Lambda into `dist/<name>/index.mjs`.
- `frontend/` — Vite 8 + React 19. `src/realtime/session.ts` (`PollSession`) is the protocol client (create/hello, seq ordering, pending vote, reconnect backoff, pings, timer sync); React reads it through `usePollSession` (`lib/poll.ts` `usePoll`). `src/components/`: `Landing` (+ `CreateForm`), `PollPage` (vote, results, `AdminBar`), `PresentView`, `Results` (choice bars and ranked rounds), `Vote` (choice and rank inputs), `ShareSheet`, `QrCode`. `src/lib/`: `route.ts` (no router library), `storage.ts` (everything kept in localStorage), `form.ts`, `poll.ts`, `theme.ts`, `toast.ts`, `hooks.ts` (`useFlip`, `useNow`). Styles and design tokens: `src/styles/app.css`. `VITE_WS_URL` points at the realtime service (default `ws://<host>:3001`).
- `infra/` — `template.yaml` (SAM: S3 + CloudFront, WebSocket API, Lambdas, DynamoDB, ACM, Route 53, breaker), `deploy.sh` (settings live here), `github-deploy-role.yaml`, `README.md`.
- `.github/workflows/` — `ci.yml` (lint, types, tests with DynamoDB Local, builds, cfn-lint, e2e), `deploy.yml` (merge to `main` deploys), `breaker.yml`.
- `scripts/` — `dev.mjs`, `e2e.mjs` (Playwright, against a production build; `CHROMIUM=` to use another browser, `SCREENSHOTS=dir` for screenshots at many sizes).

The repository is public: never commit the AWS account ID, credentials, or personal details (deploy logs mask the account ID; the role ARN and notify email are GitHub secrets).

## Commands

```bash
npm run dev            # service ws://localhost:3001 + app http://localhost:5173
npm run check          # lint + typecheck + all unit tests
npm test -w @instapoll/frontend
npm run build          # Lambda bundles + website
npm run e2e            # end to end in Chromium
```

## Conventions

- Validate every message from a browser with `parseClientMessage` before acting; the same limits (`shared/src/limits.ts`) are checked in the browser and the service.
- Snapshots carry `seq` (the poll's change counter); clients never show an older one, and keep their own ballot until a snapshot at or after its `voted` seq.
- UI text is plain and direct ("Your vote is in", "Close voting"). Colors come from the tokens in `app.css`; results use one bar color with the leader in the accent, text never in a bar color.
- Comments explain why, in full sentences, at the top of files and before non-obvious code.
