import { expect, test } from '@playwright/test'

import { capture, compareRendering, getTexts } from './helpers.js'

test('renders shadow DOM and slotted content', async ({ page }, testInfo) => {
	const result = await capture(page, 'shadow-dom.html')
	expect(await getTexts(page, result.svg)).toEqual([
		'Card',
		'Slotted title',
		'Slotted body text',
		'Text in the shadow root',
		'Card',
		'Fallback title',
		'Fallback body',
		'Text in the shadow root',
	])
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.005)
})
