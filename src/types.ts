/**
 * A Notion roster entry used for pairing and weekly duty.
 */
export interface TeamMember {
    id: string;
    name: string;
    /**
     * Empty when the member participates in pairing only.
     */
    slackId: string;
}

/**
 * Two teammates assigned to a single session.
 */
export type Pair<T extends BaseTeamMember> = [T, T];

/**
 * The Notion page ID links a teammate to vacations and past sessions.
 */
export interface BaseTeamMember {
    id: string;
}

/**
 * Weekly assignments shared by the dry run, Notion writer and Slack announcement.
 */
export interface PairingPlan {
    /**
     * Null when nobody can cover the entire working week.
     */
    duty: TeamMember | null;
    pairs: Pair<TeamMember>[];
    /**
     * The available teammate who sits out when the roster has an odd size.
     */
    unpaired: TeamMember[];
    /**
     * Members on vacation for most of the working week.
     */
    onVacation: TeamMember[];
}
