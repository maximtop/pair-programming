import { Client, collectPaginatedAPI } from '@notionhq/client';
import type {
    CreatePageResponse,
    PageObjectResponse,
    QueryDatabaseParameters,
    QueryDatabaseResponse,
} from '@notionhq/client/build/src/api-endpoints';
import {
    addDays,
    addWeeks,
    differenceInCalendarDays,
    format,
    parseISO,
    startOfWeek,
} from 'date-fns';

import { PAIR_SESSIONS_TABLE_ID, TEAM_MEMBERS_TABLE_ID, VACATIONS_TABLE_ID } from './config';
import {
    BaseTeamMember,
    Pair,
    PairingPlan,
    TeamMember,
} from './types';

import 'dotenv/config';

// Initializing a client
const notion = new Client({
    auth: process.env.NOTION_API_KEY, // or your API key as a string
});

const NOTION_QUERY_ATTEMPTS = 4;
const NOTION_QUERY_RETRY_DELAY_MS = 1000;

const RETRYABLE_NOTION_ERROR_CODES = new Set([
    'ECONNRESET',
    'ETIMEDOUT',
    'EAI_AGAIN',
    'UND_ERR_SOCKET',
    'UND_ERR_CONNECT_TIMEOUT',
    // The request timeout of the Notion client
    'notionhq_client_request_timeout',
]);

/**
 * Fields used to identify transient failures from the Notion SDK and fetch.
 */
interface ErrorWithDetails {
    /**
     * SDK or network error code checked against the retryable codes.
     */
    code?: string;

    /**
     * Fallback text for retry logs when no code or HTTP status is available.
     */
    message?: string;

    /**
     * HTTP response status used to detect rate limits and server errors.
     */
    status?: number;

    /**
     * Underlying network error that fetch wraps in a TypeError.
     */
    cause?: { code?: string };
}

/**
 * Retry limit and timing overrides for a Notion operation.
 */
interface NotionRetryOptions {
    /**
     * Maximum number of attempts, including the initial request.
     */
    attempts?: number;

    /**
     * Maps the failed attempt number, starting at one, to a delay in milliseconds.
     */
    getDelayMs?: (attempt: number) => number;

    /**
     * Waits for the requested delay in milliseconds before the next attempt.
     */
    sleep?: (delayMs: number) => Promise<void>;
}

/**
 * Wait for the retry delay without blocking the event loop.
 * @param delayMs Milliseconds to wait before the next attempt.
 * @return A promise that resolves when the delay elapses.
 */
const sleep = async (delayMs: number): Promise<void> => new Promise((resolve) => {
    setTimeout(resolve, delayMs);
});

/**
 * Double the delay after each failed attempt, starting with attempt one.
 * @param attempt Number of the attempt that just failed.
 * @return Milliseconds to wait before retrying.
 */
const getNotionRetryDelayMs = (attempt: number): number => NOTION_QUERY_RETRY_DELAY_MS * (2 ** (attempt - 1));

/**
 * Treat non-object exceptions as failures without an HTTP status or network code.
 * @param error Value thrown by the Notion client or its network transport.
 * @return The error object, or an empty object for a primitive or null.
 */
const getNotionErrorDetails = (error: unknown): ErrorWithDetails => {
    if (!error || typeof error !== 'object') {
        return {};
    }

    return error as ErrorWithDetails;
};

/**
 * Prefer a network code or HTTP status over the full message in retry logs.
 * @param error Failure to summarize in the retry warning.
 * @return The network code, HTTP status, error message or a fallback label, in that order.
 */
const getNotionErrorSummary = (error: unknown): string => {
    const errorDetails = getNotionErrorDetails(error);

    const code = errorDetails.code ?? errorDetails.cause?.code;

    if (code) {
        return code;
    }

    if (errorDetails.status) {
        return `HTTP ${errorDetails.status}`;
    }

    if (errorDetails.message) {
        return errorDetails.message;
    }

    return 'unknown error';
};

/**
 * Identify transient network failures, rate limits and server errors.
 * @param error Failure that interrupted the current Notion request.
 * @return True if a transient error code, HTTP 429 or a server error warrants another attempt.
 */
