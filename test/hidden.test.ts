import { expect, test } from '@playwright/test'

import { capture, compareRendering, getTexts, querySvg } from './helpers.js'

test('does not render descendants of display: none elements', async ({ page }, testInfo) => {
	const result = await capture(page, 'hidden.html')
	expect(await querySvg(page, result.svg, svg => svg.querySelectorAll('circle').length)).toBe(0)
	expect(await getTexts(page, result.svg)).toEqual(['Visible text'])
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
