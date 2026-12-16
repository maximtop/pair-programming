# DEVELOPMENT.md

## Prerequisites

This project is a small Node.js automation script that runs locally or in GitHub Actions.

Required tools:

- Node.js `24.x` to match CI and GitHub Actions workflows
- Yarn Classic `1.x`
- A Notion integration token with access to the configured databases
- A Slack token that can post to the configured channel and update the duty group

Version notes:

- GitHub Actions uses Node.js `24` in the repository workflows.
- GitHub-hosted runners are migrating JavaScript actions from Node 20 to Node 24. This repository now runs both workflow action dependencies and repository commands on Node.js `24` in GitHub Actions.

Repository documents:

- Project overview: [README.md](README.md)
- Contributor and agent guidance: [AGENTS.md](AGENTS.md)

There is no `CHANGELOG.md` or `DEPLOYMENT.md` in the repository at the moment.

## Getting Started

### 1. Clone and install dependencies

If you do not already have a local checkout, clone the repository using your team’s Git remote, then enter the workspace directory and install dependencies:

```bash
cd pair-programming
yarn install
```

### 2. Configure environment variables

Create a local `.env` file using [dev.env](dev.env) as the template:

```bash
cp dev.env .env
```

Required variables:

```dotenv
NOTION_API_KEY=<notion_api_key>
SLACK_TOKEN=<slack_token>
```

Notes:

- `NOTION_API_KEY` is used by the Notion client in [src/notion.ts](src/notion.ts).
- `SLACK_TOKEN` is used by the Slack Web API client in [src/slack.ts](src/slack.ts).
- [src/config.ts](src/config.ts) defines the Notion database IDs, the Slack
  announcement channel (`SLACK_CHANNEL`) and the duty group (`DUTY_GROUP_ID`).

#### Weekly duty rotation

In the Notion team table, enable each participant and paste their Slack member ID
into the `Slack ID` text column. Use **Copy member ID** in their Slack profile.
An empty ID keeps the teammate in pairing only. Duplicate or malformed IDs and
observers without IDs stop the run before it writes anything.

Check `Duty observer` for enabled teammates who should receive every duty alert,
even on vacation. Observers still take regular turns. The group includes each
person once, and the announcement names only the developer on duty. Uncheck
the box to return to receiving alerts only when assigned, starting with the
next weekly update.

Each Monday the bot chooses the next enabled teammate available for all five
weekdays. The rotation follows Notion page IDs starting the week of December 14,
2026, so sorting the table or renaming someone has no effect. The bot replays
the current roster and vacation history from that week. Changes to the roster
or previous vacations can shift the schedule.

