import { expect, test } from '@playwright/test'

import { capture, compareRendering } from './helpers.js'

test('paints the body background on the whole canvas', async ({ page }, testInfo) => {
	const result = await capture(page, 'canvas-background.html')
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.005)
})
