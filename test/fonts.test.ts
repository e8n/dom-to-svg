import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('embeds fonts of all stylesheets', async ({ page }, testInfo) => {
	const result = await capture(page, 'fonts.html')
	const fontFaces = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('style')]
			.flatMap(style => [
				...(style.textContent ?? '').matchAll(/font-family:\s*["']?([^"';]+)["']?;[^}]*url\(["']?(data:[^;]+);/g),
			])
			.map(([, family, type]) => `${family} ${type}`)
			.sort()
	)
	expect(fontFaces).toEqual([
		'Cross Origin data:font/woff2',
		'Imported data:font/woff2',
		'In Media data:font/woff2',
		'Inline data:font/woff2',
		'Linked data:font/woff2',
	])
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
