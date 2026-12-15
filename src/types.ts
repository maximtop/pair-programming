/**
 * A Notion roster entry used for pairing and weekly duty.
 */
export interface TeamMember {
    /**
     * Notion roster page ID used to match vacations and pairing history.
     */
    id: string;

    /**
     * Display name from the roster used in the run log and Slack announcement.
     */
    name: string;

    /**
     * Slack member ID for duty rotation, or an empty string for pairing only.
     */
    slackId: string;

    /**
     * Receive duty alerts every week, including during vacations.
     */
    dutyObserver?: boolean;
}

/**
 * Two teammates assigned to a single session.
 */
export type Pair<T extends BaseTeamMember> = [T, T];

/**
 * The Notion page ID links a teammate to vacations and past sessions.
 */
export interface BaseTeamMember {
    /**
     * Notion roster page ID used to identify the same teammate across sessions.
     */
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

    /**
     * Everyone who should receive duty alerts, including the assigned developer and observers.
     */
    dutyGroup: TeamMember[];

    /**
     * Weekly partner assignments in announcement order.
     */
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
