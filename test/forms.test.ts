import { expect, test } from '@playwright/test'

import { capture, compareRendering, getTexts, querySvg } from './helpers.js'

test('renders form control content', async ({ page }, testInfo) => {
	const result = await capture(page, 'forms.html')
	const texts = await getTexts(page, result.svg)
	expect(texts).toEqual(
		expect.arrayContaining([
			'text input',
			'Placeholder',
			'••••••',
			'42',
			'Selected option',
			'Alpha',
			'Beta',
			'Gamma',
			'Submit',
			'Click',
			'Real button',
		])
	)
	expect(
		await querySvg(page, result.svg, svg =>
			[...svg.querySelectorAll('#textarea tspan')].map(tspan => tspan.textContent!.trim())
		)
	).toEqual(['Line one', 'Line two'])
	// Checkbox and radio values must not be rendered as text
	expect(texts).not.toContain('on')
	expect(texts).not.toContain('First')

	const controls = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('[data-form-control]')].map(control => control.getAttribute('data-form-control'))
	)
	// The custom-styled checkbox (appearance: none) draws itself through its border
	expect(controls).toEqual(['checkbox', 'checkbox', 'radio', 'dropdown-arrow'])
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.02)
})

test('does not render the default label of buttons with an empty value', async ({ page }) => {
	const result = await capture(page, 'forms.html', {
		ready: () => document.querySelector('#submit')!.setAttribute('value', ''),
	})
	expect(await getTexts(page, result.svg)).not.toContain('Submit')
})

test('does not leave temporary elements in the page', async ({ page }) => {
	await capture(page, 'forms.html')
	expect(await page.evaluate(() => document.body.lastElementChild?.tagName)).toBe('DIV')
	expect(await page.evaluate(() => document.body.children.length)).toBe(6)
})
