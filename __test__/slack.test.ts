import { WebClient } from '@slack/web-api';

import { buildRichMessage, buildSimpleMessage, updateDutyGroup } from '../src/slack';
import { Pair, TeamMember } from '../src/types';

jest.mock('@slack/web-api', () => ({
    WebClient: jest.fn().mockImplementation(() => ({ usergroups: { users: { update: jest.fn() } } })),
}));

describe('slack', () => {
    const duty = { groupId: 'SGROUP', userId: 'UALICE', name: 'Alice' };
    const client = jest.mocked(WebClient).mock.results[0].value as WebClient;
    const update = jest.mocked(client.usergroups.users.update);

    it('replaces the entire group with one member in a single call', async () => {
        update.mockResolvedValueOnce({ ok: true, usergroup: { id: 'SGROUP', users: ['UALICE'] } });
        await updateDutyGroup(duty);
        expect(update).toHaveBeenCalledWith({ usergroup: 'SGROUP', users: 'UALICE' });
        expect(update).toHaveBeenCalledTimes(1);
    });

    it.each([
        undefined,
        { id: 'SOTHER', users: ['UALICE'] },
        { id: 'SGROUP', users: ['UBOB'] },
        { id: 'SGROUP', users: ['UALICE', 'UBOB'] },
    ])('rejects an unconfirmed group update: %j', async (usergroup) => {
        update.mockResolvedValueOnce({ ok: true, usergroup });
        await expect(updateDutyGroup(duty)).rejects.toThrow('Slack did not confirm');
    });

    describe('buildSimpleMessage', () => {
        it('builds a simple message', () => {
            const pairs: Pair<TeamMember>[] = [
                [{ name: 'Max', id: '', slack: '' }, { name: 'Bob', id: '', slack: '' }],
                [{ name: 'John', id: '', slack: '' }, { name: 'Alice', id: '', slack: '' }],
            ];
            expect(buildSimpleMessage(pairs, []))
                .toBe('Current week pairs:\n1. Max & Bob\n2. John & Alice\ncc @extensions');
        });

        it('names the member left without a pair', () => {
            const pairs: Pair<TeamMember>[] = [
                [{ name: 'Max', id: '', slack: '' }, { name: 'Bob', id: '', slack: '' }],
            ];
            const unpaired: TeamMember[] = [{ name: 'Alice', id: '', slack: '' }];

            expect(buildSimpleMessage(pairs, unpaired))
                .toBe('Current week pairs:\n1. Max & Bob\nNo pair this week: Alice\ncc @extensions');
        });
    });

    describe('buildRichMessage', () => {
        const pairs: Pair<TeamMember>[] = [
            [{ name: 'Max', id: '', slack: '' }, { name: 'Bob', id: '', slack: '' }],
        ];

        const getTexts = (blocks: unknown[]): string[] => (blocks as { text?: { text: string } }[])
            .flatMap((block) => (block.text ? [block.text.text] : []));

        it('mentions the on-duty developer in both formats', () => {
            expect(getTexts(buildRichMessage(pairs, [], duty))).toContain('On duty this week: <@UALICE>');
            expect(buildSimpleMessage(pairs, [], duty)).toContain('On duty this week: <@UALICE>');
        });

        it('lists the pairs', () => {
            expect(getTexts(buildRichMessage(pairs, []))).toEqual([
                '*Current week pairs:*',
                '1. *Max* & *Bob*',
                'cc @extensions',
            ]);
        });

        it('names the member left without a pair after the pairs', () => {
            const unpaired: TeamMember[] = [{ name: 'Alice', id: '', slack: '' }];

            expect(getTexts(buildRichMessage(pairs, unpaired))).toEqual([
                '*Current week pairs:*',
                '1. *Max* & *Bob*',
                'No pair this week: Alice',
                'cc @extensions',
            ]);
        });
    });
});
