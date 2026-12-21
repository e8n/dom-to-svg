import cssValueParser from 'postcss-value-parser'

import { getAccessibilityAttributes } from './accessibility.js'
import { copyCssStyles, isVisible, isTransparent, parseCSSLength, unescapeStringValue } from './css.js'
import { svgNamespace, isHTMLAnchorElement, isHTMLImageElement, isHTMLElement, isSVGSVGElement } from './dom.js'
import { handleFormControl, isFormControlElement } from './forms.js'
import { createReplacedContentImage } from './replaced.js'
import { createRectangleMask, createRectangleShape, getCornerRadii } from './shapes.js'
import { createBorders } from './borders.js'
import { convertLinearGradient } from './gradients.js'
import { getListMarkerText } from './list.js'
import {
	createStackingLayers,
	establishesStackingContext,
	determineStackingLayer,
	StackingLayers,
	sortStackingLayerChildren,
	cleanupStackingLayerChildren,
} from './stacking.js'
import { handleSvgNode } from './svg.js'
import { TraversalContext, walkNode } from './traversal.js'
import { doRectanglesIntersect, isTaggedUnionMember } from './util.js'

export function handleElement(element: Element, context: Readonly<TraversalContext>): void {
	const cleanupFunctions: (() => void)[] = []

	try {
		const window = element.ownerDocument.defaultView
		if (!window) {
			throw new Error("Element's ownerDocument has no defaultView")
		}

		const bounds = element.getBoundingClientRect() // Includes borders
		const rectanglesIntersect = doRectanglesIntersect(bounds, context.options.captureArea)

		const styles = window.getComputedStyle(element)
		const parentStyles = element.parentElement && window.getComputedStyle(element.parentElement)

		const svgContainer =
			isHTMLAnchorElement(element) && context.options.keepLinks
				? createSvgAnchor(element, context)
				: context.svgDocument.createElementNS(svgNamespace, 'g')

		// Add IDs, classes, debug info
		svgContainer.dataset.tag = element.tagName.toLowerCase()
		const id = element.id || context.getUniqueId(element.classList[0] || element.tagName.toLowerCase())
		svgContainer.id = id
		const className = element.getAttribute('class')
		if (className) {
			svgContainer.setAttribute('class', className)
		}

		// Title
		if (isHTMLElement(element) && element.title) {
			const svgTitle = context.svgDocument.createElementNS(svgNamespace, 'title')
			svgTitle.textContent = element.title
			svgContainer.prepend(svgTitle)
		}

		// Which parent should the container itself be appended to?
		const stackingLayerName = determineStackingLayer(styles, parentStyles)
		const stackingLayer = stackingLayerName ? context.stackingLayers[stackingLayerName] : context.parentStackingLayer
		if (stackingLayer) {
			context.currentSvgParent.setAttribute(
				'aria-owns',
				[context.currentSvgParent.getAttribute('aria-owns'), svgContainer.id].filter(Boolean).join(' ')
			)
		}
		// If the parent is within the same stacking layer, append to the parent.
		// Otherwise append to the right stacking layer.
		const elementToAppendTo = context.parentStackingLayer === stackingLayer ? context.currentSvgParent : stackingLayer
		svgContainer.dataset.zIndex = styles.zIndex // Used for sorting
		elementToAppendTo.append(svgContainer)

		// If the element establishes a stacking context, create subgroups for each stacking layer.
		let childContext: TraversalContext
		let backgroundContainer: SVGElement
		let ownStackingLayers: StackingLayers | undefined
		if (establishesStackingContext(styles, parentStyles)) {
			ownStackingLayers = createStackingLayers(svgContainer)
			backgroundContainer = ownStackingLayers.rootBackgroundAndBorders
			childContext = {
				...context,
				currentSvgParent: svgContainer,
				stackingLayers: ownStackingLayers,
				parentStackingLayer: stackingLayer,
			}
		} else {
			backgroundContainer = svgContainer
			childContext = {
				...context,
				currentSvgParent: svgContainer,
				parentStackingLayer: stackingLayer,
			}
		}

		// Opacity
		if (styles.opacity !== '1') {
			svgContainer.setAttribute('opacity', styles.opacity)
		}

		// Accessibility
		for (const [name, value] of getAccessibilityAttributes(element, context)) {
			svgContainer.setAttribute(name, value)
		}

		// Handle ::before and ::after by creating temporary child elements in the DOM.
		// Avoid infinite loop, in case `element` already is already a synthetic element created by us for a pseudo element.
		if (isHTMLElement(element) && !element.dataset.pseudoElement) {
			const handlePseudoElement = (pseudoSelector: '::before' | '::after', position: 'prepend' | 'append'): void => {
				const pseudoElementStyles = window.getComputedStyle(element, pseudoSelector)
				const content = cssValueParser(pseudoElementStyles.content).nodes.find(
					isTaggedUnionMember('type', 'string' as const)
				)
				if (!content) {
					return
				}
				// Pseudo elements are inline by default (like a span)
				const span = element.ownerDocument.createElement('span')
				span.dataset.pseudoElement = pseudoSelector
				copyCssStyles(pseudoElementStyles, span.style)
				span.textContent = unescapeStringValue(content.value)
				element.dataset.pseudoElementOwner = id
				cleanupFunctions.push(() => element.removeAttribute('data-pseudo-element-owner'))
				const style = element.ownerDocument.createElement('style')
				// Hide the *actual* pseudo element temporarily while we have a real DOM equivalent in the DOM
				style.textContent = `[data-pseudo-element-owner="${id}"]${pseudoSelector} { display: none !important; }`
				element.before(style)
				cleanupFunctions.push(() => style.remove())
				element[position](span)
				cleanupFunctions.push(() => span.remove())
			}
			handlePseudoElement('::before', 'prepend')
			handlePseudoElement('::after', 'append')
			handleListMarker(element, styles, id, cleanupFunctions)
		}

		if (rectanglesIntersect) {
			addBackgroundAndBorders(styles, bounds, backgroundContainer, window, context)
		}

		// If element is overflow: hidden, create a masking rectangle to hide any overflowing content of any descendants.
		// Use <mask> instead of <clipPath> as Figma supports <mask>, but not <clipPath>.
		const clipsX = styles.overflowX !== 'visible'
		const clipsY = styles.overflowY !== 'visible'
		if (clipsX || clipsY) {
			// Only `overflow: clip` can be combined with `visible` on the other axis.
			const unbounded = 1e6
			const visibleRectangle = {
				x: clipsX ? bounds.x : bounds.x - unbounded,
				y: clipsY ? bounds.y : bounds.y - unbounded,
				width: clipsX ? bounds.width : bounds.width + 2 * unbounded,
				height: clipsY ? bounds.height : bounds.height + 2 * unbounded,
			}
			// Content is clipped to the rounded corners
			const radii = clipsX && clipsY ? getCornerRadii(styles, bounds) : undefined
			const mask = createRectangleMask(visibleRectangle, radii, 'mask-for-' + id, context)
			svgContainer.append(mask)
			svgContainer.setAttribute('mask', `url(#${mask.id})`)
			childContext = {
				...childContext,
				ancestorMasks: [{ mask, forElement: element }, ...childContext.ancestorMasks],
			}
		}

		if (
			isHTMLElement(element) &&
			(styles.position === 'absolute' || styles.position === 'fixed') &&
			context.ancestorMasks.length > 0 &&
			element.offsetParent
		) {
			// Absolute and fixed elements are out of the flow and will bleed out of an `overflow: hidden` ancestor
			// as long as their offsetParent is higher up than the mask element.
			for (const { mask, forElement } of context.ancestorMasks) {
				if (element.offsetParent.contains(forElement) || element.offsetParent === forElement) {
					// Add a cutout to the ancestor mask
					const visibleRectangle = createBox(bounds, context)
					visibleRectangle.setAttribute('fill', '#ffffff')
					mask.append(visibleRectangle)
				} else {
					break
				}
			}
		}

		if (
			rectanglesIntersect &&
			isHTMLImageElement(element) &&
			// Make sure the element has a src/srcset attribute (the relative URL). `element.src` is absolute and always defined.
			(element.getAttribute('src') || element.getAttribute('srcset'))
		) {
			if (isVisible(styles)) {
				const { image, mask } = createReplacedContentImage(
					element.currentSrc || element.src,
					element.naturalWidth,
					element.naturalHeight,
					styles,
					bounds,
					id,
					context
				)
				if (element.alt) {
					image.setAttribute('aria-label', element.alt)
				}
				svgContainer.append(...(mask ? [mask] : []), image)
			}
		} else if (isFormControlElement(element)) {
			// Form controls render their content natively, their children (e.g. <option>s) are not rendered as-is.
			if (rectanglesIntersect && bounds.width > 0 && bounds.height > 0 && isVisible(styles)) {
				handleFormControl(element, styles, bounds, svgContainer, childContext)
			}
		} else if (rectanglesIntersect && isSVGSVGElement(element) && isVisible(styles)) {
			handleSvgNode(element, { ...childContext, idPrefix: `${id}-` })
		} else {
			// Walk children even if rectangles don't intersect,
			// because children can overflow the parent's bounds as long as overflow: visible (default).
			for (const child of element.childNodes) {
				walkNode(child, childContext)
			}
			if (ownStackingLayers) {
				sortStackingLayerChildren(ownStackingLayers)
				cleanupStackingLayerChildren(ownStackingLayers)
			}
		}
	} finally {
		for (const cleanup of cleanupFunctions) {
			cleanup()
		}
	}
}

