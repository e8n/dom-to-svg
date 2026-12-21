import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('renders box shadows and text shadows', async ({ page }, testInfo) => {
	const result = await capture(page, 'shadows.html')
	const shadows = await querySvg(page, result.svg, svg =>
		Object.fromEntries(
			['card', 'hard', 'spread', 'transparent', 'inset'].map(id => [
				id,
				[...svg.querySelectorAll(`#${id} [data-shadow]`)].map(shadow => shadow.getAttribute('data-shadow')),
			])
		)
	)
	expect(shadows).toEqual({
		card: ['outer'],
		hard: ['outer'],
		spread: ['outer', 'outer'],
		transparent: ['outer'],
		inset: ['inset', 'inset'],
	})
	expect(await querySvg(page, result.svg, svg => svg.querySelector('#text text')?.getAttribute('filter'))).toMatch(
		/^url\(#text-shadow/
	)
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
