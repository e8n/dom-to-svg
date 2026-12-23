import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('paints elements in the stacking order of CSS', async ({ page }, testInfo) => {
	const result = await capture(page, 'stacking.html')
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.002)
})

test('keeps links around positioned elements', async ({ page }) => {
	const result = await capture(page, 'stacking.html')
	const href = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('text')]
			.find(text => text.textContent!.includes('Positioned'))!
			.closest('a')!
			.getAttribute('href')
	)
	expect(href).toMatch(/#link$/)
})
