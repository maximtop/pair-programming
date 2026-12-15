import { buildPairingPlan, Vacation } from '../src/notion';
import { PairingPlan, TeamMember } from '../src/types';

const team = ['bob', 'alice', 'kate'].map((id) => ({ id, name: id, slackId: `U${id.toUpperCase()}` }));

const plan = (
    day: number,
    vacations: Vacation[] = [],
    teamMembers: TeamMember[] = team,
): PairingPlan => buildPairingPlan({
    now: new Date(2026, 11, day, 15),
    teamMembers,
    vacations,
    previousPairSessions: [],
    ignoredSessionIds: [],
});

describe('weekly duty', () => {
    const friday = { id: 'v1', memberId: 'alice', start: '2026-12-18', end: null };

    it('keeps both observers in the group without duplicating an observer on duty', () => {
        const roster = team.map((member) => ({ ...member, dutyObserver: member.id !== 'bob' }));
        const first = plan(14, [], roster);
        expect(first.duty?.name).toBe('alice');
        expect(first.dutyGroup.map((member) => member.name).sort()).toEqual(['alice', 'kate']);

        const second = plan(21, [], roster);
        expect(second.duty?.name).toBe('bob');
        expect(second.dutyGroup.map((member) => member.name).sort()).toEqual(['alice', 'bob', 'kate']);
    });

    it('keeps observers on vacation in the group even when nobody can take duty', () => {
        const roster = team.map((member) => ({ ...member, dutyObserver: member.id === 'alice' }));
        const vacations = team.map(({ id }) => ({ ...friday, start: '2026-12-14', end: friday.start, memberId: id }));
        const result = plan(14, vacations, roster);
        expect(result.duty).toBeNull();
        expect(result.dutyGroup.map((member) => member.name)).toEqual(['alice']);
    });

    it('rotates by Notion page ID every Monday, independently of Notion row order', () => {
        expect(plan(14).duty?.slackId).toBe('UALICE');
        expect(plan(20, [], [...team].reverse()).duty).toEqual(plan(14).duty);
        expect(plan(21).duty?.slackId).toBe('UBOB');
        expect(plan(28).duty?.slackId).toBe('UKATE');
        expect(plan(35).duty?.slackId).toBe('UALICE');
    });

    it('skips a single day off for duty only and advances past the substitute next week', () => {
        const monday = plan(14, [friday]);
        expect(monday.duty?.slackId).toBe('UBOB');
        expect(monday.onVacation).toEqual([]);
        expect(monday.pairs).toEqual(plan(14).pairs);
        expect(plan(21, [friday]).duty?.slackId).toBe('UKATE');
    });

    it('ignores weekends but covers vacations spanning the week boundary', () => {
        const weekend = { ...friday, start: '2026-12-19', end: '2026-12-20' };
        expect(plan(14, [weekend]).duty?.slackId).toBe('UALICE');
        expect(plan(14, [{ ...weekend, start: '2026-12-13', end: '2026-12-14' }]).duty?.slackId).toBe('UBOB');
    });

    it('does not consume a turn if everyone is away', () => {
        const vacations = team.map(({ id }) => ({ ...friday, memberId: id }));
        expect(plan(14, vacations).duty).toBeNull();
        expect(plan(21, vacations).duty?.slackId).toBe('UALICE');
    });

    it('clears the previous assignment for an uncovered week and resumes with the next developer', () => {
        const vacations = team.map(({ id }) => ({ ...friday, memberId: id, start: '2026-12-21' }));
        expect(plan(14, vacations).duty?.slackId).toBe('UALICE');

        const uncovered = plan(21, vacations);
        expect(uncovered.duty).toBeNull();
        expect(uncovered.dutyGroup).toEqual([]);
        expect(plan(28, vacations).duty?.slackId).toBe('UBOB');
    });

    it('includes newly enabled members automatically and keeps people without IDs in pairing', () => {
        const newcomer = { id: 'a', name: 'New', slackId: 'UNEW' };
        const noId = { id: '0', name: 'Missing', slackId: '' };
        const result = plan(14, [], [team[0], newcomer, noId, team[1]]);
        expect(result.duty).toEqual(newcomer);
        expect(result.pairs.flat()).toContainEqual(noId);
        expect(plan(14, [], [noId]).duty).toBeNull();
    });

    it('identifies both teammates sharing a Slack ID', () => {
        const duplicate = { ...team[0], id: 'other', name: 'Chris' };
        expect(() => plan(14, [], [...team, duplicate])).toThrow('Duplicate Slack ID UBOB for bob and Chris');
    });
});
