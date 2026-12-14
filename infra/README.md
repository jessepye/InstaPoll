# Running InstaPoll on AWS

Everything is in one CloudFormation stack, `instapoll`, in `us-east-1`
(`template.yaml`). GitHub Actions deploys it after every merge to `main`
(`.github/workflows/deploy.yml` runs `deploy.sh`).

```
browser ── https://instapoll.online ──▶ CloudFront ──▶ S3 (the built frontend)
        └─ wss://ws.instapoll.online ──▶ API Gateway (WebSocket) ──▶ Lambda "realtime" ──▶ DynamoDB
                                                                     └─ sends updates to everyone on the poll
DynamoDB TTL (90 days after a poll's last use) ──▶ stream ──▶ Lambda "cleanup" (deletes its ballots)
every 5 minutes ──▶ Lambda "breaker" (prices the usage; switches the realtime service off when over budget)
```

Nothing runs while nobody uses it: the bill follows use (see "What it costs").

## Deploy from GitHub (one-time setup)

1. **Make the deploy role.** Signed in to AWS as an admin, either from `infra/` in a clone
   of this repository (with the AWS CLI), or in AWS CloudShell after fetching the file into
   a folder of its own (CloudShell keeps your home folder, and other projects' files may
   have the same name):

   ```sh
   mkdir -p ~/instapoll && cd ~/instapoll
   curl -fsSO https://raw.githubusercontent.com/jessepye/InstaPoll/main/infra/github-deploy-role.yaml
   grep RoleName github-deploy-role.yaml   # should say instapoll-github-deploy
   ```

   Then:

   ```sh
   # An account has only one GitHub sign-in provider; another project may have made it.
   P=$(aws iam list-open-id-connect-providers --output text | grep -q token.actions.githubusercontent.com && echo false || echo true)
   aws cloudformation deploy --region us-east-1 --template-file github-deploy-role.yaml \
     --stack-name instapoll-github-deploy --capabilities CAPABILITY_NAMED_IAM \
     --parameter-overrides CreateGitHubProvider=$P
   aws cloudformation describe-stacks --region us-east-1 --stack-name instapoll-github-deploy \
     --query "Stacks[0].Outputs[0].OutputValue" --output text
   ```

   The role trusts only workflow runs on `main` of `jessepye/InstaPoll`.

2. **Add the repository secrets** (Settings → Secrets and variables → Actions → Secrets):
   - `AWS_DEPLOY_ROLE_ARN`: the ARN printed above. A secret, not a variable: the account
     ID in it stays out of the public logs.
   - `NOTIFY_EMAIL` (optional): where the cost breaker writes when it switches off or on.

3. **Check the domain's DNS is free.** The stack creates the records for `instapoll.online`,
   `www.instapoll.online` and `ws.instapoll.online` in the Route 53 hosted zone. The first
   version of InstaPoll was served from an S3 website bucket named `instapoll.online`; if
   its records are still there (an `A` alias to `s3-website-…`, or a `CNAME` for `www`),
   the deploy stops with "already exists": delete those records first. The old bucket can
   go too once nothing points at it.

   ```sh
   Z=$(aws route53 list-hosted-zones-by-name --dns-name instapoll.online \
     --query "HostedZones[?Name=='instapoll.online.'] | [0].Id" --output text)
   echo "$Z"   # "None": there is no hosted zone for the domain yet (see below)
   aws route53 list-resource-record-sets --no-cli-pager --hosted-zone-id "$Z" --output table
   ```

   If there is no hosted zone, make one, then give the domain's registrar its four name
   servers (Route 53 → Registered domains → the domain → Edit name servers, if Route 53 is
   the registrar). Copy any records the domain still needs (email, for example) into it first.

   ```sh
   aws route53 create-hosted-zone --name instapoll.online --caller-reference "instapoll-$(date +%s)" \
     --query DelegationSet.NameServers --output text
   ```

4. **Merge to `main`** (or Actions → Deploy → Run workflow). The first deploy takes 15–30
   minutes: AWS checks the certificate through DNS, then CloudFront spreads the site.

5. **Afterwards:**
   - Click the link in the "AWS Notification – Subscription Confirmation" email, if you set `NOTIFY_EMAIL`.
   - Activate the `project` cost allocation tag (Billing → Cost allocation tags; it shows up
     a day after the first deploy). Until then the monthly budget below sees $0.

