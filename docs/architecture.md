# InstaPoll architecture

## Goals

- Making a poll takes seconds and no account; voting takes one tap.
- Everyone sees the same results within a moment, on phones and on a projector.
- Free when idle, cheap when busy, and impossible to run up a large bill.
- Nothing personal is stored.

## The pieces

```
browser ── https://instapoll.online ──▶ CloudFront ──▶ S3 (the built frontend)
        └─ wss://ws.instapoll.online/?poll=<id> ──▶ API Gateway (WebSocket) ──▶ Lambda "realtime" ──▶ DynamoDB
```

The browser opens one WebSocket per poll. Every connect, disconnect and message runs the
realtime function (`backend/src/realtime/`), which reads and writes DynamoDB and sends
messages back through API Gateway's management API. There is no server to keep running.

## Identity without accounts

- **Poll ids** are 8 characters from an alphabet without look-alikes (`ids.ts`), short
  enough to read off a projector. The browser that makes a poll picks its id; the service
  refuses one that is taken.
- **Creator key:** 32 random bytes the creating browser keeps (localStorage) and sends with
  its `hello`; the service stores its SHA-256 only. It allows closing, reopening, changing
  who sees results, and deleting.
- **Voter token:** 16 random bytes per browser. The service stores
  `sha256("voter:" + poll + ":" + token)`, so ballots can't be linked across polls. One
  ballot per token per poll; changing a vote replaces it.

## Protocol (`shared/src/protocol.ts`)

Browser → service: `create`, `hello`, `vote`, `unvote`, `close`, `reopen`, `show`,
`delete`, `sync`, `ping`. Service → browser: `welcome` and `update` (a snapshot: the poll,
votes, people here, results if this person may see them, their own ballot, and `seq`),
`voted` (the ballot saved, with its `seq`), `error` (with a code).

`seq` is the poll's change counter. A browser ignores a snapshot older than the one it
shows, and keeps its own ballot on screen until a snapshot counted after it arrives, so a
broadcast already in flight never makes a vote seem to vanish.

## Counting and broadcasting

Every vote, arrival and departure calls `soon()`: the run that wins a conditional write on
the poll (`claimBroadcast`) waits a moment, then counts every ballot once and sends each
connection its snapshot. The wait grows with the room (`pace`: 0.2 s up to 3 s), so a poll
sends at most ~400 copies a second however fast people vote, and a burst of votes costs
one count. The count is kept on the poll (`saveResults`), so people who join read it
instead of counting again. The creator's changes go out at once.

Results respect the poll's visibility (`canSeeResults`): the creator always sees them,
everyone sees them once voting closes, and before that either everyone (`live`), people
who voted (`voted`), or nobody (`closed`).

A voting timer is a time on the poll (`closesAt`). The service has no scheduler: each
browser asks for the final state (`sync`) just after the time passes, spread over a second
and a half.

## Instant runoff (`shared/src/tally.ts`)

Each round counts every ballot for its highest-ranked option still in the race. More than
half of the ballots still counting wins. Otherwise the option with the fewest is dropped
(all options with none at once); ties for fewest are broken by earlier rounds, then by how
many ballots rank the option at all, then by poll order. If every option left has the same
count, the result is a tie. The results view shows every round and explains it.

## Storage (`backend/src/store/dynamo.ts`)

One table, keyed `pk`/`sk`: the poll (`P#<id>` / `M`), its ballots (`V#<voter hash>`),
per-network ballot counters (`I#<ip hash>`), and connections (by poll and by connection id,
plus per-IP counters). Casting a ballot is one transaction (poll open and under its ballot
cap, ballot written, network counter updated) followed by a counter bump that orders it.
TTL expires polls 90 days after their last use and connections after two hours; the stream
runs the cleanup function, which deletes an expired poll's ballots.

## Limits (`shared/src/limits.ts`)

Questions up to 300 characters, 2–12 options of up to 120, 10,000 ballots and 2,000
people per poll, 250 ballots per network per poll, 50 connections per network, 60
messages per 10 seconds per connection. The browser checks them as you type; the service
checks them again.

## The frontend (`frontend/`)

React 19 with no router or state library. `PollSession` owns the socket and exposes its
state to React through `useSyncExternalStore`; one session per poll is shared by the poll
page and the presenter view. A poll made here is shown at once, before the service
confirms it. Reconnects back off with jitter; votes made while offline are sent on the
next connection. Rows of results and rankings glide to their new places (FLIP), numbers
count up, and everything respects `prefers-reduced-motion`.
