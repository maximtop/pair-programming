import { describePlan, main } from '../src/index';
import { addPairSessions, getPairingPlan, getSessionIdsGeneratedThisWeek } from '../src/notion';
import { publishToSlack, updateDutyGroup } from '../src/slack';
import { PairingPlan, TeamMember } from '../src/types';

jest.mock('../src/notion', () => ({
    addPairSessions: jest.fn(),
    getPairingPlan: jest.fn(),
    getSessionIdsGeneratedThisWeek: jest.fn(),
}));

jest.mock('../src/slack', () => ({
    publishToSlack: jest.fn(),
    updateDutyGroup: jest.fn(),
}));

const member = (name: string): TeamMember => ({ id: name.toLowerCase(), name, slackId: `U${name.toUpperCase()}` });

const duty = member('Alice');
const plan: PairingPlan = {
    duty,
    dutyGroup: [duty, member('John')],
    pairs: [[member('Max'), member('Bob')]],
    unpaired: [member('Alice')],
    onVacation: [member('John'), member('Kate')],
};

describe('describePlan', () => {
    it('lists the pairs, the unpaired member and the members on vacation', () => {
        expect(describePlan(plan))
            .toBe('Pairs:\n1. Max & Bob\nNo pair this week: Alice\nOn vacation: John, Kate'
                + '\nOn duty: Alice\nDuty group: Alice, John');
    });

    it('reports an empty plan and leaves the duty group unchanged', () => {
        expect(describePlan({ pairs: [], unpaired: [], onVacation: [], duty: null, dutyGroup: [] }))
            .toBe('Pairs:\n(none)\nOn duty: nobody available\nDuty group: unchanged');
    });
});

describe('main', () => {
    let logSpy: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.mocked(getPairingPlan).mockResolvedValue(plan);
        jest.mocked(getSessionIdsGeneratedThisWeek).mockResolvedValue([]);
    });

    afterEach(() => {
        logSpy.mockRestore();
    });

    const generatedIds = ['s1', 's2', 's3'];

    const getLog = (): string => logSpy.mock.calls.map(([message]) => message).join('\n');

    it('writes the pairs to Notion and posts them to Slack', async () => {
        await main({ dryRun: false });

        expect(getPairingPlan).toHaveBeenCalledWith(expect.any(Date), []);
        expect(logSpy).toHaveBeenCalledWith(describePlan(plan));
        expect(addPairSessions).toHaveBeenCalledWith(plan.pairs);
        expect(publishToSlack).toHaveBeenCalledWith(plan);
        expect(updateDutyGroup).toHaveBeenCalledWith(['UALICE', 'UJOHN']);
    });

    it('does not announce pairs if saving them to Notion fails', async () => {
        const failure = new Error('Notion unavailable');
        jest.mocked(addPairSessions).mockRejectedValueOnce(failure);

        await expect(main({ dryRun: false })).rejects.toBe(failure);
        expect(publishToSlack).not.toHaveBeenCalled();
    });

    it('previews duty without touching Slack or Notion', async () => {
        await main({ dryRun: true });

        expect(getLog()).toContain('On duty: Alice');
        expect(updateDutyGroup).not.toHaveBeenCalled();
        expect(addPairSessions).not.toHaveBeenCalled();
        expect(publishToSlack).not.toHaveBeenCalled();
    });

    it('leaves the run retryable after an update failure and announces only the confirmed assignment', async () => {
        jest.mocked(updateDutyGroup).mockRejectedValueOnce(new Error('permission_denied'));
        await expect(main({ dryRun: false })).rejects.toThrow('permission_denied');
        expect(addPairSessions).not.toHaveBeenCalled();
        expect(publishToSlack).not.toHaveBeenCalled();

        await main({ dryRun: false });
        expect(updateDutyGroup).toHaveBeenCalledWith(['UALICE', 'UJOHN']);
        expect(addPairSessions).toHaveBeenCalledTimes(1);
        expect(publishToSlack).toHaveBeenCalledWith(plan);
    });

    it('updates duty even when the only available developer cannot form a pair', async () => {
        jest.mocked(getPairingPlan).mockResolvedValue({ ...plan, pairs: [], dutyGroup: [duty] });
        await main({ dryRun: false });
        expect(updateDutyGroup).toHaveBeenCalledWith([duty.slackId]);
        expect(addPairSessions).not.toHaveBeenCalled();
        expect(publishToSlack).not.toHaveBeenCalled();
    });

    it('keeps only observers when nobody is available for duty', async () => {
        jest.mocked(getPairingPlan).mockResolvedValue({ ...plan, duty: null, dutyGroup: [member('John')] });
        await main({ dryRun: false });
        expect(updateDutyGroup).toHaveBeenCalledWith(['UJOHN']);
        expect(getLog()).toContain('nobody available');
    });

    it('keeps the previous group when nobody is available and there are no observers', async () => {
        const noDuty = { ...plan, duty: null, dutyGroup: [] };
        jest.mocked(getPairingPlan).mockResolvedValue(noDuty);
        await main({ dryRun: false });
        expect(updateDutyGroup).not.toHaveBeenCalled();
        expect(getLog()).toContain('nobody available');
        expect(publishToSlack).toHaveBeenCalledWith(noDuty);
    });

    it('does nothing when the pairs for this week are already generated', async () => {
        jest.mocked(getSessionIdsGeneratedThisWeek).mockResolvedValue(generatedIds);

        await main({ dryRun: false });

        expect(getPairingPlan).not.toHaveBeenCalled();
        expect(updateDutyGroup).not.toHaveBeenCalled();
        expect(addPairSessions).not.toHaveBeenCalled();
        expect(publishToSlack).not.toHaveBeenCalled();
        expect(getLog()).toContain('already generated (3 sessions in Notion)');
        expect(getLog()).toContain('move this week\'s generated sessions to the trash in Notion and run again');
    });

    it('plans without this week\'s sessions on a dry run when the pairs are already generated', async () => {
        jest.mocked(getSessionIdsGeneratedThisWeek).mockResolvedValue(generatedIds);

        await main({ dryRun: true });

        expect(getPairingPlan).toHaveBeenCalledWith(expect.any(Date), generatedIds);
        expect(logSpy).toHaveBeenCalledWith(describePlan(plan));
        expect(getLog()).toContain('a real run would do nothing');
        expect(addPairSessions).not.toHaveBeenCalled();
        expect(publishToSlack).not.toHaveBeenCalled();
    });

    it('writes and posts nothing when there are no pairs', async () => {
        jest.mocked(getPairingPlan).mockResolvedValue({ ...plan, pairs: [], duty: null, dutyGroup: [] });

        await main({ dryRun: false });

        expect(addPairSessions).not.toHaveBeenCalled();
        expect(publishToSlack).not.toHaveBeenCalled();
        expect(getLog()).toContain('Fewer than two members are available');
    });
});
