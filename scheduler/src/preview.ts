import { dispatchWorkflow } from './index.ts';

try {
    await dispatchWorkflow(process.env.GITHUB_TOKEN, true);
} catch (error) {
    process.exitCode = 1;
    // eslint-disable-next-line no-console
    console.error(error instanceof Error ? error.message : 'GitHub workflow dispatch failed');
}
