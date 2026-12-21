import { isVisible } from './css.js'
import { svgNamespace } from './dom.js'
import { createTextShadowFilter } from './shadows.js'
import { TraversalContext } from './traversal.js'
import { doRectanglesIntersect, assert } from './util.js'

export function handleTextNode(textNode: Text, context: TraversalContext): void {
	if (!textNode.ownerDocument.defaultView) {
		throw new Error("Element's ownerDocument has no defaultView")
	}
	const window = textNode.ownerDocument.defaultView
	// The element the text inherits its styles from in the flat tree: the <slot> it is assigned to, or the shadow host
	// for text directly in a shadow root.
	const parentElement =
		textNode.assignedSlot ??
		textNode.parentElement ??
		((textNode.parentNode as ShadowRoot | null)?.host as HTMLElement | undefined)
	if (!parentElement) {
		return
	}
	const styles = window.getComputedStyle(parentElement)
	if (!isVisible(styles)) {
		return
	}

	const selection = window.getSelection()
	assert(
		selection,
		'Could not obtain selection from window. Selection is needed for detecting whitespace collapsing in text.'
	)

	const svgTextElement = context.svgDocument.createElementNS(svgNamespace, 'text')

	// Copy text styles
	// https://css-tricks.com/svg-properties-and-css
	copyTextStyles(styles, svgTextElement)

	const tabSize = parseInt(styles.tabSize, 10)

	// Position text at its baseline (the default of SVG). dominant-baseline is not supported by many editors.
	const descent = getFontDescent(styles, parentElement.ownerDocument)

	/**
	 * Returns the text of the range with whitespace collapsed like it is rendered.
	 */
	const getRangeText = (range: Range): string => {
		// range.toString() returns the text including whitespace.
		// by adding the range to a Selection, then getting the text from that selection,
		// we can let the DOM handle whitespace collapsing the same way as innerText (but for a Range).
		// For this to work, the parent element must not forbid user selection.
		const previousUserSelect = parentElement.style.userSelect
		parentElement.style.userSelect = 'all'
		try {
			selection.removeAllRanges()
			selection.addRange(range)
			return (
				selection
					.toString()
					// SVG does not support tabs in text. Tabs get rendered as one space character. Convert the
					// tabs to spaces according to tab-size instead.
					// Ideally we would keep the tab and create offset tspans.
					.replace(/\t/g, ' '.repeat(tabSize))
					// A preserved line break at the end of the line would be rendered as a space.
					.replace(/\r?\n$/, '')
			)
		} finally {
			parentElement.style.userSelect = previousUserSelect
			selection.removeAllRanges()
		}
	}

	const ellipsis = getEllipsis(parentElement, window)

	const lineRange = textNode.ownerDocument.createRange()
	lineRange.setStart(textNode, 0)
	lineRange.setEnd(textNode, 0)
	while (true) {
		const addTextSpanForLineRange = (): void => {
			if (lineRange.collapsed) {
				return
			}
			// The line can consist of multiple rectangles, e.g. one per bidirectional text run.
			const lineRectangle = lineRange.getBoundingClientRect()
			if (!doRectanglesIntersect(lineRectangle, context.options.captureArea)) {
				return
			}
			const textSpan = context.svgDocument.createElementNS(svgNamespace, 'tspan')
			textSpan.setAttribute('xml:space', 'preserve')

			let textWidth = lineRectangle.width
			if (ellipsis && lineRectangle.right > ellipsis.lineEnd + 0.5) {
				// The line overflows and is truncated with an ellipsis
				if (lineRectangle.left >= ellipsis.lineEnd - ellipsis.width) {
					return
				}
				const truncatedRange = truncateRange(lineRange, ellipsis.lineEnd - ellipsis.width)
				textSpan.textContent = getRangeText(truncatedRange) + ellipsis.text
				textWidth = truncatedRange.getBoundingClientRect().width + ellipsis.width
			} else {
				textSpan.textContent = getRangeText(lineRange)
			}

			// With direction: rtl, the text is anchored at its right end (text-anchor: start)
			textSpan.setAttribute('x', (styles.direction === 'rtl' ? lineRectangle.right : lineRectangle.x).toString())
			textSpan.setAttribute('y', (lineRectangle.bottom - descent).toString())
			textSpan.setAttribute('textLength', textWidth.toString())
			textSpan.setAttribute('lengthAdjust', 'spacingAndGlyphs')
			svgTextElement.append(textSpan)
		}
		try {
			lineRange.setEnd(textNode, lineRange.endOffset + 1)
		} catch (error) {
			if ((error as DOMException).code === DOMException.INDEX_SIZE_ERR) {
				// Reached the end
				addTextSpanForLineRange()
				break
			}
			throw error
		}
		// getClientRects() returns one rectangle for each line of a text node.
		const lineRectangles = lineRange.getClientRects()
		// If no lines
		if (!lineRectangles[0]) {
			// Pure whitespace text nodes are collapsed and not rendered.
			return
		}
		// If two (unique) lines
		// For some reason, Chrome returns 2 identical DOMRects for text with text-overflow: ellipsis.
		// At preserved line breaks (white-space: pre), Chrome returns additional rectangles on the same line for the
		// line break character, so compare the first with the last rectangle.
		const lastLineRectangle = lineRectangles[lineRectangles.length - 1]!
		if (lineRectangles.length > 1 && lineRectangles[0].top !== lastLineRectangle.top) {
			// Crossed a line break.
			// Go back one character to select exactly the previous line.
			lineRange.setEnd(textNode, lineRange.endOffset - 1)
			// Add <tspan> for exactly that line
			addTextSpanForLineRange()
			// Start on the next line.
			lineRange.setStart(textNode, lineRange.endOffset)
		}
	}

	const textShadowFilter = createTextShadowFilter(styles, context)
	if (textShadowFilter) {
		svgTextElement.setAttribute('filter', `url(#${textShadowFilter.id})`)
		context.currentSvgParent.append(textShadowFilter)
	}
	context.currentSvgParent.append(svgTextElement)
}