To deploy from your own computer instead: `npm ci && ./infra/deploy.sh`, signed in to AWS,
with Node 26, the AWS CLI and the SAM CLI.

## What is stored

One DynamoDB table (layout: `backend/src/store/dynamo.ts`):

- **A poll**: its question, options and settings, the hash of its creator key (never the
  key), a change counter, the last count of its ballots, and when it expires: 90 days after
  it was last opened or voted in.
- **Ballots**: one per browser per poll, under a hash of the browser's voter token salted
  with the poll id (the same browser can't be followed from poll to poll), with a hash of
  the voter's IP address (salted per stack) to cap ballots from one network.
- **Connections**: who is on which poll right now; they expire by themselves after 2 hours.

Deleting a poll marks it deleted and expires it at once; TTL then removes it and the cleanup
function removes its ballots. No names, emails or plain IP addresses are stored anywhere.

## The cost breaker

Anyone can make a poll, so someone could run up the bill. The breaker
(`backend/src/breaker/`) runs every 5 minutes, prices the last hour's and day's usage from
CloudWatch (API Gateway messages and connections, Lambda, DynamoDB, CloudFront), and
**switches the realtime service off** when the estimate passes **$3 in an hour** or
**$10 in a day**. An AWS Budget does the same when the month's actual bill for resources
tagged `project=instapoll` passes **$50**. The limits are in `deploy.sh`.

"Off" means the WebSocket stage's throttling is 0 and the realtime function can't run. The
website stays up; polls say they can't connect and keep retrying. Polls and ballots are
kept. While tripped, every check switches it off again, in case something switched it back on.

Switch it from a phone: Actions → **AWS breaker** → Run workflow → `status`, `off` or `on`.
`on` starts counting again from that moment. Or:

```sh
aws lambda invoke --function-name <BreakerFunctionName output> --cli-binary-format raw-in-base64-out \
  --payload '{"action": "status"}' out.json && cat out.json
```

**Kill switch** without the breaker: deploy with `RealtimeDisabled=1` (in `deploy.sh`'s
parameters). New connections are refused at once.

## What it costs

The fixed part is the Route 53 hosted zone (~$0.50 a month). The rest follows use; most of
it is API Gateway, which bills each message, **including each copy** of an update sent to
the people on a poll ($1 per million).

| | about |
|---|---|
| Nobody using it | $0 (plus the hosted zone) |
| A team of 10 on a poll for a few minutes | under $0.01 |
| A room of 200 voting on three polls | ~$0.15 |
| 2,000 people (the most one poll takes) voting non-stop for an hour | ~$2.50 |
| Storage | ~$0.25 a GB-month; a poll with 1,000 ballots is under 200 KB |

The service keeps the copies down: after a vote or an arrival it waits a moment and sends
one update for everything that happened meanwhile, waiting longer the bigger the room
(0.2 s for a small poll, up to 3 s at 1,200 people or more), so a room costs at most about
400 copies a second however fast it votes (`backend/src/realtime/app.ts`, `pace`). Abuse is
bounded by the per-connection rate limit (60 messages per 10 s), 50 connections per IP
address, 2,000 people per poll, 250 ballots per IP address per poll, the stage throttle
(500 messages a second in all), and then the breaker.

## Settings worth knowing

| Where | What |
|---|---|
| `deploy.sh` | breaker limits, stage throttle, kill switch, domain |
| `shared/src/limits.ts` | poll sizes, people per poll, ballot and rate limits, retention days (shared by browser and service) |
| `backend/src/realtime/app.ts` | `BROADCAST_COPIES_PER_SECOND` and the pacing of updates |
| `template.yaml` `RealtimeFunction` | memory (keep the breaker's `REALTIME_MEMORY_MB` in step) |

## Where to look when something's wrong

- **Logs:** CloudWatch → Log groups → `/aws/lambda/instapoll-RealtimeFunction-…` (14 days).
  Refused connections and messages are logged with a reason, never with an IP address.
- **Every poll says "Can't reach InstaPoll":** the breaker may have tripped (Actions → AWS
  breaker → `status`), or `RealtimeDisabled` is `1`.
- **Deploy fails at the certificate:** the hosted zone's name servers must be the ones the
  domain registrar lists (Route 53 → Hosted zones → NS record vs. Registered domains).
- **Deploy fails with "already exists":** an old DNS record (step 3 above).
