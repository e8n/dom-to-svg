import { expect, test } from '@playwright/test'

import { capture, querySvg } from './helpers.js'

test('inlines images directly on the generated SVG document', async ({ page }) => {
	const result = await capture(page, 'inline.html', { inlineDirectly: true })
	const hrefs = await querySvg(page, result.svg, svg =>
		[...svg.querySelectorAll('image')].map(image => image.getAttribute('xlink:href')!.slice(0, 22))
	)
	expect(hrefs).toEqual(['data:image/png;base64,', 'data:image/png;base64,'])
})
