import { expect, test } from '@playwright/test'

import { capture, compareRendering, querySvg } from './helpers.js'

test('renders images with border-radius, object-fit and object-position', async ({ page }, testInfo) => {
	const result = await capture(page, 'images.html')
	// Content boxes in the page: [x, y, width, height]
	const contentBoxes = await page.evaluate(() =>
		Object.fromEntries(
			[...document.images].map(image => {
				const bounds = image.getBoundingClientRect()
				const styles = getComputedStyle(image)
				const left = parseFloat(styles.borderLeftWidth) + parseFloat(styles.paddingLeft)
				const top = parseFloat(styles.borderTopWidth) + parseFloat(styles.paddingTop)
				return [image.id, [bounds.x + left, bounds.y + top, bounds.width - 2 * left, bounds.height - 2 * top]]
			})
		)
	)
	const images = await querySvg(page, result.svg, svg =>
		Object.fromEntries(
			[...svg.querySelectorAll('image')].map(image => [
				image.id.replace(/-image$/, ''),
				{
					rect: ['x', 'y', 'width', 'height'].map(name => parseFloat(image.getAttribute(name)!)),
					masked: image.hasAttribute('mask'),
				},
			])
		)
	)
	const box = (id: string): number[] => contentBoxes[id]!
	const expectRect = (id: string, [x, y, width, height]: number[], masked: boolean): void => {
		expect(images[id]!.masked, id).toBe(masked)
		for (const [index, value] of [x, y, width, height].entries()) {
			expect(images[id]!.rect[index], `${id} ${index}`).toBeCloseTo(value!, 1)
		}
	}
	// Rounded corners clip the image
	expectRect('round', box('round'), true)
	// Placed inside border and padding, clipped to the inner radius
	expectRect('bordered', box('bordered'), true)
	// object-fit: fill stretches to the content box
	expectRect('fill', box('fill'), false)
	// object-fit: contain (square image in a 160x60 box)
	const [cx, cy, cw] = box('contain')
	expectRect('contain', [cx! + (cw! - 60) / 2, cy!, 60, 60], false)
	// object-fit: cover is clipped
	const [vx, vy] = box('cover')
	expectRect('cover', [vx!, vy! - 50, 160, 160], true)
	// object-position: 50% 0%
	const [tx, ty] = box('cover-top')
	expectRect('cover-top', [tx!, ty!, 160, 160], true)

	expect(await compareRendering(page, result, testInfo)).toBeLessThan(0.01)
})
