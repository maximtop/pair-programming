import { getDutyConfig } from '../src/config';
import { buildPairingPlan, Vacation } from '../src/notion';
import { PairingPlan } from '../src/types';

const teamMembers = ['bob', 'alice', 'kate'].map((slack) => ({ id: slack, name: slack, slack }));
const config = {
    groupId: 'SGROUP',
    firstMonday: '2026-12-14',
    members: { alice: 'UALICE', bob: 'UBOB', kate: 'UKATE' },
};

const plan = (day: number, vacations: Vacation[] = []): PairingPlan => buildPairingPlan({
    now: new Date(2026, 11, day, 15),
    dutyConfig: getDutyConfig(JSON.stringify(config)),
    teamMembers,
    vacations,
    previousPairSessions: [],
    ignoredSessionIds: [],
});

describe('weekly duty', () => {
    const friday = { id: 'v1', memberId: 'alice', start: '2026-12-18', end: null };

    it('rotates in configured order every Monday, independently of Notion row order', () => {
        expect(plan(13).duty).toBeUndefined();
        expect(plan(14).duty).toEqual({ groupId: 'SGROUP', userId: 'UALICE', name: 'alice' });
        expect(plan(20).duty).toEqual(plan(14).duty);
        expect(plan(21).duty?.userId).toBe('UBOB');
        expect(plan(28).duty?.userId).toBe('UKATE');
        expect(plan(35).duty?.userId).toBe('UALICE');
    });

    it('skips a single day off for duty only and advances past the substitute next week', () => {
        const monday = plan(14, [friday]);
        expect(monday.duty?.userId).toBe('UBOB');
        expect(monday.onVacation).toEqual([]);
        expect(monday.pairs).toEqual(plan(14).pairs);
        expect(plan(21, [friday]).duty?.userId).toBe('UKATE');
    });

    it('ignores weekends but covers vacations spanning the week boundary', () => {
        const weekend = { ...friday, start: '2026-12-19', end: '2026-12-20' };
        expect(plan(14, [weekend]).duty?.userId).toBe('UALICE');
        expect(plan(14, [{ ...weekend, start: '2026-12-13', end: '2026-12-14' }]).duty?.userId).toBe('UBOB');
    });

    it('does not consume a turn if everyone is away', () => {
        const vacations = teamMembers.map(({ id }) => ({ ...friday, memberId: id }));
        expect(plan(14, vacations).duty).toBeNull();
        expect(plan(21, vacations).duty?.userId).toBe('UALICE');
    });

    it('skips disabled or missing teammates and does not assign unmapped users', () => {
        const result = buildPairingPlan({
            teamMembers: [{ id: 'new', name: 'New', slack: 'new' }, teamMembers[0]],
            dutyConfig: config,
            now: new Date(2026, 11, 14),
            previousPairSessions: [],
            vacations: [],
            ignoredSessionIds: [],
        });
        expect(result.duty?.userId).toBe('UBOB');
    });

    it('leaves duty disabled without configuration', () => {
        expect(getDutyConfig('')).toBeUndefined();
    });

    it.each([
        { groupId: '@example-group' },
        { firstMonday: '2026-12-15' },
        { members: { alice: 'UALICE,UBOB' } },
        { members: { alice: 'UALICE', bob: 'UALICE' } },
    ])('refuses invalid duty settings: %j', (overrides) => {
        expect(() => getDutyConfig(JSON.stringify({ ...config, ...overrides }))).toThrow('SLACK_DUTY');
    });
});