/**
 * Renders the `::marker` of list items (numbers, bullets) by temporarily inserting a real element into the DOM.
 */
function handleListMarker(
	element: HTMLElement,
	styles: CSSStyleDeclaration,
	id: string,
	cleanupFunctions: (() => void)[]
): void {
	const markerText = getListMarkerText(element, styles)
	if (!markerText) {
		return
	}
	const window = element.ownerDocument.defaultView!
	const markerStyles = window.getComputedStyle(element, '::marker')
	const span = element.ownerDocument.createElement('span')
	span.dataset.pseudoElement = '::marker'
	for (const property of [
		'color',
		'font-family',
		'font-size',
		'font-style',
		'font-variant',
		'font-variant-numeric',
		'font-weight',
		'font-stretch',
		'letter-spacing',
	]) {
		span.style.setProperty(property, markerStyles.getPropertyValue(property))
	}
	span.style.whiteSpace = 'pre'
	span.style.display = 'inline'
	span.textContent = markerText

	if (styles.listStylePosition === 'inside') {
		// The marker is an inline box at the start of the content. Replace it with the span (which takes the same space).
		element.dataset.pseudoElementOwner = id
		cleanupFunctions.push(() => element.removeAttribute('data-pseudo-element-owner'))
		const style = element.ownerDocument.createElement('style')
		style.textContent = `[data-pseudo-element-owner="${id}"] { list-style: none !important; }`
		element.before(style)
		cleanupFunctions.push(() => style.remove())
		element.prepend(span)
	} else {
		// The marker sits outside of the principal box, ending where the content starts.
		// An absolutely positioned element without offsets stays at its static position (the start of the first line),
		// so it doesn't affect layout. Shift it by its own width so it ends there.
		span.style.position = 'absolute'
		element.prepend(span)
		const width = span.getBoundingClientRect().width
		if (styles.direction === 'rtl') {
			span.style.marginRight = `${-width}px`
		} else {
			span.style.marginLeft = `${-width}px`
		}
	}
	cleanupFunctions.push(() => span.remove())
}

