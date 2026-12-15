import { spawnSync } from 'node:child_process';

import type { ESLint } from 'eslint';

const lint = (filePath: string, lines: string[]): ESLint.LintResult['messages'] => {
    const { stdout, status } = spawnSync(process.execPath, [
        'node_modules/eslint/bin/eslint.js',
        '--stdin', '--stdin-filename', filePath,
        '--format', 'json',
    ], { input: lines.join('\n'), encoding: 'utf8' });

    expect(status).toBe(1);
    const [result] = JSON.parse(stdout) as ESLint.LintResult[];
    return result.messages;
};

it('reports only single-line block comments and reports each once', () => {
    const messages = lint('__test__/example.test.ts', [
        '/* standalone */',
        'export const answer = /* inline */ 42;',
        '/** documentation */',
        '// a line comment',
        '/*',
        ' * a multiline comment',
        ' */',
        'export const text = \'/* literal */\';',
        '',
    ]);

    expect(messages.map(({ line, ruleId }) => [line, ruleId])).toEqual([
        [1, 'local/no-single-line-block-comment'],
        [2, 'local/no-single-line-block-comment'],
        [3, 'jsdoc/multiline-blocks'],
    ]);
});

it('requires both a parameter tag and a description in source files', () => {
    const messages = lint('src/example.ts', [
        '/**',
        ' * Format a Slack mention.',
        ' */',
        'export const missing = (userId: string): string => userId;',
        '/**',
        ' * Format a Slack mention.',
        ' * @param userId',
        ' */',
        'export const empty = (userId: string): string => userId;',
        '/**',
        ' * Format a Slack mention.',
        ' * @param userId Slack member ID of the developer on duty.',
        ' */',
        'export const documented = (userId: string): string => userId;',
        '',
    ]);

    expect(messages.map(({ ruleId }) => ruleId)).toEqual([
        'jsdoc/require-param',
        'jsdoc/require-param-description',
    ]);
});
