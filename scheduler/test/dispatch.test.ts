import assert from 'node:assert/strict';
import { test, type Mock, type TestContext } from 'node:test';

import worker from '../src/index.ts';

const scheduledTime = Date.parse('2026-12-21T07:00:00Z');
const env = { GITHUB_TOKEN: 'fake-secret' };

const mockGitHub = (t: TestContext, result: Response | Error): { request: Mock<typeof fetch>; logs: string[] } => {
    const logs: string[] = [];
    const record = (...messages: unknown[]): void => {
        logs.push(messages.join(' '));
    };
    t.mock.method(console, 'log', record);
    t.mock.method(console, 'error', record);
    const request = t.mock.method(globalThis, 'fetch', async (): Promise<Response> => {
        if (result instanceof Error) {
            throw result;
        }
        return result;
    });
    return { request, logs };
};

test('dispatches the scheduled live run once and logs the run ID', async (t) => {
    const { request, logs } = mockGitHub(t, Response.json({ workflow_run_id: 987654 }));
    const noRetry = t.mock.fn();

    await worker.scheduled({ scheduledTime, noRetry }, { GITHUB_TOKEN: ' \nfake-secret\t ' });

    assert.equal(noRetry.mock.callCount(), 1);
    assert.equal(request.mock.callCount(), 1);
    const [url, init] = request.mock.calls[0].arguments;
    const sent = new Request(url, init);
    assert.equal(sent.url, 'https://api.github.com/repos/maximtop/pair-programming/actions/workflows/generate-pairs.yml/dispatches');
    assert.equal(sent.method, 'POST');
    assert.equal(sent.redirect, 'manual');
    assert.ok(init?.signal instanceof AbortSignal);
    assert.equal(sent.headers.get('authorization'), 'Bearer fake-secret');
    assert.equal(sent.headers.get('accept'), 'application/vnd.github+json');
    assert.equal(sent.headers.get('content-type'), 'application/json');
    assert.equal(sent.headers.get('x-github-api-version'), '2026-03-10');
    assert.equal(sent.headers.get('user-agent'), 'pair-programming-scheduler');
    assert.deepEqual(await sent.json(), { ref: 'master', inputs: { dry_run: false } });
    assert.deepEqual(logs.map((log) => JSON.parse(log)), [
        { scheduledTime, outcome: 'accepted', status: 200, runId: 987654 },
    ]);
});

test('previews through the local entry point', async (t) => {
    const { request, logs } = mockGitHub(t, Response.json({ workflow_run_id: 24680 }));
    const previous = process.env;
    process.env = { ...previous, GITHUB_TOKEN: 'preview-secret' };
    t.after(() => {
        process.env = previous;
    });

    await import('../src/preview.ts');

    assert.equal(request.mock.callCount(), 1);
    const sent = new Request(...request.mock.calls[0].arguments);
    assert.equal(sent.headers.get('authorization'), 'Bearer preview-secret');
    assert.deepEqual(await sent.json(), { ref: 'master', inputs: { dry_run: true } });
    assert.equal(JSON.parse(logs[0]).runId, 24680);
    assert.ok(!logs.join('').includes('preview-secret'));
});

test('rejects a missing credential before dispatch', async (t) => {
    const { request, logs } = mockGitHub(t, new Error('unexpected request'));
    const noRetry = t.mock.fn();

    await assert.rejects(worker.scheduled({ scheduledTime, noRetry }, {}), /missing GITHUB_TOKEN/);

    assert.equal(noRetry.mock.callCount(), 1);
    assert.equal(request.mock.callCount(), 0);
    assert.deepEqual(logs.map((log) => JSON.parse(log)), [{ scheduledTime, outcome: 'missing_credential' }]);
});

for (const [name, outcome, reply] of [
    [
        'logs a rejection without following redirects or exposing the response',
        'rejected',
        new Response('sensitive body', { status: 302 }),
    ],
    ['logs a rejection without exposing the response', 'rejected', new Response('sensitive body', {
        status: 403,
        headers: { 'x-detail': 'sensitive header' },
    })],
    ['reports a request timeout as uncertain', 'uncertain', new Response(null, { status: 408 })],
    ['reports a server error as uncertain', 'uncertain', new Response('sensitive body', { status: 500 })],
    ['reports a gateway timeout as uncertain', 'uncertain', new Response(null, { status: 504 })],
    ['reports a lost response without retrying', 'uncertain', new Error('sensitive detail')],
    ['reports a timeout without retrying', 'uncertain', new DOMException('sensitive timeout', 'TimeoutError')],
    ['reports unreadable JSON as uncertain', 'uncertain', new Response('sensitive invalid JSON')],
    ['reports an unreadable or missing run ID as uncertain', 'uncertain', Response.json({})],
    ['rejects a string run ID', 'uncertain', Response.json({ workflow_run_id: 'sensitive' })],
    ['rejects a zero run ID', 'uncertain', Response.json({ workflow_run_id: 0 })],
    ['rejects a fractional run ID', 'uncertain', Response.json({ workflow_run_id: 1.5 })],
] as const) {
    test(name, async (t) => {
        const { request, logs } = mockGitHub(t, reply);
        const noRetry = t.mock.fn();

        await assert.rejects(worker.scheduled({ scheduledTime, noRetry }, env), (error: Error): boolean => {
            assert.ok(error.message.includes(outcome));
            assert.ok(!error.message.includes('sensitive'));
            assert.ok(!error.message.includes(env.GITHUB_TOKEN));
            return true;
        });

        assert.equal(noRetry.mock.callCount(), 1);
        assert.equal(request.mock.callCount(), 1);
        assert.equal(request.mock.calls[0].arguments[1]?.redirect, 'manual');
        const status = reply instanceof Response ? { status: reply.status } : {};
        assert.deepEqual(logs.map((log) => JSON.parse(log)), [{ scheduledTime, outcome, ...status }]);
    });
}
