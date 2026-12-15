import { Block, WebAPIPlatformError, WebClient } from '@slack/web-api';

import { Pair, PairingPlan, TeamMember } from './types';
import { DUTY_GROUP_ID, SLACK_CHANNEL } from './config';

import 'dotenv/config';

const web = new WebClient(process.env.SLACK_TOKEN);

/**
 * Replace the duty group and check the membership regardless of Slack's response order.
 * @param userIds Unique Slack IDs of the assigned developer and any observers.
 * @return A promise that resolves once Slack confirms the exact group membership.
 */
export const updateDutyGroup = async (userIds: string[]): Promise<void> => {
    const users = userIds.join(',');
    const { usergroup } = await web.usergroups.users.update({ usergroup: DUTY_GROUP_ID, users })
        .catch((error: unknown): never => {
            if (error instanceof WebAPIPlatformError) {
                throw new Error(`Slack rejected group ${DUTY_GROUP_ID} with members [${users}] (${error.data.error})`);
            }
            throw error;
        });

    const confirmed = new Set(usergroup?.users);
    if (usergroup?.id !== DUTY_GROUP_ID || usergroup.users?.length !== userIds.length
        || !userIds.every((id) => confirmed.has(id))) {
        const returned = usergroup?.users?.join(',') ?? 'unreported';
        throw new Error(`Slack did not confirm group ${DUTY_GROUP_ID} (received ${usergroup?.id ?? 'no group'}). `
            + `Expected members [${users}], received [${returned}].`);
    }
};

/**
 * Mention only the assigned developer, even when observers also receive alerts.
 * @param duty Developer to mention, or null if nobody can cover the week.
 * @return A Slack mention with the duty label or a notice that nobody is available.
 */
const dutyText = (duty: TeamMember | null): string => (duty
    ? `On duty this week: <@${duty.slackId}>`
    : 'On duty this week: nobody available.');

/**
 * List the available teammates who sit out this week.
 * @param unpaired Teammates left over after pairing, excluding those on vacation.
 * @return The no-pair label followed by the teammates' names.
 */
const buildUnpairedText = (unpaired: TeamMember[]): string => {
    return `No pair this week: ${unpaired.map((member) => member.name).join(', ')}`;
};

/**
 * Build the Slack blocks for the weekly announcement.
 * @param pairs Session partners in display order.
 * @param unpaired Available teammates without a partner.
 * @param duty Developer to mention, or null if nobody can cover the week.
 * @return Slack blocks listing the pairs, anyone sitting out, duty status and the team mention.
 */
export const buildRichMessage = (
    pairs: Pair<TeamMember>[],
    unpaired: TeamMember[],
    duty: TeamMember | null,
): Block[] => {
    let blocks = [
        {
            type: 'section',
            text: {
                type: 'mrkdwn',
                text: '*Current week pairs:*',
            },
        },
        { type: 'divider' },
    ];

    pairs.forEach((pair, idx) => {
        const pairText = `${idx + 1}. *${pair[0].name}* & *${pair[1].name}*`;
        blocks.push({
            type: 'section',
            text: {
                type: 'mrkdwn',
                text: pairText,
            },
        });
    });

    if (unpaired.length > 0) {
        blocks.push({
            type: 'section',
            text: {
                type: 'mrkdwn',
                text: buildUnpairedText(unpaired),
            },
        });
    }

    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: dutyText(duty) } });

    blocks = blocks.concat([
        {
            type: 'divider',
        },
        {
            type: 'section',
            text: {
                type: 'mrkdwn',
                text: 'cc @extensions',
            },
        }]);

    return blocks;
};

/**
 * Build the plain-text fallback for the Slack announcement.
 * @param pairs Session partners in display order.
 * @param unpaired Available teammates without a partner.
 * @param duty Developer to mention, or null if nobody can cover the week.
 * @return The weekly announcement as newline-separated text for Slack notifications.
 */
export const buildSimpleMessage = (
    pairs: Pair<TeamMember>[],
    unpaired: TeamMember[],
    duty: TeamMember | null,
): string => {
    const result = ['Current week pairs:'];
    pairs.forEach((pair, idx) => {
        const pairText = `${idx + 1}. ${pair[0].name} & ${pair[1].name}`;
        result.push(pairText);
    });
    if (unpaired.length > 0) {
        result.push(buildUnpairedText(unpaired));
    }
    result.push(dutyText(duty), 'cc @extensions');
    return result.join('\n');
};

/**
 * Post the weekly announcement to the team channel.
 * @param plan Weekly assignments to announce.
 * @param plan.pairs Session partners in display order.
 * @param plan.unpaired Available teammates without a partner.
 * @param plan.duty Developer to mention, or null if nobody can cover the week.
 * @return A promise that resolves when Slack accepts the announcement.
 */
export const publishToSlack = async ({ pairs, unpaired, duty }: PairingPlan): Promise<void> => {
    const richMessage = buildRichMessage(pairs, unpaired, duty);
    const simpleMessage = buildSimpleMessage(pairs, unpaired, duty);

    await web.chat.postMessage({
        channel: SLACK_CHANNEL,
        text: simpleMessage,
        blocks: richMessage,
    });
};
