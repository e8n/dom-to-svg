import * as postcss from 'postcss'
import cssValueParser from 'postcss-value-parser'

import { unescapeStringValue } from './css.js'
import { isSVGImageElement, isSVGStyleElement, svgNamespace, xlinkNamespace } from './dom.js'
import { handleSvgNode } from './svg.js'
import { assert } from './util.js'

/**
 * Inlines all external resources of the given element, such as fonts and images.
 *
 * Fonts and binary images are inlined as Base64 data: URIs.
 *
 * Images that reference another SVG are inlined by inlining the embedded SVG into the output SVG.
 * This needs a window (`defaultView`) so that `getComputedStyle()` can be used. If the element's document has no window
 * (like the document returned by `elementToSVG()`), the element is temporarily attached to the current document.
 */
export async function inlineResources(element: Element): Promise<void> {
	const { ownerDocument } = element
	// The document of the current window, if any
	const currentDocument = globalThis.document as Document | undefined
	if (!ownerDocument.defaultView && currentDocument?.body) {
		// The SVG document returned by elementToSVG() has no window, which is needed to inline SVG images. Temporarily
		// attach the SVG to the current document.
		let root: Element = element
		while (root.parentElement) {
			root = root.parentElement
		}
		const { parentNode, nextSibling } = root
		const container = currentDocument.createElement('div')
		container.style.cssText =
			'position: absolute !important; width: 0 !important; height: 0 !important; overflow: hidden !important;'
		container.append(root)
		currentDocument.body.append(container)
		try {
			await inlineResourcesAttached(element)
		} finally {
			parentNode?.insertBefore(ownerDocument.adoptNode(root), nextSibling)
			container.remove()
		}
		return
	}
	await inlineResourcesAttached(element)
}

async function inlineResourcesAttached(element: Element): Promise<void> {
	await Promise.all([
		...[...element.children].map(inlineResourcesAttached),
		(async () => {
			if (isSVGImageElement(element)) {
				const href = getHref(element)
				const blob = await fetchResource(href)
				if (blob.type === 'image/svg+xml') {
					// If the image is an SVG, inline it into the output SVG.
					// Some tools (e.g. Figma) do not support nested SVG.

					assert(element.ownerDocument, 'Expected <image> element to have ownerDocument')

					// Replace <image> with inline <svg>
					const embeddedSvgDocument = new DOMParser().parseFromString(await blob.text(), 'image/svg+xml') as XMLDocument
					const svgRoot = embeddedSvgDocument.documentElement as Element as SVGSVGElement
					svgRoot.setAttribute('x', element.getAttribute('x')!)
					svgRoot.setAttribute('y', element.getAttribute('y')!)
					svgRoot.setAttribute('width', element.getAttribute('width')!)
					svgRoot.setAttribute('height', element.getAttribute('height')!)
					svgRoot.remove()
					element.replaceWith(svgRoot)
					try {
						// Let handleSvgNode inline the <svg> into a simple <g>
						const svgDocument = element.ownerDocument
						const mount = svgDocument.createElementNS(svgNamespace, 'g')
						assert(element.id, '<image> element must have ID')
						handleSvgNode(svgRoot, {
							currentSvgParent: mount,
							svgDocument,
							idPrefix: `${element.id}-`,
							options: {
								// SVGs embedded through <img> are never interactive.
								keepLinks: false,
								captureArea: svgRoot.viewBox.baseVal,
							},
						})

						// Replace the <svg> element with the <g>
						mount.dataset.tag = 'img'
						mount.setAttribute('role', 'img')
						svgRoot.replaceWith(mount)
					} finally {
						svgRoot.remove()
					}
				} else {
					// Inline binary images as base64 data: URL
					const dataUrl = await blobToDataURL(blob)
					element.dataset.src = href
					element.setAttribute('xlink:href', dataUrl.href)
				}
			} else if (isSVGStyleElement(element)) {
				try {
					const stylesheetHref = element.dataset.stylesheetHref
					if (stylesheetHref) {
						// Cross-origin stylesheet that couldn't be read from the document
						element.textContent = await fetchFontFaceRules(stylesheetHref)
						delete element.dataset.stylesheetHref
					}
					const promises: Promise<void>[] = []
					// Walk the stylesheet and replace @font-face src URLs with data URIs
					const parsedSheet = postcss.parse(element.textContent ?? '')
					parsedSheet.walkAtRules('font-face', fontFaceRule => {
						fontFaceRule.walkDecls('src', sourceDeclaration => {
							const parsedSourceValue = cssValueParser(sourceDeclaration.value)
							const urlPromises: Promise<void>[] = []
							parsedSourceValue.walk(node => {
								if (node.type === 'function' && node.value === 'url' && node.nodes[0]) {
									const urlArgumentNode = node.nodes[0]
									if (urlArgumentNode.type === 'string' || urlArgumentNode.type === 'word') {
										urlPromises.push(inlineCssFontUrlArgumentNode(urlArgumentNode))
									}
								}
							})
							// Update the declaration once the URLs were replaced
							promises.push(
								Promise.all(urlPromises).then(() => {
									sourceDeclaration.value = cssValueParser.stringify(parsedSourceValue.nodes)
								})
							)
						})
					})
					await Promise.all(promises)
					// Update <style> element with updated CSS
					element.textContent = parsedSheet.toString()
				} catch (error) {
					console.error('Error inlining stylesheet', element.sheet, error)
				}
			}
		})().catch(error => {
			console.error('Error inlining resource for element', element, error)
		}),
	])
}