const canvases = new WeakMap<Document, CanvasRenderingContext2D>()

/**
 * Returns the distance from the baseline to the bottom of the content area of the font, which is the bottom of the
 * rectangles of text ranges.
 */
export function getFontDescent(styles: CSSStyleDeclaration, document: Document): number {
	let context = canvases.get(document)
	if (!context) {
		context = document.createElement('canvas').getContext('2d')!
		canvases.set(document, context)
	}
	context.font = [
		styles.fontStyle,
		styles.fontVariantCaps === 'small-caps' ? 'small-caps' : '',
		styles.fontWeight,
		styles.fontSize,
		styles.fontFamily,
	]
		.filter(Boolean)
		.join(' ')
	const metrics = context.measureText('x')
	// fontBoundingBoxDescent is the descent of the font's content area
	return metrics.fontBoundingBoxDescent ?? parseFloat(styles.fontSize) * 0.2
}

/**
 * If the text is in a block that truncates overflowing text with an ellipsis (`text-overflow: ellipsis`), returns the
 * end of the line box and the rendered ellipsis.
 */
function getEllipsis(
	parentElement: Element,
	window: Window
): { lineEnd: number; width: number; text: string } | undefined {
	// text-overflow is not inherited, it applies to the block container
	for (let element: Element | null = parentElement; element; element = element.parentElement) {
		const styles = window.getComputedStyle(element)
		if (styles.textOverflow !== 'clip' && styles.textOverflow !== '' && styles.overflowX !== 'visible') {
			if (styles.direction === 'rtl') {
				// Not supported
				return undefined
			}
			const text = styles.textOverflow === 'ellipsis' ? '\u2026' : (styles.textOverflow.match(/^"(.*)"$/)?.[1] ?? '')
			// Measure the ellipsis in the font of the text
			const measure = parentElement.ownerDocument.createElement('span')
			measure.textContent = text
			measure.style.cssText =
				'position: absolute !important; visibility: hidden !important; white-space: pre !important;'
			parentElement.append(measure)
			const width = measure.getBoundingClientRect().width
			measure.remove()
			const bounds = element.getBoundingClientRect()
			const lineEnd = bounds.left + element.clientLeft + element.clientWidth - parseFloat(styles.paddingRight)
			return { lineEnd, width, text }
		}
		if (styles.display !== 'inline' && styles.display !== 'contents') {
			return undefined
		}
	}
	return undefined
}

/**
 * Returns the longest start of the range that ends before the given x coordinate.
 */
function truncateRange(range: Range, maxRight: number): Range {
	const truncated = range.cloneRange()
	let low = range.startOffset
	let high = range.endOffset
	while (low < high) {
		const middle = Math.ceil((low + high) / 2)
		truncated.setEnd(range.endContainer, middle)
		if (truncated.getBoundingClientRect().right <= maxRight + 0.5) {
			low = middle
		} else {
			high = middle - 1
		}
	}
	truncated.setEnd(range.endContainer, low)
	return truncated
}

export const textAttributes = new Set([
	'color',
	'font-family',
	'font-size',
	'font-size-adjust',
	'font-stretch',
	'font-style',
	'font-variant',
	'font-weight',
	'direction',
	'letter-spacing',
	'text-decoration',
	'text-anchor',
	'text-decoration',
	'text-rendering',
	'unicode-bidi',
	'word-spacing',
	'writing-mode',
	'user-select',
] as const)
export function copyTextStyles(styles: CSSStyleDeclaration, svgElement: SVGElement): void {
	for (const textProperty of textAttributes) {
		const value = styles.getPropertyValue(textProperty)
		if (value) {
			svgElement.setAttribute(textProperty, value)
		}
	}
	// tspan uses fill, CSS uses color
	svgElement.setAttribute('fill', styles.color)
}
