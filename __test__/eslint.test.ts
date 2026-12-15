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

it('requires nonempty JSDoc separated by a blank line between interface properties', () => {
    const messages = lint('src/example.ts', [
        '/**',
        ' * A roster entry.',
        ' */',
        'export interface Member {',
        '    /**',
        '     * Roster page ID.',
        '     */',
        '    id: string;',
        '    /**',
        '     * Display name.',
        '     */',
        '    name: string;',
        '',
        '    alias?: string;',
        '',
        '    /**',
        '     *',
        '     */',
        '    email?: string;',
        '',
        '    /**',
        '     * Slack account for duty assignments.',
        '     */',
        '    slack: { id: string };',
        '}',
        '',
    ]);

    expect(messages.map(({ line, ruleId }) => [line, ruleId])).toEqual([
        [9, '@stylistic/lines-around-comment'],
        [14, 'jsdoc/require-jsdoc'],
        [16, 'jsdoc/require-description'],
    ]);
});

it('requires both a parameter tag and a description in source files', () => {
    const messages = lint('src/example.ts', [
        '/**',
        ' * Format a Slack mention.',
        ' * @return A Slack mention.',
        ' */',
        'export const missing = (userId: string): string => userId;',
        '',
        '/**',
        ' * Format a Slack mention.',
        ' * @param userId',
        ' * @return A Slack mention.',
        ' */',
        'export const empty = (userId: string): string => userId;',
        '',
        '/**',
        ' * Format a Slack mention.',
        ' * @param userId Slack member ID of the developer on duty.',
        ' * @return A Slack mention.',
        ' */',
        'export const documented = (userId: string): string => userId;',
        '',
    ]);

    expect(messages.map(({ ruleId }) => ruleId)).toEqual([
        'jsdoc/require-param',
        'jsdoc/require-param-description',
    ]);
});

it('requires a nonempty @return for values and promises, including Promise<void>', () => {
    const messages = lint('src/example.ts', [
        '/**',
        ' * Get the retry limit.',
        ' */',
        'export const missing = (): number => 4;',
        '',
        '/**',
        ' * Get the retry limit.',
        ' * @return',
        ' */',
        'export const empty = (): number => 4;',
        '',
        '/**',
        ' * Get the retry limit.',
        ' * @returns Maximum number of attempts.',
        ' */',
        'export const plural = (): number => 4;',
        '',
        '/**',
        ' * Get the retry limit.',
        ' * @return Maximum number of attempts.',
        ' */',
        'export const documented = (): number => 4;',
        '',
        '/**',
        ' * Finish the run.',
        ' */',
        'export const finish = async (): Promise<void> => {};',
        '',
        '/**',
        ' * Finish the run.',
        ' */',
        'export const finishSync = (): void => {};',
        '',
    ]);

    expect(messages.map(({ line, ruleId }) => [line, ruleId])).toEqual([
        [1, 'jsdoc/require-returns'],
        [8, 'jsdoc/require-returns-description'],
        [12, 'jsdoc/require-returns'],
        [24, 'jsdoc/require-returns'],
    ]);
});