export const isRetryableNotionError = (error: unknown): boolean => {
    const errorDetails = getNotionErrorDetails(error);

    const codes = [errorDetails.code, errorDetails.cause?.code];

    if (codes.some((code) => code !== undefined && RETRYABLE_NOTION_ERROR_CODES.has(code))) {
        return true;
    }

    return errorDetails.status !== undefined && (errorDetails.status === 429 || errorDetails.status >= 500);
};

/**
 * Retry a repeatable Notion operation and propagate the last failure when attempts run out.
 * @param operation Request that can safely run again after a partial failure.
 * @param label Operation name to include in retry warnings.
 * @param options Overrides for the attempt limit, backoff and wait function.
 * @return The result of the first successful attempt.
 */
export const withNotionRetry = async <T>(
    operation: () => Promise<T>,
    label: string,
    options: NotionRetryOptions = {},
): Promise<T> => {
    const attempts = options.attempts ?? NOTION_QUERY_ATTEMPTS;
    const getDelayMs = options.getDelayMs ?? getNotionRetryDelayMs;
    const sleepFn = options.sleep ?? sleep;

    const run = async (attempt: number): Promise<T> => {
        try {
            return await operation();
        } catch (error) {
            if (attempt >= attempts || !isRetryableNotionError(error)) {
                throw error;
            }

            const delayMs = getDelayMs(attempt);

            // eslint-disable-next-line no-console
            console.warn(
                `${label} failed with ${getNotionErrorSummary(error)} `
                + `(attempt ${attempt}/${attempts}). Retrying in ${delayMs}ms.`,
            );

            await sleepFn(delayMs);
            return run(attempt + 1);
        }
    };

    return run(1);
};

/**
 * Collect all pages, restarting the query if pagination fails with a transient error.
 * @param parameters Notion database ID and query options for the first page.
 * @param label Query name to include in retry warnings.
 * @return Results from all pages in the order Notion returned them.
 */
const queryDatabase = async (
    parameters: QueryDatabaseParameters,
    label: string,
): Promise<QueryDatabaseResponse['results']> => withNotionRetry(
    () => collectPaginatedAPI(notion.databases.query, parameters),
    label,
);

const TeamMembersColumn = {
    Name: 'Name',
    SlackId: 'Slack ID',
    DutyObserver: 'Duty observer',
    Enabled: 'Enabled',
};

const VacationsColumn = {
    TeamMembers: 'Team members',
    Date: 'Date',
};

const PairSessionsColumn = {
    TeamMembers: 'Team members',
    Date: 'Date',
    Status: 'Status',
};

/**
 * Read duty settings while allowing pairing-only teammates to omit their Slack ID.
 * @param page Notion roster entry with the teammate's name and duty settings.
 * @return The teammate's identity and whether they receive alerts every week.
 */
export const parseTeamMember = (page: PageObjectResponse): TeamMember => {
    const nameProperty = page.properties[TeamMembersColumn.Name];
    const slackProperty = page.properties[TeamMembersColumn.SlackId];
    const observerProperty = page.properties[TeamMembersColumn.DutyObserver];
    const dutyObserver = observerProperty?.type === 'checkbox' && observerProperty.checkbox;

    const title = nameProperty?.type === 'title' ? nameProperty.title : [];
    const name = title.map((part) => part.plain_text).join('').trim() || 'Unknown';
    const slackId = slackProperty?.type === 'rich_text'
        ? slackProperty.rich_text.map((part) => part.plain_text).join('').trim()
        : '';
    // Slack accepts comma-separated lists, but each row must identify one person.
    if (slackId && !/^[UW][A-Z0-9]+$/.test(slackId)) {
        throw new Error(`Invalid Slack ID for ${name} in Notion`);
    }

    if (dutyObserver && !slackId) {
        throw new Error(`Missing Slack ID for duty observer ${name} in Notion`);
    }

    return { id: page.id, name, slackId, dutyObserver };
};

/**
 * Read the enabled roster entries from Notion.
 * @return Teammates eligible for pairing before vacation checks, including those without Slack IDs.
 */
const getTeamMembers = async (): Promise<TeamMember[]> => {
    const blocks = await queryDatabase({
        database_id: TEAM_MEMBERS_TABLE_ID,
        filter: {
            property: TeamMembersColumn.Enabled,
            checkbox: { equals: true },
        },
    }, 'Query team members');

    return blocks
        .filter((block): block is PageObjectResponse => block.object === 'page')
        .map(parseTeamMember);
};

