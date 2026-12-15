import { spawnSync } from 'node:child_process';

import type { ESLint } from 'eslint';

it('reports only single-line block comments and reports each once', () => {
    const input = [
        '/* standalone */',
        'export const answer = /* inline */ 42;',
        '/** documentation */',
        '// a line comment',
        '/*',
        ' * a multiline comment',
        ' */',
        'export const text = \'/* literal */\';',
        '',
    ].join('\n');
    const { stdout, status } = spawnSync(process.execPath, [
        'node_modules/eslint/bin/eslint.js',
        '--stdin', '--stdin-filename', '__test__/example.test.ts',
        '--format', 'json',
    ], { input, encoding: 'utf8' });

    expect(status).toBe(1);
    const [result] = JSON.parse(stdout) as ESLint.LintResult[];
    expect(result.messages.map(({ line, ruleId }) => [line, ruleId])).toEqual([
        [1, 'local/no-single-line-block-comment'],
        [2, 'local/no-single-line-block-comment'],
        [3, 'jsdoc/multiline-blocks'],
    ]);
});
