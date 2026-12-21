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

test('does not add a stylesheet for each pseudo element', async ({ page }) => {
	await page.goto('/fixtures/pseudo-elements.html')
	await page.addScriptTag({ url: '/dom-to-svg.js' })
	const { addedStyles, renderedPseudoElements } = await page.evaluate(() => {
		// Adding or removing a stylesheet invalidates the styles of the whole document, which is very slow on pages
		// with large stylesheets when done for each element.
		const observer = new MutationObserver(() => {})
		observer.observe(document, { childList: true, subtree: true })
		const svg = domToSvg.documentToSVG(document)
		const records = observer.takeRecords()
		observer.disconnect()
		return {
			addedStyles: records.flatMap(record => [...record.addedNodes]).filter(node => node.nodeName === 'STYLE').length,
			renderedPseudoElements: svg.querySelectorAll('[data-tag="span"]').length,
		}
	})
	expect(renderedPseudoElements).toBeGreaterThan(3)
	expect(addedStyles).toBe(1)
})
