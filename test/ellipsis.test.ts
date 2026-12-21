import { expect, test } from '@playwright/test'

import { capture, compareRendering, getTexts } from './helpers.js'

test('truncates text with an ellipsis', async ({ page }, testInfo) => {
	const result = await capture(page, 'ellipsis.html')
	const texts = await getTexts(page, result.svg)
	expect(texts.filter(text => text.endsWith('\u2026'))).toHaveLength(2)
	expect(texts).toContain('Short text')
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.005)
})
