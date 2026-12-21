import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('renders transformed pseudo elements', async ({ page }, testInfo) => {
	const result = await capture(page, 'pseudo-elements.html')
	const transforms = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('[data-tag="li"] > g')].map(group => group.getAttribute('transform'))
	)
	expect(transforms.filter(Boolean)).toHaveLength(2)
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})

test('pseudo elements do not change the styles of siblings', async ({ page }, testInfo) => {
	const result = await capture(page, 'pseudo-elements.html')
	const [headingTop, paragraphBottom] = await page.evaluate(() => [
		document.getElementById('first')!.getBoundingClientRect().top,
		document.getElementById('last')!.getBoundingClientRect().bottom,
	])
	// Baselines of the first and last text and the bottom edge of the container's border
	const [headingBaseline, paragraphBaseline, borderBottom] = await querySvg(page, result.svg, svg => [
		Number(svg.querySelector('#first text tspan')!.getAttribute('y')),
		Number(svg.querySelector('#last text tspan')!.getAttribute('y')),
		Math.max(
			...svg
				.querySelector('#markdown [data-border]')!
				.getAttribute('d')!
				.match(/V [\d.]+/g)!
				.map(command => Number(command.slice(2)))
		),
	])
	// Without the first and last child margins, the texts are at the edges of the container
	expect(headingBaseline - headingTop).toBeLessThan(30)
	expect(borderBottom - paragraphBaseline).toBeLessThan(15)
	expect(Math.abs(borderBottom - paragraphBottom)).toBeLessThan(3)
	const stripes = await querySvg(page, result.svg, svg =>
		['odd', 'even'].map(id => svg.querySelector(`#${id} rect`)?.getAttribute('fill') ?? null)
	)
	expect(stripes).toEqual(['rgb(255, 170, 0)', null])
	// The marker of the summary is hidden on purpose and replaced with text at the same position
	const [summaryLeft, markerX] = await Promise.all([
		page.evaluate(() => document.getElementById('summary')!.getBoundingClientRect().left),
		querySvg(page, result.svg, svg => Number(svg.querySelector('#summary text tspan')!.getAttribute('x'))),
	])
	expect(Math.abs(markerX - summaryLeft)).toBeLessThan(2)
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
