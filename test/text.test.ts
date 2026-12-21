import { expect, type Page, test } from '@playwright/test'

import { capture, compareRendering } from './helpers.js'

const getLines = (page: Page, svg: string, id: string): Promise<string[]> =>
	page.evaluate(
		({ svg, id }) =>
			[...new DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll(`#${id} tspan`)].map(
				tspan => tspan.textContent!
			),
		{ svg, id }
	)

test('splits preformatted text at line breaks', async ({ page }, testInfo) => {
	const result = await capture(page, 'text.html')
	expect(await getLines(page, result.svg, 'pre')).toEqual([
		'function hello() {',
		"        return 'world'" /* tab-size: 8 */,
		'}',
	])
	expect((await getLines(page, result.svg, 'wrapped')).length).toBeGreaterThan(1)
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
