// Size and rate limits, checked by the browser before sending and by the realtime
// service on arrival. They keep a poll quick to load for everyone who opens it, and keep
// an open, anonymous service from being used as free storage or a vote-stuffing machine.

export const LIMITS = {
  /** Characters in a question. */
  maxQuestionLength: 300,
  /** Characters in one option. */
  maxOptionLength: 120,
  /** Options in one poll. */
  minOptions: 2,
  maxOptions: 12,
  /** Ballots in one poll (one per browser). Counting reads them all, so this bounds it. */
  maxBallotsPerPoll: 10_000,
  /** Ballots from one IP address in one poll. A whole office or classroom can share an
   * address, so this is generous: it stops a script, not a crowd. */
  maxBallotsPerIp: 250,
  /** People on one poll at once (every update is sent to each of them). */
  maxPeoplePerPoll: 2000,
  /** Open connections from one IP address. */
  maxConnectionsPerIp: 50,
  /** Messages one connection may send per rate window. */
  rateWindowSeconds: 10,
  maxMessagesPerWindow: 60,
  /** Days a poll is kept after it was last opened or voted on. */
  retentionDays: 90,
  /** The longest voting timer a poll can be created with. */
  maxDurationMs: 30 * 24 * 3600_000,
  /** The shortest. */
  minDurationMs: 60_000,
} as const

/** Voting timers offered when creating a poll (milliseconds; 0 is "no timer"). */
export const DURATIONS = [0, 5 * 60_000, 15 * 60_000, 3600_000, 24 * 3600_000, 7 * 24 * 3600_000] as const