/**
 * Inclusive Notion date range linked to the teammate taking time off.
 */
export interface Vacation {
    /**
     * Notion page ID of the vacation record.
     */
    id: string;

    /**
     * Roster page ID of the teammate taking time off.
     */
    memberId: string;

    /**
     * First day off, including the full day even if Notion supplies a time.
     */
    start: string;

    /**
     * Last day off, inclusive, or null for a single day.
     */
    end: string | null;
}

const VACATIONS_LOOKAHEAD_DAYS = 7;

/**
 * Builds the filter for vacations that start before a week from `now`.
 * There is deliberately no lower bound: ongoing vacations must be returned too.
 * `getAvailableTeamMembers` counts the days they take from the current week.
 * @param now Reference time for the seven-day lookahead.
 * @return A Notion date filter with an exclusive upper bound and no lower bound.
 */
export const buildVacationsFilter = (now: Date): QueryDatabaseParameters['filter'] => ({
    property: 'Date',
    date: { before: addDays(now, VACATIONS_LOOKAHEAD_DAYS).toISOString() },
});

/**
 * Read a vacation and its owner from Notion.
 * @param page Vacation record with a date range and a team member relation.
 * @return The vacation dates and teammate ID, with a null end date for a single day off.
 */
export const parseVacation = (page: PageObjectResponse): Vacation => {
    const memberIdProperty = page.properties[VacationsColumn.TeamMembers];
    const dateProperty = page.properties[VacationsColumn.Date];

    const memberId = memberIdProperty?.type === 'relation' && memberIdProperty.relation.length > 0
        ? memberIdProperty.relation[0].id
        : 'Unknown';
    const start = dateProperty?.type === 'date' && dateProperty.date?.start
        ? dateProperty.date.start
        : 'Unknown';
    const end = dateProperty?.type === 'date' && dateProperty.date?.end
        ? dateProperty.date.end
        : null;

    return {
        id: page.id,
        memberId,
        start,
        end,
    };
};

/**
 * Load past and ongoing vacations and those starting within the next seven days.
 * @param now Reference time for the vacation query cutoff.
 * @return Vacation records for all teammates, including past weeks needed to replay duty.
 */
const getVacations = async (now: Date): Promise<Vacation[]> => {
    const blocks = await queryDatabase({
        database_id: VACATIONS_TABLE_ID,
        filter: buildVacationsFilter(now),
    }, 'Query vacations');

    return blocks
        .filter((block): block is PageObjectResponse => block.object === 'page')
        .map(parseVacation);
};

/**
 * Session date and member references used to reconstruct pairing history.
 */
export interface PairSession {
    /**
     * Notion page ID used to exclude a session when previewing a rerun.
     */
    id: string;

    /**
     * Participants linked through the session's team member relation.
     */
    members: BaseTeamMember[];

    /**
     * Session date from Notion used to calculate how much the pairing counts as a repeat.
     */
    date: string;
}

/**
 * Read the participants and date of a pairing session.
 * @param page Notion session record with a date and team member relations.
 * @return The session ID, participant references and start date.
 */
export const parsePairSession = (page: PageObjectResponse): PairSession => {
    const membersProperty = page.properties[PairSessionsColumn.TeamMembers];
    const dateProperty = page.properties[PairSessionsColumn.Date];

    if (membersProperty?.type !== 'relation' || dateProperty?.type !== 'date' || !dateProperty.date) {
        throw new Error(`Pair session ${page.id} has no "${PairSessionsColumn.TeamMembers}" relation or no date`);
    }

    return {
        id: page.id,
        members: membersProperty.relation.map((member) => ({ id: member.id })),
        date: dateProperty.date.start,
    };
};

/**
 * Load pairing history from Notion.
 * @param now Exclusive upper bound on the session date.
 * @return Earlier sessions, including any that the caller may exclude for a rerun.
 */
const getPreviousPairSessions = async (now: Date): Promise<PairSession[]> => {
    const blocks = await queryDatabase({
        database_id: PAIR_SESSIONS_TABLE_ID,
        filter: {
            property: PairSessionsColumn.Date,
            date: {
                before: now.toISOString(),
            },
        },
    }, 'Query previous pair sessions');

    return blocks
        .filter((block): block is PageObjectResponse => block.object === 'page')
        .map(parsePairSession);
};

