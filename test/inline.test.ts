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

test('gives up and aborts the request when a resource does not load', async ({ page }) => {
	test.setTimeout(30_000)
	await page.goto('/fixtures/inline.html')
	await page.addScriptTag({ url: '/dom-to-svg.js' })
	// Never answer, like a stalled connection
	await page.route('**/stalled.png', () => {})
	const failedRequest = page.waitForEvent('requestfailed', request => request.url().endsWith('/stalled.png'))
	const result = await page.evaluate(async () => {
		const svg = new DOMParser().parseFromString(
			'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
				`<image id="stalled" xlink:href="${location.origin}/fixtures/stalled.png" width="10" height="10"/>` +
				`<image id="loaded" xlink:href="${location.origin}/fixtures/icon.png" width="10" height="10"/>` +
				'</svg>',
			'image/svg+xml'
		).documentElement
		document.body.append(svg)
		const start = performance.now()
		try {
			await domToSvg.inlineResources(svg)
		} finally {
			svg.remove()
		}
		return {
			duration: performance.now() - start,
			hrefs: [...svg.querySelectorAll('image')].map(image => image.getAttribute('xlink:href')!),
		}
	})
	expect(result.duration).toBeLessThan(15_000)
	// The other resources are still inlined
	expect(result.hrefs).toEqual([
		expect.stringMatching(/\/fixtures\/stalled\.png$/),
		expect.stringMatching(/^data:image\/png;base64,/),
	])
	await failedRequest
})
