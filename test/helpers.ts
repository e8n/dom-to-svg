import { writeFile } from 'node:fs/promises'

import type { Page, TestInfo } from '@playwright/test'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'

export interface Capture {
	/** The serialized SVG */
	svg: string
	/** Screenshot of the page */
	pageScreenshot: Buffer
}

/**
 * Opens the fixture, converts the document to SVG (with resources inlined) and takes a screenshot of the page.
 */
export async function capture(
	page: Page,
	fixture: string,
	{
		ready,
		inlineDirectly = false,
	}: {
		ready?: () => unknown
		/** Inline resources on the generated SVG document instead of a parsed copy that is attached to the page */
		inlineDirectly?: boolean
	} = {}
): Promise<Capture> {
	await page.goto(`/fixtures/${fixture}`)
	await page.evaluate(() => document.fonts.ready)
	if (ready) {
		await page.evaluate(ready)
	}
	const pageScreenshot = await page.screenshot()
	await page.addScriptTag({ url: '/dom-to-svg.js' })
	const svg = await page.evaluate(async inlineDirectly => {
		const svgDocument = domToSvg.documentToSVG(document)
		if (inlineDirectly) {
			await domToSvg.inlineResources(svgDocument.documentElement)
			return new XMLSerializer().serializeToString(svgDocument)
		}
		// Like svg-screenshots: parse the SVG and attach it to a document, so that it has a window for
		// getComputedStyle() (needed to inline SVG images).
		const parsed = new DOMParser().parseFromString(new XMLSerializer().serializeToString(svgDocument), 'image/svg+xml')
		const svgElement = document.adoptNode(parsed.documentElement)
		document.body.append(svgElement)
		try {
			await domToSvg.inlineResources(svgElement)
			return new XMLSerializer().serializeToString(svgElement)
		} finally {
			svgElement.remove()
		}
	}, inlineDirectly)
	return { svg, pageScreenshot }
}

/**
 * Evaluates the given function with the parsed SVG document in the page.
 */
export function querySvg<T>(page: Page, svg: string, query: (svg: Document) => T): Promise<T> {
	return page.evaluate(
		({ svg, query }) => {
			const svgDocument = new DOMParser().parseFromString(svg, 'image/svg+xml')
			return new Function('svg', `return (${query})(svg)`)(svgDocument)
		},
		{ svg, query: query.toString() }
	) as Promise<T>
}

/** Texts of all <text> elements in document order, whitespace-trimmed. */
export const getTexts = (page: Page, svg: string): Promise<string[]> =>
	querySvg(page, svg, svg =>
		[...svg.querySelectorAll('text')].map(text => text.textContent!.trim()).filter(text => text !== '')
	)

/**
 * Renders the SVG in a new page of the same browser and returns the share of pixels that differ from the page
 * screenshot. Attaches the screenshots and the diff to the test report.
 */
export async function compareRendering(
	page: Page,
	{ svg, pageScreenshot }: Capture,
	testInfo: TestInfo
): Promise<number> {
	const renderPage = await page.context().newPage()
	await renderPage.setViewportSize(page.viewportSize()!)
	await renderPage.goto('about:blank')
	await renderPage.setContent(`<html><body style="margin:0">${svg.replace(/^<\?xml[^>]*>/, '')}</body></html>`)
	await renderPage.waitForTimeout(300)
	const renderScreenshot = await renderPage.screenshot()
	await renderPage.close()

	const expected = PNG.sync.read(pageScreenshot)
	const actual = PNG.sync.read(renderScreenshot)
	const { width, height } = expected
	const diff = new PNG({ width, height })
	const differentPixels = pixelmatch(expected.data, actual.data, diff.data, width, height, { threshold: 0.2 })
	const files: [name: string, body: Buffer | string, contentType: string][] = [
		['page.png', pageScreenshot, 'image/png'],
		['svg.png', renderScreenshot, 'image/png'],
		['diff.png', PNG.sync.write(diff), 'image/png'],
		['capture.svg', svg, 'image/svg+xml'],
	]
	for (const [name, body, contentType] of files) {
		// Written to test-results/ so they can be inspected without the HTML report
		await writeFile(testInfo.outputPath(name), body)
		await testInfo.attach(name, { path: testInfo.outputPath(name), contentType })
	}
	return differentPixels / (width * height)
}

declare global {
	const domToSvg: typeof import('../src/index.js')
}