/**
 * Create a planned session in Notion for today.
 * @param pair Teammates whose roster pages the session links to.
 * @return Notion's response for the newly created session page.
 */
const addPairSession = async (pair: Pair<TeamMember>): Promise<CreatePageResponse> => {
    const today = new Date();
    const dateString = format(today, 'yyyy-MM-dd');

    const response = await notion.pages.create({
        parent: { database_id: PAIR_SESSIONS_TABLE_ID },
        properties: {
            [PairSessionsColumn.TeamMembers]: {
                relation: [
                    { id: pair[0].id },
                    { id: pair[1].id },
                ],
            },
            [PairSessionsColumn.Status]: {
                type: 'select',
                select: {
                    name: 'Planned',
                },
            },
            [PairSessionsColumn.Date]: {
                type: 'date',
                date: {
                    start: dateString,
                },
            },
        },
    });

    return response;
};

/**
 * Create the planned sessions in parallel.
 * @param pairs Weekly assignments, one per new Notion session.
 * @return A promise that resolves once Notion has created every session.
 */
export const addPairSessions = async (pairs: Pair<TeamMember>[]): Promise<void> => {
    const promises = pairs.map((pair) => addPairSession(pair));
    await Promise.all(promises);
};

/**
 * Builds the filter for pair sessions created since the start of the current week (Monday).
 * It filters by creation time, not by the `Date` property: teammates move `Date` to the day
 * the session actually took place, so a late session from last week can be dated this week.
 * @param now Date whose local Monday marks the start of the search.
 * @return A creation-time filter starting at midnight on Monday in the local time zone.
 */
export const buildCurrentWeekSessionsFilter = (now: Date): QueryDatabaseParameters['filter'] => ({
    timestamp: 'created_time',
    created_time: { on_or_after: startOfWeek(now, { weekStartsOn: 1 }).toISOString() },
});

/**
 * Return the IDs of pages created by a particular Notion user.
 * @param pages Candidate pages with their creator IDs.
 * @param userId Notion user or integration ID to match.
 * @return Matching page IDs in input order.
 */
export const getIdsCreatedBy = (pages: Pick<PageObjectResponse, 'id' | 'created_by'>[], userId: string): string[] => {
    return pages
        .filter((page) => page.created_by.id === userId)
        .map((page) => page.id);
};

/**
 * Check for an earlier run without counting manually created sessions.
 * @param now Date in the week to check for an earlier run.
 * @return IDs of sessions the integration created this week, or an empty list if none exist.
 */
export const getSessionIdsGeneratedThisWeek = async (now: Date): Promise<string[]> => {
    const [bot, blocks] = await Promise.all([
        withNotionRetry(() => notion.users.me({}), 'Get integration user'),
        queryDatabase({
            database_id: PAIR_SESSIONS_TABLE_ID,
            filter: buildCurrentWeekSessionsFilter(now),
        }, 'Query pair sessions created this week'),
    ]);

    return getIdsCreatedBy(
        blocks.filter((block): block is PageObjectResponse => 'created_by' in block),
        bot.id,
    );
};

/**
 * Past session scored by its age relative to the week being planned.
 */
interface WeightedPairSession {
    /**
     * Notion page ID of the original session.
     */
    id: string;

    /**
     * Participants whose pairing and individual totals include this session.
     */
    members: BaseTeamMember[];

    /**
     * Contribution to the repeat score after discounting the session's age.
     */
    weight: number;
}

// A session counts half as much with every `HISTORY_HALF_LIFE_WEEKS` weeks of age
const HISTORY_HALF_LIFE_WEEKS = 4;

// Weight of a session held today. Weights are integers, so equal histories give exactly equal scores.
const SESSION_WEIGHT_SCALE = 1000;

/**
 * Returns how much a session held on `date` counts as a repeat at `now`.
 * Recent sessions weigh more than old ones, so the search prefers the pairs that have not met for longest
 * instead of evening out the totals of the whole history.
 * @param date ISO date of the session from Notion.
 * @param now Reference date for calculating the age of the session.
 * @return An integer repeat score that halves every four weeks and rounds to zero for old sessions.
 */
