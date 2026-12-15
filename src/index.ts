import { addPairSessions, getPairingPlan, getSessionIdsGeneratedThisWeek } from './notion';
import { publishToSlack, updateDutyGroup } from './slack';
import { PairingPlan } from './types';

/**
 * Controls whether the weekly plan may change Notion and Slack.
 */
export interface RunOptions {
    /**
     * Print the plan without changing Notion or Slack.
     */
    dryRun: boolean;
}

/**
 * Write a status message to the CLI and GitHub Actions log.
 * @param message Run status or plan to print.
 */
const log = (message: string): void => {
    // eslint-disable-next-line no-console
    console.log(message);
};

/**
 * Format the weekly plan for the run log.
 * @param plan Pairings, absences and duty assignment for the selected week.
 * @return A multiline summary with numbered pairs and the duty status.
 */
export const describePlan = (plan: PairingPlan): string => {
    const names = (members: { name: string }[]): string => members.map((member) => member.name).join(', ');
    const lines = ['Pairs:'];

    plan.pairs.forEach((pair, idx) => {
        lines.push(`${idx + 1}. ${pair[0].name} & ${pair[1].name}`);
    });

    if (plan.pairs.length === 0) {
        lines.push('(none)');
    }

    if (plan.unpaired.length > 0) {
        lines.push(`No pair this week: ${names(plan.unpaired)}`);
    }

    if (plan.onVacation.length > 0) {
        lines.push(`On vacation: ${names(plan.onVacation)}`);
    }

    lines.push(`On duty: ${plan.duty?.name ?? 'nobody available'}`);
    lines.push(`Duty group: ${plan.dutyGroup.length ? names(plan.dutyGroup) : 'unchanged'}`);

    return lines.join('\n');
};

/**
 * Preview the week or publish it once, skipping weeks with existing bot-created sessions.
 * @param options Settings for this run.
 * @param options.dryRun Print the plan without writing to Notion or Slack.
 * @return A promise that resolves when the run completes or skips an already planned week.
 */
export const main = async ({ dryRun }: RunOptions): Promise<void> => {
    const now = new Date();
    const generatedIds = await getSessionIdsGeneratedThisWeek(now);

    if (generatedIds.length > 0 && !dryRun) {
        log(`Pairs for this week are already generated (${generatedIds.length} sessions in Notion). Nothing to do.`);
        log('If an earlier run failed half-way, or to regenerate the pairs, '
            + 'move this week\'s generated sessions to the trash in Notion and run again.');
        return;
    }

    // Only a dry run gets here with generated sessions. They are left out of the history:
    // otherwise the search would avoid this week's own pairs and print a different plan.
    const plan = await getPairingPlan(now, generatedIds);
    log(describePlan(plan));

    if (dryRun) {
        log('Dry run: Notion and Slack are unchanged.');
        if (generatedIds.length > 0) {
            log(`${generatedIds.length} sessions are already generated this week, so a real run would do nothing. `
                + 'The plan above leaves them out of the history: it is what this code would generate for this week.');
        }
        return;
    }

    // A failed Slack update must be retryable before the Notion rerun guard takes effect.
    if (plan.dutyGroup.length > 0) {
        await updateDutyGroup(plan.dutyGroup.map((member) => member.slackId));
    }

    if (plan.pairs.length === 0) {
        log('Fewer than two members are available: no pair sessions or announcement.');
        return;
    }

    await addPairSessions(plan.pairs);
    await publishToSlack(plan);
};
