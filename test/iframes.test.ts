import { expect, test } from '@playwright/test'

import { capture, compareRendering, getTexts, querySvg } from './helpers.js'

test('renders same-origin iframes', async ({ page }, testInfo) => {
	// The content of the cross-origin iframe can't be captured
	const result = await capture(page, 'iframes.html', { ready: () => document.getElementById('cross-origin')!.remove() })
	const texts = await getTexts(page, result.svg)
	expect(texts).toContain('Text in srcdoc iframe')
	expect(texts).toContain('One')
	// Elements in iframes are objects of another window
	const transform = await querySvg(page, result.svg, svg =>
		svg.querySelector('[id$="rotated"]')?.getAttribute('transform')
	)
	expect(transform).toContain('matrix(')
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})

test('skips cross-origin iframes', async ({ page }) => {
	const result = await capture(page, 'iframes.html')
	const texts = await getTexts(page, result.svg)
	expect(texts).toContain('Text in srcdoc iframe')
	expect(texts).not.toContain('Heading')
})