export const getSessionWeight = (date: string, now: Date): number => {
    const ageWeeks = Math.max(0, differenceInCalendarDays(now, parseISO(date))) / 7;
    return Math.round(SESSION_WEIGHT_SCALE * 0.5 ** (ageWeeks / HISTORY_HALF_LIFE_WEEKS));
};

/**
 * Build a pair key independent of participant order.
 * @param members Participants identified by their Notion roster IDs.
 * @return The sorted IDs joined by a colon.
 */
function createPairKey(members: BaseTeamMember[]): string {
    return members.map((m) => m.id).sort().join(':');
}

/**
 * Sum the history weights for each pair.
 * @param previousSessions Past sessions weighted by age.
 * @return Total repeat score by order-independent pair key.
 */
function createPairWeightsMap(previousSessions: WeightedPairSession[]): Map<string, number> {
    const weights = new Map<string, number>();
    previousSessions.forEach((session) => {
        const key = createPairKey(session.members);
        weights.set(key, (weights.get(key) || 0) + session.weight);
    });
    return weights;
}

/**
 * Sum each teammate's history weights to break ties when someone has to sit out.
 * @param previousSessions Past sessions weighted by age.
 * @return Total participation weight by teammate ID.
 */
function createMemberWeightsMap(previousSessions: WeightedPairSession[]): Map<string, number> {
    const weights = new Map<string, number>();
    previousSessions.forEach((session) => {
        session.members.forEach((member) => {
            weights.set(member.id, (weights.get(member.id) || 0) + session.weight);
        });
    });
    return weights;
}

/**
 * Candidate pairs and their total repeat score for a subset of the team.
 */
interface PairingResult<T extends BaseTeamMember> {
    /**
     * Partner assignments for the subset of teammates being evaluated.
     */
    pairs: Pair<T>[];

    /**
     * Sum of the pairs' repeat weights. Lower scores win.
     */
    score: number;

    /**
     * Teammate left without a partner when the subset has an odd size.
     */
    sitOut?: T;
}

/**
 * History weights and cached results shared within a single pairing search.
 */
interface PairingContext<T extends BaseTeamMember> {
    /**
     * Total repeat weight keyed by the pair's sorted member IDs.
     */
    pairWeightsMap: Map<string, number>;

    /**
     * Participation weight by member ID used to break ties when choosing who sits out.
     */
    memberWeightsMap: Map<string, number>;

    /**
     * Best pairing for each set of remaining teammates, keyed by sorted member IDs.
     */
    cache: Map<string, PairingResult<T>>;
}

/**
 * Compares pairings: the lower repeat score wins.
 * On equal scores, the one whose sit-out member has the larger total weight of previous sessions wins,
 * then the one with the smaller id.
 * On ties this spreads the sit-outs instead of leaving out the first member every week.
 * @param a Candidate pairing to evaluate.
 * @param b Best pairing found so far.
 * @param memberWeightsMap Total past session weight by teammate ID.
 * @return True if the candidate should replace the best pairing found so far.
 */
function isBetterPairing<T extends BaseTeamMember>(
    a: PairingResult<T>,
    b: PairingResult<T>,
    memberWeightsMap: Map<string, number>,
): boolean {
    if (a.score !== b.score) {
        return a.score < b.score;
    }

    if (!a.sitOut || !b.sitOut) {
        return false;
    }

    const aWeight = memberWeightsMap.get(a.sitOut.id) || 0;
    const bWeight = memberWeightsMap.get(b.sitOut.id) || 0;
    if (aWeight !== bWeight) {
        return aWeight > bWeight;
    }

    return a.sitOut.id < b.sitOut.id;
}

/**
 * Finds the pairing of `members` with the lowest total weight of the past sessions of its pairs.
 * With an odd number of members, one member stays unpaired; see `isBetterPairing` for how they are chosen.
 *
 * The best pairing of a set of members does not depend on how the other members were paired,
 * so results are cached per set of remaining members.
 * @param members Teammates still available in this branch of the search.
 * @param context History weights and cached pairings shared across recursive calls.
 * @return The best pairs, their combined repeat score and the teammate sitting out, if any.
 */
