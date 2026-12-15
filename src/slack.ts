import { Block, WebClient } from '@slack/web-api';

import { DutyAssignment, Pair, PairingPlan, TeamMember } from './types';
import { SLACK_CHANNEL } from './config';

import 'dotenv/config';

const web = new WebClient(process.env.SLACK_TOKEN);

export const updateDutyGroup = async ({ groupId, userId }: DutyAssignment): Promise<void> => {
    const { usergroup } = await web.usergroups.users.update({ usergroup: groupId, users: userId });
    if (usergroup?.id !== groupId || usergroup.users?.length !== 1 || usergroup.users[0] !== userId) {
        throw new Error('Slack did not confirm the expected duty group membership.');
    }
};

const dutyText = (duty: DutyAssignment | null): string => (duty
    ? `On duty this week: <@${duty.userId}>`
    : 'On duty this week: nobody available. The Slack group is unchanged.');

/**
 * Builds the line naming the members left without a pair
 * @param unpaired
 */
const buildUnpairedText = (unpaired: TeamMember[]): string => {
    return `No pair this week: ${unpaired.map((member) => member.name).join(', ')}`;
};

/**
 * Builds a rich message to publish to Slack
 */
export const buildRichMessage = (
    pairs: Pair<TeamMember>[],
    unpaired: TeamMember[],
    duty?: DutyAssignment | null,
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

    if (duty !== undefined) {
        blocks.push({ type: 'section', text: { type: 'mrkdwn', text: dutyText(duty) } });
    }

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
 * Builds a simple message to publish to Slack
 */
export const buildSimpleMessage = (
    pairs: Pair<TeamMember>[],
    unpaired: TeamMember[],
    duty?: DutyAssignment | null,
): string => {
    const result = ['Current week pairs:'];
    pairs.forEach((pair, idx) => {
        const pairText = `${idx + 1}. ${pair[0].name} & ${pair[1].name}`;
        result.push(pairText);
    });
    if (unpaired.length > 0) {
        result.push(buildUnpairedText(unpaired));
    }
    if (duty !== undefined) {
        result.push(dutyText(duty));
    }
    result.push('cc @extensions');
    return result.join('\n');
};

/**
 * Publishes a message to Slack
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
