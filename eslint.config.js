import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
	{ ignores: ['lib/', 'node_modules/', 'test-results/', 'playwright-report/'] },
	js.configs.recommended,
	...tseslint.configs.recommended,
	{
		files: ['src/**/*.ts'],
		ignores: ['src/test/**'],
		rules: {
			// The library must work on any document (e.g. iframes), so always go through ownerDocument/defaultView.
			'no-restricted-globals': ['error', 'document', 'window', 'location'],
			'@typescript-eslint/no-explicit-any': 'off',
			'@typescript-eslint/no-non-null-assertion': 'off',
		},
	},
	{
		files: ['test/**/*.js', '*.js'],
		languageOptions: { globals: globals.node },
	}
)