function findOptimalPairs<T extends BaseTeamMember>(
    members: T[],
    context: PairingContext<T>,
): PairingResult<T> {
    if (members.length === 0) {
        return { pairs: [], score: 0 };
    }

    if (members.length === 1) {
        return { pairs: [], score: 0, sitOut: members[0] };
    }

    const cacheKey = members.map((m) => m.id).sort().join('|');
    const cached = context.cache.get(cacheKey);
    if (cached) {
        return cached;
    }

    const [first, ...rest] = members;

    // With an odd count, the first member may be the one who stays unpaired
    let best: PairingResult<T> = members.length % 2 === 1
        ? { ...findOptimalPairs(rest, context), sitOut: first }
        : { pairs: [], score: Number.POSITIVE_INFINITY };

    rest.forEach((partner, index) => {
        const pair: Pair<T> = [first, partner];
        const result = findOptimalPairs(rest.filter((_, i) => i !== index), context);
        const candidate: PairingResult<T> = {
            pairs: [pair, ...result.pairs],
            score: (context.pairWeightsMap.get(createPairKey(pair)) || 0) + result.score,
            sitOut: result.sitOut,
        };

        if (isBetterPairing(candidate, best, context.memberWeightsMap)) {
            best = candidate;
        }
    });

    context.cache.set(cacheKey, best);
    return best;
}

/**
 * Choose weekly pairs that minimize the total repeat score.
 * @param availableTeamMembers Teammates eligible for pairing this week.
 * @param previousSessions Past sessions weighted by age, excluding any sessions ignored for a rerun.
 * @return Pairs covering every eligible teammate except one when the roster size is odd.
 */
export const generatePairProgrammingSessions = <T extends BaseTeamMember>(
    availableTeamMembers: T[],
    previousSessions: WeightedPairSession[],
): Pair<T>[] => findOptimalPairs(availableTeamMembers, {
    pairWeightsMap: createPairWeightsMap(previousSessions),
    memberWeightsMap: createMemberWeightsMap(previousSessions),
    cache: new Map(),
}).pairs;

const WORKING_DAYS_IN_WEEK = 5;

// A member on vacation for at least this many working days of the week gets no pair
const MIN_VACATION_DAYS_TO_SKIP_WEEK = 3;

/**
 * Return the local dates from Monday through Friday as `yyyy-MM-dd`.
 * @param now Date in the week to enumerate.
 * @return Five dates in chronological order, starting on Monday.
 */
const getWorkingDays = (now: Date): string[] => {
    const monday = startOfWeek(now, { weekStartsOn: 1 });
    return Array.from({ length: WORKING_DAYS_IN_WEEK }, (_, index) => format(addDays(monday, index), 'yyyy-MM-dd'));
};

/**
 * Whether the vacation covers the calendar day. Both ends are inclusive.
 * Only the date part of a Notion date value counts, so a vacation entered with a time
 * covers its first and last day in full.
 * @param vacation Time off with an inclusive start and an optional end date.
 * @param day Local calendar date to check in `yyyy-MM-dd` format.
 * @return True if the teammate is away on that date, including either endpoint.
 */
const coversDay = (vacation: Vacation, day: string): boolean => {
    const start = vacation.start.slice(0, 10);
    const end = (vacation.end ?? vacation.start).slice(0, 10);
    return start <= day && day <= end;
};

/**
 * Returns team members who get a pair in the week of `now`:
 * those on vacation for fewer than `MIN_VACATION_DAYS_TO_SKIP_WEEK` of its working days.
 * The whole week counts, whichever day the run happens on, and the days of several vacations add up.
 * @param teamMembers Roster to check for pairing eligibility.
 * @param vacations Time off linked to teammates by their Notion IDs.
 * @param now Date in the workweek to check.
 * @return Teammates eligible for pairing in roster order, including anyone who may sit out.
 */
export const getAvailableTeamMembers = <T extends BaseTeamMember>(
    teamMembers: T[],
    vacations: Vacation[],
    now: Date,
): T[] => {
    const workingDays = getWorkingDays(now);

    return teamMembers.filter((teamMember) => {
        const memberVacations = vacations.filter((vacation) => vacation.memberId === teamMember.id);
        const vacationDays = workingDays.filter((day) => memberVacations.some((vacation) => coversDay(vacation, day)));
        return vacationDays.length < MIN_VACATION_DAYS_TO_SKIP_WEEK;
    });
};

