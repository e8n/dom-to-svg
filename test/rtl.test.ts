import { expect, test } from '@playwright/test'

import { capture, compareRendering } from './helpers.js'

test('renders right-to-left text', async ({ page }, testInfo) => {
	const result = await capture(page, 'rtl.html')
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.005)
})
