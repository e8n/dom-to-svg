import { expect, test } from '@playwright/test'

import { capture, compareRendering, getTexts, querySvg } from './helpers.js'

test('renders text, boxes, links and gradients', async ({ page }, testInfo) => {
	const result = await capture(page, 'basic.html')
	expect(await getTexts(page, result.svg)).toEqual(
		expect.arrayContaining(['Heading', 'Paragraph with', 'bold', 'text and a', 'link', '.', 'Box with border'])
	)
	expect(await querySvg(page, result.svg, svg => svg.querySelector('a')?.getAttribute('href'))).toBe(
		'https://example.org/'
	)
	expect(await querySvg(page, result.svg, svg => svg.querySelectorAll('linearGradient').length)).toBe(1)
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
