import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('inlines images directly on the generated SVG document', async ({ page }, testInfo) => {
	const result = await capture(page, 'inline.html', { inlineDirectly: true })
	const hrefs = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('image')].map(image => image.getAttribute('xlink:href')!.slice(0, 22))
	)
	expect(hrefs).toEqual(['data:image/png;base64,', 'data:image/png;base64,'])
	// SVG images are inlined as SVG, which needs a window (felixfbecker/dom-to-svg#168)
	expect(await querySvg(page, result.svg, svg => svg.querySelectorAll('#svg-image path').length)).toBe(1)
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.002)
})
