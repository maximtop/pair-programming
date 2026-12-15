import { isMonday, parseISO } from 'date-fns';

// Team members table id
export const TEAM_MEMBERS_TABLE_ID = '13cb7202886b4861b2198dc7b4af202f';

// Vacations table id
export const VACATIONS_TABLE_ID = '5f9b20fa26104d13bbe5eb38594a1f5d';

// Pair sessions table id
export const PAIR_SESSIONS_TABLE_ID = '4019b42eb2a94f33bb637ce5bf5a3ebd';

// TODO suggest what project to work on based on the previous pair sessions
export const PROJECTS_TABLE_ID = '09ec81ba05ac4c48882c48989bb66294';

// Slack channel id to post messages to
export const SLACK_CHANNEL = 'CVDTRTE91';

export interface DutyConfig {
    groupId: string;
    firstMonday: string;
    // Notion Slack handles in rotation order, mapped to Slack member IDs.
    members: Record<string, string>;
}

export const getDutyConfig = (value = process.env.SLACK_DUTY): DutyConfig | undefined => {
    if (!value) {
        return undefined;
    }

    const config = JSON.parse(value) as DutyConfig;
    const ids = Object.values(config.members);
    if (!/^S[A-Z0-9]+$/.test(config.groupId)
        || !/^\d{4}-\d{2}-\d{2}$/.test(config.firstMonday) || !isMonday(parseISO(config.firstMonday))
        || !ids.length || new Set(ids).size !== ids.length || ids.some((id) => !/^[UW][A-Z0-9]+$/.test(id))) {
        throw new Error('SLACK_DUTY requires a group ID, a first Monday and unique Slack member IDs.');
    }
    return config;
};
