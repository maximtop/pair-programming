import { WebAPIPlatformError, WebClient } from '@slack/web-api';

import { DUTY_GROUP_ID } from '../src/config';
import { buildRichMessage, buildSimpleMessage, updateDutyGroup } from '../src/slack';
import { Pair, TeamMember } from '../src/types';

jest.mock('@slack/web-api', () => ({
    WebAPIPlatformError: jest.requireActual('@slack/web-api').WebAPIPlatformError,
    WebClient: jest.fn().mockImplementation(() => ({ usergroups: { users: { update: jest.fn() } } })),
}));

describe('slack', () => {
    const duty = { id: 'alice', slackId: 'UALICE', name: 'Alice' };
    const client = jest.mocked(WebClient).mock.results[0].value as WebClient;
    const update = jest.mocked(client.usergroups.users.update);

    beforeEach(() => {
        update.mockClear();
    });

    it('replaces the entire group with one member in a single call', async () => {
        update.mockResolvedValueOnce({ ok: true, usergroup: { id: DUTY_GROUP_ID, users: ['UALICE'] } });
        await updateDutyGroup([duty.slackId]);
        expect(update).toHaveBeenCalledWith({ usergroup: DUTY_GROUP_ID, users: 'UALICE' });
        expect(update).toHaveBeenCalledTimes(1);
    });

    it('sends the developer and observers together and accepts a reordered confirmation', async () => {
        const users = ['UBOB', 'UKATE', 'UALICE'];
        update.mockResolvedValueOnce({ ok: true, usergroup: { id: DUTY_GROUP_ID, users } });
        await updateDutyGroup(['UALICE', 'UBOB', 'UKATE']);
        expect(update).toHaveBeenLastCalledWith({ usergroup: DUTY_GROUP_ID, users: 'UALICE,UBOB,UKATE' });
    });

    it('rejects a confirmation that omits an observer even with the expected member count', async () => {
        const users = ['UALICE', 'UALICE'];
        update.mockResolvedValueOnce({ ok: true, usergroup: { id: DUTY_GROUP_ID, users } });
        await expect(updateDutyGroup(['UALICE', 'UBOB'])).rejects.toThrow(
            'Expected members [UALICE,UBOB], received [UALICE,UALICE]',
        );
    });

    it('reports the requested members and Slack error when the API rejects the update', async () => {
        update.mockRejectedValueOnce(new WebAPIPlatformError({ ok: false, error: 'invalid_user' }));
        await expect(updateDutyGroup(['UALICE', 'UBOB'])).rejects.toThrow(
            `Slack rejected group ${DUTY_GROUP_ID} with members [UALICE,UBOB] (invalid_user)`,
        );
    });

    it('preserves transport errors from Slack', async () => {
        const failure = new Error('Connection lost');
        update.mockRejectedValueOnce(failure);
        await expect(updateDutyGroup(['UALICE'])).rejects.toBe(failure);
    });

    it.each([
        undefined,
        { id: 'SOTHER', users: ['UALICE'] },
        { id: DUTY_GROUP_ID, users: ['UBOB'] },
        { id: DUTY_GROUP_ID, users: ['UALICE', 'UBOB'] },
    ])('rejects an unconfirmed group update: %j', async (usergroup) => {
        update.mockResolvedValueOnce({ ok: true, usergroup });
        await expect(updateDutyGroup([duty.slackId])).rejects.toThrow('Slack did not confirm');
    });

    describe('buildSimpleMessage', () => {
        it('builds a simple message', () => {
            const pairs: Pair<TeamMember>[] = [
                [{ name: 'Max', id: '', slackId: '' }, { name: 'Bob', id: '', slackId: '' }],
                [{ name: 'John', id: '', slackId: '' }, { name: 'Alice', id: '', slackId: '' }],
            ];
            expect(buildSimpleMessage(pairs, [], duty))
                .toBe('Current week pairs:\n1. Max & Bob\n2. John & Alice'
                    + '\nOn duty this week: <@UALICE>\ncc @extensions');
        });

        it('names the member left without a pair', () => {
            const pairs: Pair<TeamMember>[] = [
                [{ name: 'Max', id: '', slackId: '' }, { name: 'Bob', id: '', slackId: '' }],
            ];
            const unpaired: TeamMember[] = [{ name: 'Alice', id: '', slackId: '' }];

            expect(buildSimpleMessage(pairs, unpaired, duty))
                .toBe('Current week pairs:\n1. Max & Bob\nNo pair this week: Alice'
                    + '\nOn duty this week: <@UALICE>\ncc @extensions');
        });
    });

    describe('buildRichMessage', () => {
        const pairs: Pair<TeamMember>[] = [
            [{ name: 'Max', id: '', slackId: '' }, { name: 'Bob', id: '', slackId: '' }],
        ];

        const getTexts = (blocks: unknown[]): string[] => (blocks as { text?: { text: string } }[])
            .flatMap((block) => (block.text ? [block.text.text] : []));

        it('reports a gap in both formats when nobody is available', () => {
            expect(getTexts(buildRichMessage(pairs, [], null)).join(' ')).toContain('nobody available');
            expect(buildSimpleMessage(pairs, [], null)).toContain('nobody available');
        });

        it('lists the pairs', () => {
            expect(getTexts(buildRichMessage(pairs, [], duty))).toEqual([
                '*Current week pairs:*',
                '1. *Max* & *Bob*',
                'On duty this week: <@UALICE>',
                'cc @extensions',
            ]);
        });

        it('names the member left without a pair after the pairs', () => {
            const unpaired: TeamMember[] = [{ name: 'Alice', id: '', slackId: '' }];

            expect(getTexts(buildRichMessage(pairs, unpaired, duty))).toEqual([
                '*Current week pairs:*',
                '1. *Max* & *Bob*',
                'No pair this week: Alice',
                'On duty this week: <@UALICE>',
                'cc @extensions',
            ]);
        });
    });
});
