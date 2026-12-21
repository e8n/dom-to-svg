import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('collapses whitespace and transforms text like the browser', async ({ page }, testInfo) => {
	const result = await capture(page, 'whitespace.html')
	const texts = await querySvg(page, result.svg, svg =>
		Object.fromEntries(
			['heading', 'spaces', 'upper', 'capitalize'].map(id => [
				id,
				[...svg.querySelectorAll(`#${id} tspan`)].map(tspan => tspan.textContent).join(''),
			])
		)
	)
	expect(texts).toEqual({
		heading: 'Keep the best parts of this page.',
		spaces: 'Multiple spaces and line breaks collapse.',
		upper: 'UPPERCASE HEADING',
		capitalize: 'Capitalized Words Here',
	})
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.005)
})
