import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('renders borders like CSS', async ({ page }, testInfo) => {
	const result = await capture(page, 'borders.html')
	const borders = await querySvg(page, result.svg, svg =>
		Object.fromEntries(
			[...svg.querySelectorAll('[data-tag="hr"], [data-tag="div"]')].map(element => [
				element.id,
				[...element.querySelectorAll('[data-border]')].map(border => ({
					tag: border.tagName,
					side: border.getAttribute('data-border'),
					dash: border.getAttribute('stroke-dasharray'),
				})),
			])
		)
	)
	expect(borders['hr-dashed']).toContainEqual({ tag: 'line', side: 'top', dash: '9 9' })
	expect(borders['hr-dotted']).toContainEqual({ tag: 'line', side: 'top', dash: '0 6' })
	expect(borders.thick).toEqual([{ tag: 'path', side: 'all', dash: null }])
	expect(borders['rounded-dashed']).toEqual([{ tag: 'path', side: 'all', dash: '9 9' }])
	expect(borders.sides!.map(border => border.side)).toEqual(['top', 'right', 'bottom', 'left'])
	// Rounded borders with different colors are clipped to the rounded shape
	expect(
		await querySvg(page, result.svg, svg =>
			['#rounded-sides', '#hr-rounded'].map(id => svg.querySelector(`${id} g[mask]`) !== null)
		)
	).toEqual([true, true])
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