The bot replaces the entire membership of `DUTY_GROUP_ID` in [src/config.ts](src/config.ts)
before creating pair sessions. Grant the bot `usergroups:write` and confirm that
workspace members can edit user groups before enabling live runs.
See [Slack's requirements](https://docs.slack.dev/reference/methods/usergroups.users.update/).
A failed update stops the run so it can be retried. If nobody can cover the
week, the bot reports the gap and keeps only observers in the group. With no
assignment and no observers, it leaves the group unchanged.

### 3. Run the project locally

To see this week’s pairs without changing anything, use a dry run:

```bash
yarn start --dry-run
```

A dry run reads Notion, prints the pairs, who is left without a pair, and who is
skipped because of a vacation, and the duty assignment. It leaves Notion and Slack unchanged and
needs only `NOTION_API_KEY`.

If the pairs for the current week are already generated, a dry run leaves this
week’s generated sessions out of the history. It prints what the current code
would generate for this week, which you can compare with the sessions in Notion.

To run the workflow for real:

```bash
yarn start
```

What this does:

- Loads team members, vacations, and previous pair sessions from Notion
- Computes this week’s pairings and prints them to the log
- Updates the configured duty group and names the developer in the weekly announcement
- Creates planned pair-session entries in Notion
- Posts the resulting list to Slack, naming the teammate left without a pair

Important:

- `yarn start` performs live writes to Notion and Slack.
- Only run it with valid credentials and against the workspace you intend to update.
- A real run does nothing if the integration has already created pair sessions
  since Monday of the current week. See
  [The run says pairs are already generated](#the-run-says-pairs-are-already-generated).
- With fewer than two available teammates the bot skips pair sessions and the
  announcement. It can still assign duty to one available teammate.

## Development Workflow

### Available commands

These are the scripts currently defined in [package.json](package.json):

```bash
yarn install
yarn start
yarn start --dry-run
yarn lint
yarn test
```

What each command does:

- `yarn install`: installs project dependencies from `yarn.lock`
- `yarn start`: runs `npx ts-node -r @swc/register index.ts`
- `yarn start --dry-run`: the same run without writes to Notion or Slack
- `yarn lint`: runs `eslint . && tsc --noEmit`
- `yarn test`: runs the Jest unit test suite

Useful test iteration command:

```bash
yarn test __test__/notion.test.ts
```

### Typical change flow

1. Install dependencies with `yarn install`.
2. Create `.env` from [dev.env](dev.env) if you need to exercise live integrations.
3. Make code changes in [src/](src/) and update tests in [__test__/](__test__).
4. Run `yarn lint`.
5. Run `yarn test`.
6. Run `yarn start --dry-run` to check the result against live Notion data.
7. Only run `yarn start` if you intentionally want to create Notion records and send a Slack message.

### Contribution and review workflow

The repository does not currently document a branch naming convention or pull request template.

What is verifiable from the repo today:

- CI runs `yarn lint` and `yarn test` at the root. A separate job installs
  from `scheduler/yarn.lock` and runs `yarn typecheck` and `yarn test` in `scheduler/`.
- The lint and test workflows run on pull requests, on pushes to `master`, and via manual dispatch.
- The workflows install with `yarn install --frozen-lockfile`, so commit `yarn.lock` together with any change to `package.json`.
- Before opening or updating a pull request, you should have local `yarn lint` and `yarn test` results that match CI expectations.

### GitHub Actions Node 24 configuration

The repository workflows are configured to use Node.js `24` directly in GitHub Actions.

Current workflow action versions:

- The repository uses `actions/checkout@v5` and `actions/setup-node@v5` in its workflow files.
- Those majors were selected as stable Node 24-compatible action releases.

Temporary fallback guidance:

- If GitHub has already switched JavaScript actions to Node 24 by default and a workflow is unexpectedly blocked, you may temporarily use `ACTIONS_ALLOW_USE_UNSECURE_NODE_VERSION=true` as an emergency fallback.
- Treat that fallback as short-lived operational mitigation only while finishing the permanent migration or investigating an external compatibility issue.
- Do not leave that fallback enabled by default in repository workflows.
- Once GitHub removes Node 20 from runners, the fallback is no longer available.

Operational caution:

- A manual run of [generate-pairs.yml](.github/workflows/generate-pairs.yml) performs live writes to Notion and Slack unless you tick its `dry_run` input.
- With `dry_run` ticked, the workflow runs `yarn start --dry-run` and only prints the plan to the job log.
- Run that workflow without `dry_run` only when you are prepared for those external side effects.
- The workflow uses `TZ=Europe/Nicosia` for the rerun guard and the Monday to Friday vacation checks.
- The workflow’s `concurrency` group makes runs wait for each other. Keep it: the rerun guard reads Notion before writing, so two overlapping runs would both pass it.

### Code style and tooling

- `tsc --noEmit` type-checks the sources and the tests in strict mode via [tsconfig.json](tsconfig.json).
- Local execution uses `ts-node` with SWC.
- Jest uses `@swc/jest` through [jest.config.ts](jest.config.ts).
- [eslint.config.mjs](eslint.config.mjs) combines `typescript-eslint`,
  `@stylistic`, `eslint-plugin-import-x` and `eslint-plugin-jsdoc`. The local
  `no-single-line-block-comment` rule also covers inline block comments.
- Use `//` for single-line comments. Put the opening and closing delimiters of block comments on separate lines.
- Leave one blank line before each block comment, except at the start of a file or interface.
- In `src/`, `scheduler/src/` and the CLI entrypoint, write a JSDoc description for interfaces and their properties, type aliases, enums, classes, methods, named module functions and exported constants.
- Describe each function parameter with `@param`, including destructured properties such as `options.dryRun`.
- Use `@return` to describe the result or when a `Promise<void>` resolves. Omit it for synchronous `void` functions. Keep types in TypeScript. Run `yarn lint` to check the documentation.
- The current lint rules require explicit function return types and 4-space indentation.

### Build behavior

The bot runs directly from TypeScript sources. Run `yarn lint` and `yarn test`
to check it.

## Cloudflare Scheduler

The private [Worker](scheduler/) sends one dispatch request to
[Generate pairs](.github/workflows/generate-pairs.yml) on `master` each Monday
at 07:00 UTC (09:00 in winter and 10:00 in summer in Cyprus). Its cron
`0 7 * * MON` is the only automatic trigger. GitHub still supports manual runs.
Keep the trigger on Monday in `Europe/Nicosia` when changing the UTC cron.
The rerun guard and vacation checks use the local Monday as the start of the week.

Use Node.js 24 and the scheduler's separate Yarn lockfile with Wrangler
`4.173.1`. Run these local checks from the repository root.

```bash
yarn --cwd scheduler install --frozen-lockfile
yarn --cwd scheduler test
yarn --cwd scheduler typecheck
yarn --cwd scheduler wrangler deploy --dry-run
```

### One-time migration from GitHub scheduling

Keep the GitHub schedule active on `master` until the preview and Worker
checks below pass. Then merge the schedule removal and verify that
`generate-pairs.yml` on `master` has only `workflow_dispatch` before Monday.
If the removal cannot land in time, disable the Worker trigger until the
next migration window.

### Deployment and verification

Get separate approval for GitHub dispatches, deployment, publication and rollback.
The scheduler preview starts a real GitHub Actions run with `dry_run: true`.
It reads Notion and skips all writes, so it cannot verify Slack write access.

1. Supply `GITHUB_TOKEN` through the environment for `yarn --cwd scheduler preview`.
   Use a fine-grained token limited to `maximtop/pair-programming` with Actions
   write access. Confirm the logged run ID matches a successful run on `master`
   with the weekly plan and `Dry run: Notion and Slack are unchanged.` in the log.
2. Outside the Monday run window, run `yarn --cwd scheduler wrangler deploy`.
   On first deployment or token rotation, run
   `yarn --cwd scheduler wrangler secret put GITHUB_TOKEN` and enter the token
   at the prompt. Keep Notion and Slack credentials in GitHub.
3. Run `yarn --cwd scheduler wrangler secret list` and verify that
   `GITHUB_TOKEN` is present as `secret_text`. This confirms the binding exists.
   The preview checks the token supplied locally.
4. Allow up to 15 minutes for trigger propagation. Verify one Monday cron,
   enabled logs, disabled `workers_dev` and `preview_urls`, and no routes,
   custom domains or HTTP handler.
5. On the first Monday, match the Worker event and run ID to one live GitHub
   run with `dry_run: false`. Check saved sessions, duty membership and the
   announcement against the plan.

### Monitoring and rollback

The Worker logs failures but sends no alert if GitHub never creates a run.
On Monday at 10:30 Cyprus time, check [workflow history](https://github.com/maximtop/pair-programming/actions/workflows/generate-pairs.yml)
for one successful live run on `master` since 07:00 UTC. Exclude previews
marked `Dry run: Notion and Slack are unchanged.` If the run is missing,
duplicated, pending or failed, follow the [recovery steps](#the-weekly-dispatch-failed-or-is-missing).
Set a renewal reminder when issuing a token with an expiration date.

To roll back to GitHub scheduling, disable the Worker trigger, check for
pending runs and restore `5 5 * * 1` with `timezone: Europe/Nicosia` on
`master`. Manual dispatch stays available throughout.

## Common Tasks

### Update the pairing algorithm

- Main pairing logic lives in [src/notion.ts](src/notion.ts).
- Unit coverage for pairing behavior lives in [__test__/notion.test.ts](__test__/notion.test.ts).
- A past session counts half as much with every 4 weeks of age (`getSessionWeight` in [src/notion.ts](src/notion.ts)). The repeat score of a pairing is the total weight of the past sessions of its pairs, so the search favors the pairs that have not met for longest. To change how fast history fades, change `HISTORY_HALF_LIFE_WEEKS`.
- A teammate on vacation for three or more of the five working days of the week, Monday to Friday, gets no pair (`getAvailableTeamMembers` in [src/notion.ts](src/notion.ts)). The whole week counts, whichever day the run happens on, and the days of several vacations add up. To change the threshold, change `MIN_VACATION_DAYS_TO_SKIP_WEEK`.
- If you change pair selection rules, verify both even-member and odd-member scenarios. With an odd count, one teammate sits out; the tests check that the repeat score stays minimal and that the teammate with the largest total weight of past sessions sits out.

### Change the Slack message format

- Slack message construction lives in [src/slack.ts](src/slack.ts).
- The string-format test is in [__test__/slack.test.ts](__test__/slack.test.ts).

### Point the automation at different data sources

- Update the Notion database IDs, `SLACK_CHANNEL` and `DUTY_GROUP_ID` in
  [src/config.ts](src/config.ts) for the target workspace. Verify the group
  ID before a live run because the bot replaces its entire membership.

### Run tests while iterating

```bash
yarn test
yarn test __test__/slack.test.ts
yarn test __test__/notion.test.ts
```

## Troubleshooting

### `yarn start` fails with Notion or Slack auth errors

Check that:

- `.env` exists in the repository root
- `NOTION_API_KEY` is valid and has access to the configured Notion databases
- `SLACK_TOKEN` can post to the channel and update the duty group configured in [src/config.ts](src/config.ts)

### The weekly dispatch failed or is missing

Always check [workflow history](https://github.com/maximtop/pair-programming/actions/workflows/generate-pairs.yml)
before using **Run workflow** on `master`. The Worker logs the scheduled time,
outcome, HTTP status and run ID when available. It never retries automatically.

- `uncertain` covers network errors, HTTP 408, server errors and HTTP 200
  responses without a usable run ID. GitHub may already have started the run.
- For `rejected`, check token expiry, repository access and workflow state.
  For `missing_credential`, check the Worker secret binding. When rotating the
  token, follow [deployment and verification](#deployment-and-verification).

If a run fails after session saves, check Notion and Slack first and follow
[the recovery instructions](#the-run-says-pairs-are-already-generated) only
when regenerating the week intentionally. In a no-pair week, a retry can
repeat the duty update. A dry run does not verify Slack write permission.

### `yarn start` writes to the wrong workspace or channel

Check the Notion database IDs, Slack channel ID and duty group ID in
[src/config.ts](src/config.ts). Environment variables only supply credentials.

### No pairs are created for one teammate

This is expected when the number of available teammates is odd: exactly one person sits out. The algorithm first minimizes the repeat score, then, among equally good pairings, leaves out the teammate with the largest total weight of past sessions (ties broken by the smaller Notion page id). The repeat score comes first, so the same person can sit out several weeks in a row: for example, a teammate who has recently paired with everyone else sits out until those sessions fade.

### A teammate on vacation got a pair

This is expected when the vacation takes one or two working days of the week:
only a teammate away for three or more working days, Monday to Friday, is
skipped. If the teammate is away longer, check their record in the Vacations
database: the `Team members` relation and both ends of `Date`.

### The run says pairs are already generated

A real run counts the pair sessions that the integration itself created since
Monday of the current week. If there are any, it logs that the pairs are already
generated and exits without writing to Notion or posting to Slack. This keeps a
second run in the same week from creating duplicate sessions and a second Slack
message. Sessions added by hand do not count.

The same happens after a run that failed half-way, for example when Notion
sessions were created and the Slack post failed: the next run finds the sessions
and exits successfully without posting.

To regenerate the pairs for the week, or to recover from a half-finished run,
first move this week’s generated sessions to the trash in the Pair sessions
database, then run the workflow again.

### Tests pass but the live run is still risky

The tests cover pairing, vacation availability, weekly duty rotation,
observers, Notion retries and filters, dry runs and the rerun guard. Slack
tests check announcements and group updates, including rejected requests
and unexpected membership. The tests mock both services.

Use `yarn start --dry-run` to preview the plan with live Notion data. This
preview skips Slack calls, so it cannot verify the bot's permissions.

## Additional Resources

- Project overview: [README.md](README.md)
- Contributor and code guidance: [AGENTS.md](AGENTS.md)
- CI workflows: [.github/workflows/lint.yml](.github/workflows/lint.yml), [.github/workflows/test.yml](.github/workflows/test.yml), and [.github/workflows/generate-pairs.yml](.github/workflows/generate-pairs.yml)
