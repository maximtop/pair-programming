const DISPATCH_URL = 'https://api.github.com/repos/maximtop/pair-programming/actions/workflows/'
    + 'generate-pairs.yml/dispatches';

/**
 * Secrets available to the Worker invocation.
 */
export interface Env {
    /**
     * Fine-grained GitHub token with Actions write access to the repository.
     */
    GITHUB_TOKEN?: string;
}

/**
 * Dispatch the pairing workflow once and log the outcome.
 * @param token GitHub token used for bearer authentication.
 * @param dryRun Whether GitHub should run the bot without writes.
 * @param scheduledTime Time of the invocation, defaulting to the current time.
 * @return The workflow run ID reported by GitHub.
 */
export const dispatchWorkflow = async (
    token: string | undefined,
    dryRun: boolean,
    scheduledTime = Date.now(),
): Promise<number> => {
    const fail = (outcome: 'missing_credential' | 'rejected' | 'uncertain', reason: string, status?: number): never => {
        // eslint-disable-next-line no-console
        console.error(JSON.stringify({ scheduledTime, outcome, status }));
        throw new Error(`GitHub workflow dispatch ${outcome}: ${reason}`);
    };

    const credential = token?.trim();
    if (!credential) {
        return fail('missing_credential', 'missing GITHUB_TOKEN');
    }

    let response: Response;
    try {
        response = await fetch(DISPATCH_URL, {
            method: 'POST',
            headers: {
                Accept: 'application/vnd.github+json',
                Authorization: `Bearer ${credential}`,
                'Content-Type': 'application/json',
                'User-Agent': 'pair-programming-scheduler',
                'X-GitHub-Api-Version': '2026-03-10',
            },
            body: JSON.stringify({ ref: 'master', inputs: { dry_run: dryRun } }),
            redirect: 'manual',
            signal: AbortSignal.timeout(15_000),
        });
    } catch {
        return fail('uncertain', 'request failed');
    }

    const { status } = response;
    if (status !== 200) {
        // A timeout or server failure can leave the dispatch outcome unknown.
        const outcome = status === 408 || status >= 500 ? 'uncertain' : 'rejected';
        return fail(outcome, `HTTP ${status}`, status);
    }

    const body = await response.json().catch(() => null) as { workflow_run_id?: unknown } | null;
    const runId = body?.workflow_run_id;
    if (typeof runId !== 'number' || !Number.isInteger(runId) || runId <= 0) {
        return fail('uncertain', 'HTTP 200 without a valid workflow_run_id', status);
    }

    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ scheduledTime, outcome: 'accepted', status, runId }));
    return runId;
};

export default {

    /**
     * Dispatch the live pairing workflow when Cloudflare invokes the cron trigger.
     * @param controller Cron invocation metadata.
     * @param controller.scheduledTime Time Cloudflare scheduled the invocation.
     * @param controller.noRetry Prevents Cloudflare from retrying this invocation.
     * @param env Worker bindings and secrets.
     * @return Resolves after the dispatch request completes.
     */
    async scheduled(
        controller: { scheduledTime: number; noRetry(): void },
        env: Env,
    ): Promise<void> {
        // A failed request may already have created a workflow run.
        controller.noRetry();
        await dispatchWorkflow(env.GITHUB_TOKEN, false, controller.scheduledTime);
    },
};
