import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('renders background gradients and images', async ({ page }, testInfo) => {
	const result = await capture(page, 'backgrounds.html')
	const offsets = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('#stops linearGradient stop')].map(stop => Number(stop.getAttribute('offset')))
	)
	expect(offsets).toEqual([0, 0.3, 0.3, 1])
	expect(await querySvg(page, result.svg, svg => svg.querySelectorAll('#radial radialGradient').length)).toBe(1)
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