/**
 * Fetches the font from a `url()` CSS node and replaces it with a `data:` URI of the content.
 */
async function inlineCssFontUrlArgumentNode(
	urlArgumentNode: cssValueParser.StringNode | cssValueParser.WordNode
): Promise<void> {
	try {
		const url = new URL(unescapeStringValue(urlArgumentNode.value))
		const blob = await fetchResource(url.href)
		const fontType = await getFontType(blob)
		if (!fontType) {
			throw new Error(
				`Invalid response MIME type inlining font at ${url.href}: Expected font MIME type, got ${blob.type}`
			)
		}
		const dataUrl = await blobToDataURL(fontType === blob.type ? blob : new Blob([blob], { type: fontType }))
		urlArgumentNode.value = dataUrl.href
	} catch (error) {
		console.error(`Error inlining ${urlArgumentNode.value}`, error)
	}
}

/**
 * Returns the URL of an <image>.
 *
 * `element.href.baseVal` is not enough: elements created by `elementToSVG()` have an `xlink:href` attribute without
 * namespace (it only gets a namespace once the SVG is serialized and parsed again), which Chrome does not reflect.
 */
const getHref = (element: SVGImageElement): string =>
	element.getAttributeNS(xlinkNamespace, 'href') ||
	element.getAttribute('xlink:href') ||
	element.getAttribute('href') ||
	element.href.baseVal

const FONT_SIGNATURES: [signature: string, type: string][] = [
	['wOF2', 'font/woff2'],
	['wOFF', 'font/woff'],
	['OTTO', 'font/otf'],
	['\x00\x01\x00\x00', 'font/ttf'],
	['true', 'font/ttf'],
	['ttcf', 'font/collection'],
]

/**
 * Returns the MIME type of a font, or `undefined` if the blob is not a font.
 * Many servers serve fonts as `application/octet-stream` or other generic types, so the file signature is checked.
 */
async function getFontType(blob: Blob): Promise<string | undefined> {
	if (
		blob.type.startsWith('font/') ||
		blob.type.startsWith('application/font-') ||
		blob.type.startsWith('application/x-font-') ||
		blob.type.startsWith('image/svg+xml') ||
		blob.type.startsWith('application/vnd.ms-fontobject')
	) {
		return blob.type
	}
	const signature = String.fromCharCode(...new Uint8Array(await blob.slice(0, 4).arrayBuffer()))
	return FONT_SIGNATURES.find(([fontSignature]) => fontSignature === signature)?.[1]
}

/**
 * Fetches a stylesheet and returns its @font-face rules (including the ones of imported stylesheets) with URLs
 * resolved to absolute URLs.
 */
async function fetchFontFaceRules(href: string, depth = 0): Promise<string> {
	const response = await fetchResource(href)
	const stylesheet = postcss.parse(await response.text())
	const rules: string[] = []
	const imports: Promise<string>[] = []
	stylesheet.walkAtRules(atRule => {
		if (atRule.name === 'import' && depth < 5) {
			const importUrl = cssValueParser(atRule.params).nodes.find(
				node => node.type === 'string' || (node.type === 'function' && node.value === 'url')
			)
			const value = importUrl?.type === 'function' ? importUrl.nodes[0]?.value : importUrl?.value
			if (value) {
				imports.push(
					fetchFontFaceRules(new URL(unescapeStringValue(value), href).href, depth + 1).catch(error => {
						console.error('Error fetching imported stylesheet', value, error)
						return ''
					})
				)
			}
		} else if (atRule.name === 'font-face') {
			atRule.walkDecls('src', declaration => {
				const parsedSourceValue = cssValueParser(declaration.value)
				parsedSourceValue.walk(node => {
					if (node.type === 'function' && node.value === 'url' && node.nodes[0]) {
						const urlArgumentNode = node.nodes[0]
						if (urlArgumentNode.type === 'string' || urlArgumentNode.type === 'word') {
							urlArgumentNode.value = new URL(unescapeStringValue(urlArgumentNode.value), href).href
						}
					}
				})
				declaration.value = cssValueParser.stringify(parsedSourceValue.nodes)
			})
			rules.push(atRule.toString())
		}
	})
	return [...(await Promise.all(imports)), ...rules].filter(Boolean).join('\n')
}

const FETCH_TIMEOUT = 10000

/**
 * Fetches a resource. Gives up after a timeout, which covers reading the body.
 *
 * The request is aborted on timeout. Otherwise it would keep a connection open, and browsers only open a few
 * connections per host, so later requests to the same host (e.g. of later captures in a long-lived extension
 * page) would wait for them and time out, too.
 */
async function fetchResource(url: string): Promise<Blob> {
	assert(url, 'No URL passed')
	const controller = new AbortController()
	const timeout = setTimeout(() => controller.abort(new Error(`Timeout fetching ${url}`)), FETCH_TIMEOUT)
	try {
		const response = await fetch(url, { signal: controller.signal })
		if (!response.ok) {
			throw new Error(response.statusText)
		}
		return await response.blob()
	} finally {
		clearTimeout(timeout)
	}
}

async function blobToDataURL(blob: Blob): Promise<URL> {
	const reader = new FileReader()
	await new Promise<void>((resolve, reject) => {
		reader.addEventListener('error', () => reject(new Error('Error loading resource with FileLoader')))
		reader.addEventListener('load', () => resolve())
		reader.readAsDataURL(blob)
	})
	return new URL(reader.result as string)
}
