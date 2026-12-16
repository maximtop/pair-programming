# AGENTS.md

## Project Overview

This TypeScript CLI plans weekly pairs and rotates developer duty. It reads
the roster, vacations and session history from Notion to minimize repeated
pairings and choose a developer available all week. It updates the Slack
duty group, saves planned sessions in Notion and announces the plan in Slack.

## Technical Context

- Language/Version: TypeScript `~6.0.3`; CI runs on Node.js `24`; local execution uses `ts-node` with SWC.
- Primary Dependencies: `@notionhq/client`, `@slack/web-api`, `date-fns`, `dotenv`.
- Jest `^30` uses `@swc/jest`. ESLint `^10` uses a flat config with
  `typescript-eslint`, `@stylistic`, `eslint-plugin-jsdoc` and a local rule
  against single-line block comments. Run `tsc --noEmit` for type checking.
- Storage: Notion databases accessed through the Notion API. There is no local database or persisted application state in the repo.
- The Slack Web API replaces duty group membership and posts the weekly
  announcement. Group updates require the `usergroups:write` bot scope.
- The Node.js bot runs locally or in GitHub Actions. A private Cloudflare
  Worker dispatches `generate-pairs.yml` on `master` each Monday at 07:00 UTC
  (09:00 in winter and 10:00 in summer in Cyprus).
- The scheduler uses its own Yarn lockfile and pins Wrangler `4.173.1`.
- Performance Goals: N/A; no explicit performance targets are documented.
- A real run requires `NOTION_API_KEY` and `SLACK_TOKEN`. A dry run requires
  only `NOTION_API_KEY`. See `src/config.ts` for the Notion database IDs,
  Slack channel ID and `DUTY_GROUP_ID`.