function addBackgroundAndBorders(
	styles: CSSStyleDeclaration,
	bounds: DOMRect,
	backgroundAndBordersContainer: SVGElement,
	window: Window,
	context: Pick<TraversalContext, 'getUniqueId' | 'svgDocument'>
): void {
	if (isVisible(styles)) {
		if (
			bounds.width > 0 &&
			bounds.height > 0 &&
			(!isTransparent(styles.backgroundColor) || styles.backgroundImage !== 'none')
		) {
			const box = createBackgroundBox(bounds, styles, context)
			backgroundAndBordersContainer.append(box)
			if (styles.backgroundImage !== 'none') {
				const backgrounds = cssValueParser(styles.backgroundImage)
					.nodes.filter(isTaggedUnionMember('type', 'function' as const))
					.reverse()
				const xBackgroundPositions = styles.backgroundPositionX.split(/\s*,\s*/g)
				const yBackgroundPositions = styles.backgroundPositionY.split(/\s*,\s*/g)
				const backgroundRepeats = styles.backgroundRepeat.split(/\s*,\s*/g)
				for (const [index, backgroundNode] of backgrounds.entries()) {
					const backgroundPositionX = parseCSSLength(xBackgroundPositions[index]!, bounds.width) ?? 0
					const backgroundPositionY = parseCSSLength(yBackgroundPositions[index]!, bounds.height) ?? 0
					const backgroundRepeat = backgroundRepeats[index]
					if (backgroundNode.value === 'url' && backgroundNode.nodes[0]) {
						const urlArgument = backgroundNode.nodes[0]
						const image = context.svgDocument.createElementNS(svgNamespace, 'image')
						image.id = context.getUniqueId('background-image') // read by inlineResources()
						const [cssWidth = 'auto', cssHeight = 'auto'] = styles.backgroundSize.split(' ')
						const backgroundWidth = parseCSSLength(cssWidth, bounds.width) ?? bounds.width
						const backgroundHeight = parseCSSLength(cssHeight, bounds.height) ?? bounds.height
						image.setAttribute('width', backgroundWidth.toString())
						image.setAttribute('height', backgroundHeight.toString())
						if (cssWidth !== 'auto' && cssHeight !== 'auto') {
							image.setAttribute('preserveAspectRatio', 'none')
						} else if (styles.backgroundSize === 'contain') {
							image.setAttribute('preserveAspectRatio', 'xMidYMid meet')
						} else if (styles.backgroundSize === 'cover') {
							image.setAttribute('preserveAspectRatio', 'xMidYMid slice')
						}
						// Technically not correct, because relative URLs should be resolved relative to the stylesheet,
						// not the page. But we have no means to know what stylesheet the style came from
						// (unless we iterate through all rules in all style sheets and find the matching one).
						const url = new URL(unescapeStringValue(urlArgument.value), window.location.href)
						image.setAttribute('xlink:href', url.href)

						if (
							backgroundRepeat === 'no-repeat' ||
							(backgroundPositionX === 0 &&
								backgroundPositionY === 0 &&
								backgroundWidth === bounds.width &&
								backgroundHeight === bounds.height)
						) {
							image.setAttribute('x', bounds.x.toString())
							image.setAttribute('y', bounds.y.toString())
							backgroundAndBordersContainer.append(image)
						} else {
							image.setAttribute('x', '0')
							image.setAttribute('y', '0')
							const pattern = context.svgDocument.createElementNS(svgNamespace, 'pattern')
							pattern.setAttribute('patternUnits', 'userSpaceOnUse')
							pattern.setAttribute('patternContentUnits', 'userSpaceOnUse')
							pattern.setAttribute('x', (bounds.x + backgroundPositionX).toString())
							pattern.setAttribute('y', (bounds.y + backgroundPositionY).toString())
							pattern.setAttribute(
								'width',
								(backgroundRepeat === 'repeat' || backgroundRepeat === 'repeat-x'
									? backgroundWidth
									: // If background shouldn't repeat on this axis, make the tile as big as the element so the repetition is cut off.
										backgroundWidth + bounds.x + backgroundPositionX
								).toString()
							)
							pattern.setAttribute(
								'height',
								(backgroundRepeat === 'repeat' || backgroundRepeat === 'repeat-y'
									? backgroundHeight
									: // If background shouldn't repeat on this axis, make the tile as big as the element so the repetition is cut off.
										backgroundHeight + bounds.y + backgroundPositionY
								).toString()
							)
							pattern.id = context.getUniqueId('pattern')
							pattern.append(image)
							box.before(pattern)
							box.setAttribute('fill', `url(#${pattern.id})`)
						}
					} else if (/^(-webkit-)?linear-gradient$/.test(backgroundNode.value)) {
						const linearGradientCss = cssValueParser.stringify(backgroundNode)
						const svgLinearGradient = convertLinearGradient(linearGradientCss, context)
						if (backgroundPositionX !== 0 || backgroundPositionY !== 0) {
							svgLinearGradient.setAttribute(
								'gradientTransform',
								`translate(${backgroundPositionX}, ${backgroundPositionY})`
							)
						}
						svgLinearGradient.id = context.getUniqueId('linear-gradient')
						box.before(svgLinearGradient)
						box.setAttribute('fill', `url(#${svgLinearGradient.id})`)
					}
				}
			}
		}

		backgroundAndBordersContainer.append(...createBorders(styles, bounds, context))
	}
}

