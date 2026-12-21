import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('renders inline SVGs', async ({ page }, testInfo) => {
	const result = await capture(page, 'svg.html')
	const uses = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('use')].map(use => ['x', 'y', 'width', 'height'].map(name => use.getAttribute(name)))
	)
	expect(uses).toEqual([
		[null, null, '24', '24'],
		['12', '12', '12', '12'],
	])
	// The SVG must be valid XML, e.g. namespace prefixes must be declared
	expect(await querySvg(page, result.svg, svg => svg.querySelector('parsererror')?.textContent ?? null)).toBeNull()
	expect(
		await querySvg(page, result.svg, svg => svg.querySelector('#inline-style .svg-content rect')?.getAttribute('style'))
	).toMatch(/url\("?#inline-style-style-gradient"?\)/)
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.002)
})
