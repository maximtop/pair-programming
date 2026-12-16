import js from '@eslint/js';
import stylistic from '@stylistic/eslint-plugin';
import { importX } from 'eslint-plugin-import-x';
import jsdoc from 'eslint-plugin-jsdoc';
import tseslint from 'typescript-eslint';

const noSingleLineBlockComment = {
    create(context) {
        return {
            Program() {
                for (const comment of context.sourceCode.getAllComments()) {
                    if (comment.type !== 'Block' || comment.loc.start.line !== comment.loc.end.line) {
                        continue;
                    }

                    // jsdoc/multiline-blocks reports and fixes JSDoc separately.
                    if (/^\*\s/u.test(comment.value)) {
                        continue;
                    }

                    context.report({
                        loc: comment.loc,
                        message: 'Use // for a single-line comment or split the block across multiple lines.',
                    });
                }
            },
        };
    },
};

export default tseslint.config(
    { ignores: ['dist', 'coverage'] },
    js.configs.recommended,
    tseslint.configs.recommended,
    stylistic.configs.customize({
        indent: 4,
        semi: true,
        quotes: 'single',
        commaDangle: 'always-multiline',
        braceStyle: '1tbs',
        arrowParens: true,
    }),
    {
        files: ['**/*.ts'],
        rules: { '@typescript-eslint/explicit-function-return-type': 'error' },
    },
    {
        files: ['index.ts', 'src/**/*.ts', 'scheduler/src/**/*.ts'],
        settings: {
            jsdoc: { tagNamePreference: { returns: 'return' } },
        },
        rules: {
            '@stylistic/lines-around-comment': ['error', { beforeBlockComment: true, allowInterfaceStart: true }],
            'jsdoc/require-jsdoc': ['error', {
                contexts: [
                    'TSInterfaceDeclaration',
                    'TSInterfaceBody > TSPropertySignature',
                    'TSTypeAliasDeclaration',
                    'TSEnumDeclaration',
                    'ExportNamedDeclaration[declaration.type="VariableDeclaration"]',
                    'Program > VariableDeclaration > VariableDeclarator > :function',
                ],
                require: { ClassDeclaration: true, MethodDefinition: true },
                enableFixer: false,
            }],
            'jsdoc/require-description': ['error', { contexts: ['any'] }],
            'jsdoc/no-types': 'error',
            'jsdoc/require-param': ['error', { enableFixer: false }],
            'jsdoc/require-param-description': 'error',
            'jsdoc/require-returns': ['error', { enableFixer: false, forceReturnsWithAsync: true }],
            'jsdoc/require-returns-check': 'error',
            'jsdoc/require-returns-description': 'error',
        },
    },
    {
        plugins: {
            'import-x': importX,
            jsdoc,
            local: { rules: { 'no-single-line-block-comment': noSingleLineBlockComment } },
        },
        rules: {
            'local/no-single-line-block-comment': 'error',
            'jsdoc/multiline-blocks': ['error', { noSingleLineBlocks: true, singleLineTags: [] }],
            '@stylistic/max-len': ['error', { code: 120, ignoreUrls: true }],
            '@stylistic/quote-props': ['error', 'as-needed'],
            'no-console': 'error',
            'import-x/first': 'error',
            'import-x/newline-after-import': 'error',
            'import-x/no-duplicates': 'error',
            'import-x/order': ['error', { 'newlines-between': 'always' }],
        },
    },
);