- In `src/notion.ts`, `getAvailableTeamMembers` excludes teammates away for
  at least three weekdays from pairing. Duty requires a Slack ID and all
  five weekdays free of vacation. Enabled observers stay in the group even
  on vacation. See [Weekly duty rotation](DEVELOPMENT.md#weekly-duty-rotation).
- `getSessionWeight` in `src/notion.ts` halves the weight of a session every
  four weeks to favor pairs that have not met for longest. For an odd team,
  among plans with the lowest repeat score, the teammate with the greatest
  total past session weight sits out. Ties favor the smaller ID.
- Scale/Scope: Small internal team workflow, not a general-purpose public service.

## Project Structure

```text
.
├── .github/                         # GitHub Actions configuration
│   └── workflows/                  # CI and manual automation workflows
├── __test__/                       # Jest tests for planning, orchestration and Slack updates
│   └── duty.test.ts                # Rotation, vacations and observer membership
├── src/                            # Application source code
│   ├── config.ts                   # Notion database, Slack channel and duty group IDs
│   ├── index.ts                    # Rerun guard, preview and weekly updates
│   ├── notion.ts                   # Notion access, pairing and duty rotation
│   ├── slack.ts                    # Duty group updates and weekly announcements
│   └── types.ts                    # Team members, pairs and weekly plan
├── scheduler/                      # Private Cloudflare Worker dispatching the weekly workflow
│   ├── src/                        # Scheduled handler and local dispatch preview
│   ├── test/                       # Dispatch tests with mocked GitHub requests
│   └── wrangler.jsonc              # Cron, logs and private routing
├── dev.env                         # Example environment variable template
├── eslint.config.mjs               # ESLint flat config
├── index.ts                        # CLI entrypoint with top-level error handling
├── jest.config.ts                  # Jest transform configuration via SWC
├── package.json                    # Scripts, dependencies, and package metadata
├── README.md                       # Short project description
└── tsconfig.json                   # TypeScript compiler options for sources and tests
```

## Build And Test Commands

```bash
yarn install

# Preview pairs, duty and group members with NOTION_API_KEY in .env
yarn start --dry-run

# Live run with NOTION_API_KEY and SLACK_TOKEN in .env
# Updates the Slack group, writes Notion sessions and posts to Slack
yarn start

# Lint and type-check
yarn lint

# Run the unit test suite
yarn test

# Run a single Jest file while iterating
yarn test __test__/notion.test.ts

# Scheduler has separate dependencies, tests and type-checking
yarn --cwd scheduler install --frozen-lockfile
yarn --cwd scheduler test
yarn --cwd scheduler typecheck

# Only with approval and GITHUB_TOKEN in the environment. Starts a GitHub Actions dry run.
yarn --cwd scheduler preview
```

Notes:

- There is no dedicated production build script. The project executes directly with `ts-node -r @swc/register`.
- CI runs root lint and tests plus a separate scheduler job for type checking
  and tests on pull requests and pushes to `master`. Both packages use Node.js 24.
- The workflows install with `yarn install --frozen-lockfile`: commit `yarn.lock` together with any change to `package.json`.
- For scheduler changes, run the separate tests and type check above.
  Keep `GITHUB_TOKEN` in an encrypted Worker secret. See the
  [scheduler guide](DEVELOPMENT.md#cloudflare-scheduler) for deployment and
  [recovery](DEVELOPMENT.md#the-weekly-dispatch-failed-or-is-missing).

## Contribution Instructions

- Run `yarn lint` after every code change and do not finish a task with ESLint or TypeScript errors outstanding.
- Run `yarn test` after changing logic in `src/` or adding/updating tests in `__test__/`, and keep the suite passing before handing work off.
- Update or add unit tests whenever behavior changes, especially for pairing selection logic and Slack message formatting.
- Verify that any new or changed code still follows the Code Guidelines section in this file before considering the task complete.
- Keep command names and workflow behavior aligned with `.github/workflows/` when editing scripts, CI, or entrypoints.
- Keep Cloudflare as the only automatic trigger. Preserve `workflow_dispatch`,
  `dry_run` defaulting to `false`, the `generate-pairs` concurrency group and
  `TZ=Europe/Nicosia`. Get separate approval for deployment and GitHub dispatches.
- Preserve the required environment-variable interface: use `NOTION_API_KEY` and `SLACK_TOKEN`, and never hard-code secret values in source files or documentation.
- You MUST check a change against live data with `yarn start --dry-run`.
  You MUST NOT run `yarn start` without `--dry-run` unless the user asks
  for a real run. It can replace Slack group membership, create Notion
  records and post to the team channel.
- Keep the rerun guard in `src/index.ts`: a real run MUST do nothing when the integration
  has already created pair sessions this week.
- If you change the vacation rule, you MUST keep it based on the whole week, Monday to Friday, not on the day of the run: a member who leaves on Tuesday or Wednesday for the rest of the week must not get a pair.
- If you change pairing behavior, you MUST verify both even-member and odd-member cases: the repeat score must stay minimal, and with an odd count the member with the largest total weight of past sessions must sit out.

## Code Guidelines

### Architecture

- Keep `index.ts` limited to process startup and fatal-error handling.
- Keep orchestration in `src/index.ts`. Confirm any duty group change before
  creating Notion sessions so a failed update can be retried. Announce
  pairs only after Notion saves them.
- Keep pure transformation logic isolated where practical. Pair-generation helpers and message-formatting helpers should stay deterministic and testable without calling external APIs.
- Keep Notion-specific access patterns centralized in `src/notion.ts` and Slack-specific publishing in `src/slack.ts` unless there is a strong reason to split modules further.

### Code Quality

- Use `//` for single-line comments. Keep block comments multiline and
  leave a blank line before them except at the start of a file or interface.
- In `src/`, `scheduler/src/` and root `index.ts`, describe interfaces, their properties, type
  aliases, enums, classes, methods, named module functions and exported
  constants in JSDoc. Describe each `@param`, including destructured
  properties. Use `@return` for results and promise completion, including
  `Promise<void>`. Omit it for synchronous `void` functions. Keep types in
  TypeScript.
- Follow the existing TypeScript strictness settings and provide explicit function return types; the ESLint configuration requires them.
- Use 4-space indentation and a maximum line length of 120. Prefer named exports.
  Use a default export for the Cloudflare Worker handler in `scheduler/src/index.ts`.
- Prefer small helper functions with clear data flow over broad mutable state.
- When working with Notion API response objects, add narrow type guards or explicit checks around dynamic properties instead of expanding `any` usage.
- Keep runtime configuration in environment variables or `src/config.ts`; avoid scattering IDs, channel names, or secrets across modules.

### Testing

- Write bot tests with Jest under `__test__/` and scheduler tests with
  `node:test` under `scheduler/test/`.
- Check rotation and observer membership in `__test__/duty.test.ts`.
  Exercise Slack confirmations and failures in `__test__/slack.test.ts`.
- Prefer unit tests around pure helpers such as pair generation and message rendering; avoid live Notion or Slack network calls in tests.
- Keep fixtures concise and intention-revealing. For pairing logic, assert the resulting pair combinations or invariants directly.
- If algorithm behavior changes, add coverage for edge cases such as repeated historical pairs, vacations, and odd numbers of available members.

### Other

- Treat `dev.env` as the example configuration source; do not document or commit real credentials.
- Preserve Node 24 compatibility because the GitHub Actions workflows pin that runtime.
- Keep this repository optimized for maintainability as a small automation project; avoid introducing unnecessary framework or build complexity.
