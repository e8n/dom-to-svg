import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('renders CSS masks', async ({ page }, testInfo) => {
	const result = await capture(page, 'masks.html')
	const masks = await querySvg(page, result.svg, svg =>
		['star', 'small', 'fade'].map(id => svg.getElementById(id)!.getAttribute('mask')?.startsWith('url(#css-mask'))
	)
	expect(masks).toEqual([true, true, true])
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
