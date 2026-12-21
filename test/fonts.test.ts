import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('embeds fonts', async ({ page }, testInfo) => {
	const result = await capture(page, 'fonts.html')
	const fontFaces = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('style')]
			.flatMap(style => [
				...(style.textContent ?? '').matchAll(/font-family:\s*["']?([^"';]+)["']?;[^}]*url\(["']?(data:[^;]+);/g),
			])
			.map(([, family, type]) => `${family} ${type}`)
			.sort()
	)
	expect(fontFaces).toEqual(['Linked data:font/woff2'])
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
