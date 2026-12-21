import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('renders CSS filters', async ({ page }, testInfo) => {
	const result = await capture(page, 'filters.html')
	const filtered = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('[data-tag="div"]')].map(element => element.hasAttribute('filter'))
	)
	expect(filtered).toEqual(Array(8).fill(true))
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
