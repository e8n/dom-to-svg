import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

declare global {
	interface Window {
		videoPlaying: Promise<void>
	}
}

test('renders canvas content, video frames and posters', async ({ page }, testInfo) => {
	const result = await capture(page, 'media.html', { ready: () => window.videoPlaying })
	const images = await querySvg(page, result.svg, svg =>
		['drawing', 'rounded', 'poster', 'playing'].map(id => {
			const image = svg.querySelector(`#${id}-image`)
			return image && image.getAttribute('xlink:href')!.slice(0, 22)
		})
	)
	expect(images).toEqual(Array(4).fill('data:image/png;base64,'))
	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
