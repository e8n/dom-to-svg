import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('renders list markers', async ({ page }, testInfo) => {
	const result = await capture(page, 'lists.html')
	const markers = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('[data-tag="ol"], [data-tag="ul"]')].map(list => ({
			id: list.id,
			markers: [...list.querySelectorAll('[data-tag="li"]')]
				.filter(item => item.closest('[data-tag="ol"], [data-tag="ul"]') === list)
				.map(item => item.querySelector('[data-tag="span"] text')?.textContent?.trim() ?? null),
		}))
	)
	expect(markers).toEqual([
		{ id: 'decimal', markers: ['1.', '2.', '3.'] },
		{ id: 'start', markers: ['5.', '9.', '10.'] },
		{ id: 'reversed', markers: ['3.', '2.', '1.'] },
		{ id: 'roman', markers: ['i.', 'ii.', 'iii.', 'iv.'] },
		{ id: 'alpha', markers: ['A.', 'B.'] },
		{ id: 'none', markers: [null] },
		{ id: 'nested', markers: ['•'] },
		{ id: 'ul1', markers: ['◦'] },
		{ id: 'ul2', markers: ['▪'] },
		{ id: 'inside', markers: ['1.', '2.'] },
		{ id: 'custom', markers: ['→'] },
		{ id: 'colored', markers: ['1.'] },
	])
	// Marker styles are kept
	expect(await querySvg(page, result.svg, svg => svg.querySelector('#colored text')?.getAttribute('fill'))).toBe(
		'rgb(0, 170, 0)'
	)
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})

test('does not leave marker elements in the page', async ({ page }) => {
	await capture(page, 'lists.html')
	expect(await page.locator('[data-pseudo-element], [data-hidden-pseudo-elements]').count()).toBe(0)
	// The stylesheets that hide the rendered pseudo elements are removed
	expect(
		await page.evaluate(
			() =>
				[...document.querySelectorAll('style')].filter(style =>
					style.textContent?.includes('data-hidden-pseudo-elements')
				).length
		)
	).toBe(0)
})
