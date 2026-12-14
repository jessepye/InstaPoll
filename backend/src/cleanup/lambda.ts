// Retention: a poll is kept for 90 days after it was last opened.
//
// Only the poll's M item carries an expiry. When DynamoDB's TTL deletes it, the deletion
// shows up in the table's stream, marked as done by DynamoDB itself; this function then
// deletes everything else stored under that poll (ballots, per-network counts). The
// template's event filter already passes only those records; the checks here are a
// second guard. A poll its creator deleted expires at once, and goes the same way.

import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoStore } from '../store/dynamo'
import type { Store } from '../store/types'

export interface StreamEvent {
  Records: {
    eventName?: string
    userIdentity?: { type?: string; principalId?: string }
    dynamodb?: { Keys?: Record<string, { S?: string }> }
  }[]
}

export function createCleanup(store: Pick<Store, 'deletePollData'>, log: (e: object) => void = e => console.log(JSON.stringify(e))) {
  return async (event: StreamEvent) => {
    for (const r of event.Records) {
      const byTtl = r.eventName === 'REMOVE' && r.userIdentity?.type === 'Service' && r.userIdentity.principalId === 'dynamodb.amazonaws.com'
      const pk = r.dynamodb?.Keys?.pk?.S ?? ''
      if (!byTtl || r.dynamodb?.Keys?.sk?.S !== 'M' || !pk.startsWith('P#')) continue
      const poll = pk.slice(2)
      await store.deletePollData(poll)
      log({ event: 'poll-expired', poll })
    }
  }
}

let cleanup: ReturnType<typeof createCleanup> | undefined
export const handler = (event: StreamEvent) => {
  cleanup ??= createCleanup(new DynamoStore(new DynamoDBClient({}), process.env.TABLE_NAME!))
  return cleanup(event)
}