// A fixed Monday and stable Notion page IDs make reruns independent of query order.
const FIRST_DUTY_MONDAY = '2026-12-14';

/**
 * Replay the weekly rotation, skipping teammates without a Slack ID or full-week availability.
 * @param teamMembers Enabled roster entries used to reconstruct the rotation.
 * @param vacations Time off covering past and current turns in the rotation.
 * @param now Date in the final week of the rotation to replay.
 * @return The teammate on duty for that week, or null if the rotation has not started or nobody qualifies.
 */
const getDuty = (teamMembers: TeamMember[], vacations: Vacation[], now: Date): TeamMember | null => {
    const roster = teamMembers.filter((member) => member.slackId).sort((a, b) => a.id.localeCompare(b.id));
    const namesBySlackId = new Map<string, string>();
    for (const { slackId, name } of roster) {
        const previous = namesBySlackId.get(slackId);
        if (previous !== undefined) {
            throw new Error(`Duplicate Slack ID ${slackId} for ${previous} and ${name} in Notion`);
        }
        namesBySlackId.set(slackId, name);
    }

    // Replay past weeks so the next turn follows the person who covered a vacation.
    let next = 0;
    let duty: TeamMember | null = null;
    for (let monday = parseISO(FIRST_DUTY_MONDAY); monday <= now; monday = addWeeks(monday, 1)) {
        const days = getWorkingDays(monday);
        duty = null;
        for (let i = 0; i < roster.length; i += 1) {
            const member = roster[next];
            next = (next + 1) % roster.length;
            const away = vacations.some((v) => v.memberId === member.id && days.some((day) => coversDay(v, day)));
            if (!away) {
                duty = member;
                break;
            }
        }
    }
    return duty;
};

/**
 * Roster, availability and session history for the week containing `now`.
 */
interface PairingPlanInput {
    /**
     * Enabled roster entries before checking vacations and duty eligibility.
     */
    teamMembers: TeamMember[];

    /**
     * Time off used to check pairing availability and replay past duty assignments.
     */
    vacations: Vacation[];

    /**
     * Session history before exclusions and age weighting.
     */
    previousPairSessions: PairSession[];

    /**
     * Session page IDs to omit so a preview can reproduce this week's original plan.
     */
    ignoredSessionIds: string[];

    /**
     * Reference date for the workweek, duty rotation and session weights.
     */
    now: Date;
}

/**
 * Compute this week's pairs, absences, unpaired teammates and duty assignment.
 * @param input Roster, vacations, session history, excluded session IDs and reference date.
 * @return The weekly plan before any Notion or Slack updates.
 */
export const buildPairingPlan = (input: PairingPlanInput): PairingPlan => {
    const {
        teamMembers,
        vacations,
        previousPairSessions,
        ignoredSessionIds,
        now,
    } = input;

    const available = getAvailableTeamMembers(teamMembers, vacations, now);
    const availableIds = new Set(available.map((member) => member.id));
    const history = previousPairSessions
        .filter((session) => !ignoredSessionIds.includes(session.id))
        .map((session) => ({ ...session, weight: getSessionWeight(session.date, now) }));
    const pairs = generatePairProgrammingSessions(available, history);
    const pairedIds = new Set(pairs.flat().map((member) => member.id));
    const duty = getDuty(teamMembers, vacations, now);

    return {
        duty,
        dutyGroup: teamMembers.filter((member) => member.dutyObserver || member.id === duty?.id),
        pairs,
        unpaired: available.filter((member) => !pairedIds.has(member.id)),
        onVacation: teamMembers.filter((member) => !availableIds.has(member.id)),
    };
};

/**
 * Load the Notion records needed to plan the week.
 * @param now Date that determines the workweek and the cutoff for session history.
 * @param ignoredSessionIds Notion session IDs to exclude when previewing an existing plan.
 * @return The weekly pairings and duty assignment computed from the filtered history and roster.
 */
export const getPairingPlan = async (now: Date, ignoredSessionIds: string[]): Promise<PairingPlan> => {
    const teamMembers = await getTeamMembers();
    const vacations = await getVacations(now);
    const previousPairSessions = await getPreviousPairSessions(now);

    return buildPairingPlan({
        teamMembers,
        vacations,
        previousPairSessions,
        ignoredSessionIds,
        now,
    });
};
