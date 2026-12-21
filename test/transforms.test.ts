import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('renders transformed elements', async ({ page }, testInfo) => {
	const result = await capture(page, 'transforms.html')
	const transforms = await querySvg(page, result.svg, svg =>
		['rotate', 'scale', 'skew', 'individual', 'nested', 'flip'].map(id =>
			svg.getElementById(id)!.hasAttribute('transform')
		)
	)
	expect(transforms).toEqual(Array(6).fill(true))
	// The element's own rectangle is untransformed
	const rectangle = await querySvg(page, result.svg, svg => {
		const background = svg.querySelector('#rotate rect')!
		return [background.getAttribute('width'), background.getAttribute('height')]
	})
	expect(rectangle).toEqual(['126', '66'])
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
