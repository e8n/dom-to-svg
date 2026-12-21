import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('clips overflowing content to the rounded border box', async ({ page }, testInfo) => {
	const result = await capture(page, 'overflow.html')
	const masks = await querySvg(page, result.svg, svg =>
		['square', 'rounded', 'clip-x'].map(id => {
			const mask = svg.querySelector(`#${id} > mask`)
			return mask?.firstElementChild?.tagName ?? null
		})
	)
	expect(masks).toEqual(['rect', 'path', 'rect'])
	// overflow-x: clip does not clip vertically
	const clipX = await querySvg(page, result.svg, svg => {
		const rect = svg.querySelector('#clip-x > mask > rect')!
		return parseFloat(rect.getAttribute('height')!)
	})
	expect(clipX).toBeGreaterThan(1000)
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