function createBox(bounds: DOMRectReadOnly, context: Pick<TraversalContext, 'svgDocument'>): SVGRectElement {
	const box = context.svgDocument.createElementNS(svgNamespace, 'rect')

	// TODO consider rotation
	box.setAttribute('width', bounds.width.toString())
	box.setAttribute('height', bounds.height.toString())
	box.setAttribute('x', bounds.x.toString())
	box.setAttribute('y', bounds.y.toString())

	return box
}

/**
 * Creates the shape that is filled with the background, with the (per-corner) border radii.
 */
function createBackgroundBox(
	bounds: DOMRectReadOnly,
	styles: CSSStyleDeclaration,
	context: Pick<TraversalContext, 'svgDocument'>
): SVGRectElement | SVGPathElement {
	const background = createRectangleShape(bounds, getCornerRadii(styles, bounds), context)
	background.setAttribute('fill', styles.backgroundColor || 'transparent')
	return background
}

function createSvgAnchor(element: HTMLAnchorElement, context: Pick<TraversalContext, 'svgDocument'>): SVGAElement {
	const svgAnchor = context.svgDocument.createElementNS(svgNamespace, 'a')
	if (element.href && !element.href.startsWith('javascript:')) {
		svgAnchor.setAttribute('href', element.href)
	}
	if (element.rel) {
		svgAnchor.setAttribute('rel', element.rel)
	}
	if (element.target) {
		svgAnchor.setAttribute('target', element.target)
	}
	if (element.download) {
		svgAnchor.setAttribute('download', element.download)
	}
	return svgAnchor
}
