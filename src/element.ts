import cssValueParser from 'postcss-value-parser'

import { getAccessibilityAttributes } from './accessibility.js'
import {
	copyCssStyles,
	getStandardProperties,
	isPositioned,
	isTransparent,
	isVisible,
	unescapeStringValue,
} from './css.js'
import {
	svgNamespace,
	hasStyle,
	isShadowRoot,
	isHTMLAnchorElement,
	isHTMLCanvasElement,
	isHTMLImageElement,
	isHTMLElement,
	isHTMLIFrameElement,
	isHTMLVideoElement,
	isSVGSVGElement,
} from './dom.js'
import { handleFormControl, isFormControlElement } from './forms.js'
import { createReplacedContentImage, getCanvasDataUrl, getVideoImage } from './replaced.js'
import { createRectangleMask, getBorderAndPaddingWidths, getCornerRadii, insetRectangle } from './shapes.js'
import { createBorders } from './borders.js'
import { createBackgrounds, createCssMask } from './backgrounds.js'
import { createBoxShadows } from './shadows.js'
import { createCssFilter } from './filters.js'
import { getListMarkerText } from './list.js'
import {
	createStackingLayers,
	establishesStackingContext,
	determineStackingLayer,
	StackingLayers,
	finishStackingLayers,
} from './stacking.js'
import { handleSvgNode } from './svg.js'
import { removeTransform } from './transform.js'
import { getRenderedChildNodes, getShadowRoot, TraversalContext, walkNode } from './traversal.js'
import { doRectanglesIntersect, getCanvasRectangle, isTaggedUnionMember } from './util.js'

export function handleElement(element: Element, context: Readonly<TraversalContext>): void {
	const cleanupFunctions: (() => void)[] = []

	try {
		const window = element.ownerDocument.defaultView
		if (!window) {
			throw new Error("Element's ownerDocument has no defaultView")
		}

		const styles = window.getComputedStyle(element)
		// Elements with `display: none` and their descendants are not rendered. Descendants can still have a
		// rendered style, e.g. inline SVG icons in hidden dialogs and error messages.
		if (styles.display === 'none') {
			return
		}
		const parentStyles = element.parentElement && window.getComputedStyle(element.parentElement)
		// Determine this before removing the transform, which establishes a stacking context
		const isStackingContext = establishesStackingContext(styles, parentStyles)

		// The intersection with the capture area is checked with the transformed bounds
		const rectanglesIntersect = doRectanglesIntersect(element.getBoundingClientRect(), context.options.captureArea)
		// Read the layout of the element and its descendants without the transform. It is applied to the SVG group.
		const transform = removeTransform(element, styles)
		if (transform) {
			cleanupFunctions.push(transform.restore)
		}
		const bounds = element.getBoundingClientRect() // Includes borders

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

		// Elements in the normal flow are appended to their parent, others to a layer of the closest stacking context.
		// List markers are only positioned because we replaced them with an element, so keep them in their list item.
		const isListMarker = isHTMLElement(element) && element.dataset.pseudoElement === '::marker'
		const stackingLayerName = isListMarker ? undefined : determineStackingLayer(styles, isStackingContext)
		const clips =
			styles.position === 'fixed' ? [] : styles.position === 'absolute' ? context.absoluteClips : context.flowClips
		if (stackingLayerName) {
			context.owner.setAttribute(
				'aria-owns',
				[context.owner.getAttribute('aria-owns'), svgContainer.id].filter(Boolean).join(' ')
			)
			const wrapper = wrapForStackingLayer(svgContainer, clips, context)
			wrapper.dataset.zIndex = styles.zIndex // Used for sorting
			context.stackingLayers[stackingLayerName].append(wrapper)
		} else {
			context.currentSvgParent.append(svgContainer)
		}

		// If the element establishes a stacking context, create subgroups for each stacking layer.
		let childContext: TraversalContext
		let backgroundContainer: SVGElement
		let ownStackingLayers: StackingLayers | undefined
		if (isStackingContext) {
			ownStackingLayers = createStackingLayers(svgContainer)
			backgroundContainer = ownStackingLayers.rootBackgroundAndBorders
			childContext = {
				...context,
				currentSvgParent: ownStackingLayers.inFlowNonPositionedDescendants,
				owner: svgContainer,
				stackingLayers: ownStackingLayers,
				flowClips: [],
				absoluteClips: [],
				link: undefined,
			}
		} else {
			backgroundContainer = svgContainer
			childContext = {
				...context,
				currentSvgParent: svgContainer,
				owner: svgContainer,
				flowClips: clips,
				absoluteClips: isPositioned(styles) ? clips : context.absoluteClips,
				link: svgContainer.tagName === 'a' ? (svgContainer as SVGAElement) : context.link,
			}
		}

		if (transform) {
			svgContainer.setAttribute('transform', transform.getSvgTransform(bounds))
		}

		// Opacity
		if (styles.opacity !== '1') {
			svgContainer.setAttribute('opacity', styles.opacity)
		}

		// CSS filter
		if (styles.filter && styles.filter !== 'none' && rectanglesIntersect) {
			// The filter region needs to include overflowing descendants
			let region = { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom }
			for (const descendant of element.querySelectorAll('*')) {
				const rectangle = descendant.getBoundingClientRect()
				if (rectangle.width > 0 && rectangle.height > 0) {
					region = {
						left: Math.min(region.left, rectangle.left),
						top: Math.min(region.top, rectangle.top),
						right: Math.max(region.right, rectangle.right),
						bottom: Math.max(region.bottom, rectangle.bottom),
					}
				}
			}
			const filter = createCssFilter(
				styles.filter,
				{ x: region.left, y: region.top, width: region.right - region.left, height: region.bottom - region.top },
				styles.color,
				context
			)
			if (filter) {
				svgContainer.append(filter)
				svgContainer.setAttribute('filter', `url(#${filter.id})`)
			}
		}

		// Accessibility
		for (const [name, value] of getAccessibilityAttributes(element, context)) {
			svgContainer.setAttribute(name, value)
		}

		// Handle ::before and ::after by creating temporary child elements in the DOM.
		// Avoid infinite loop, in case `element` already is already a synthetic element created by us for a pseudo element.
		if (isHTMLElement(element) && !element.dataset.pseudoElement) {
			// Only read styles here: inserting elements invalidates styles and layout, so only do it if needed.
			const before = createPseudoElementSpan(element, '::before')
			const after = createPseudoElementSpan(element, '::after')
			const marker = createListMarkerSpan(element, styles)
			if (before || after || marker) {
				// Read before hiding the marker, `list-style: none` resets the position
				const markerInside = styles.listStylePosition === 'inside'
				// The content of shadow hosts is rendered from the shadow root
				const container = getShadowRoot(element) ?? element
				preserveStyles(
					[element, ...container.children],
					() => {
						// Hide the *actual* pseudo elements temporarily while we have a real DOM equivalent in the DOM
						const hidden: HiddenPseudoElement[] = []
						if (before) {
							hidden.push('before')
						}
						if (after) {
							hidden.push('after')
						}
						// Markers outside of the content don't take space, the span is positioned next to them.
						if (marker && markerInside) {
							hidden.push('marker')
						}
						if (hidden.length > 0) {
							hidePseudoElements(element, hidden, context, cleanupFunctions)
						}
						if (before) {
							container.prepend(before)
							cleanupFunctions.push(() => before.remove())
						}
						if (after) {
							container.append(after)
							cleanupFunctions.push(() => after.remove())
						}
						if (marker) {
							insertListMarker(element, styles, marker, markerInside, cleanupFunctions)
						}
					},
					cleanupFunctions
				)
			}
		}

		if (rectanglesIntersect) {
			addBackgroundAndBorders(element, styles, bounds, backgroundContainer, window, context)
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
			if (isStackingContext) {
				childContext = {
					...childContext,
					ancestorMasks: [{ mask, forElement: element }, ...childContext.ancestorMasks],
				}
			} else {
				const flowClips = [...childContext.flowClips, mask]
				childContext = {
					...childContext,
					flowClips,
					absoluteClips: isPositioned(styles) ? flowClips : childContext.absoluteClips,
				}
			}
		}

		// CSS mask-image, e.g. for icons
		const cssMask = rectanglesIntersect && createCssMask(styles, bounds, window, context)
		if (cssMask) {
			const overflowMask = svgContainer.getAttribute('mask')
			if (overflowMask) {
				// Intersect with the overflow mask
				const group = context.svgDocument.createElementNS(svgNamespace, 'g')
				group.setAttribute('mask', overflowMask)
				group.append(...cssMask.childNodes)
				cssMask.append(group)
			}
			svgContainer.append(cssMask)
			svgContainer.setAttribute('mask', `url(#${cssMask.id})`)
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
		} else if (isHTMLCanvasElement(element) || isHTMLVideoElement(element)) {
			const content = isHTMLCanvasElement(element)
				? { href: getCanvasDataUrl(element), naturalWidth: element.width, naturalHeight: element.height }
				: getVideoImage(element)
			if (content?.href && isVisible(styles)) {
				const { image, mask } = createReplacedContentImage(
					content.href,
					content.naturalWidth,
					content.naturalHeight,
					styles,
					bounds,
					id,
					context
				)
				svgContainer.append(...(mask ? [mask] : []), image)
			}
		} else if (isHTMLIFrameElement(element)) {
			if (rectanglesIntersect && isVisible(styles)) {
				handleIFrame(element, styles, bounds, id, svgContainer, childContext)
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
			for (const child of getRenderedChildNodes(element)) {
				walkNode(child, childContext)
			}
		}
		if (ownStackingLayers) {
			finishStackingLayers(ownStackingLayers)
		}
	} finally {
		for (const cleanup of cleanupFunctions) {
			cleanup()
		}
	}
}

/**
 * Wraps an element that is painted in a stacking layer in groups that apply what it would inherit from the groups of its
 * ancestors: the masks of ancestors that clip it and the link it is in.
 */
function wrapForStackingLayer(
	svgContainer: SVGElement,
	clips: readonly SVGMaskElement[],
	context: Pick<TraversalContext, 'svgDocument' | 'link'>
): SVGElement {
	let wrapper = svgContainer
	if (context.link) {
		const link = context.svgDocument.createElementNS(svgNamespace, 'a')
		for (const name of ['href', 'rel', 'target', 'download']) {
			const value = context.link.getAttribute(name)
			if (value !== null) {
				link.setAttribute(name, value)
			}
		}
		link.append(wrapper)
		wrapper = link
	}
	for (const mask of clips) {
		const group = context.svgDocument.createElementNS(svgNamespace, 'g')
		group.setAttribute('mask', `url(#${mask.id})`)
		group.append(wrapper)
		wrapper = group
	}
	return wrapper
}

/** Whether the box of an element is visible without any content. */
const hasBoxDecoration = (styles: CSSStyleDeclaration): boolean =>
	!isTransparent(styles.backgroundColor) ||
	styles.backgroundImage !== 'none' ||
	(['top', 'right', 'bottom', 'left'] as const).some(
		side => parseFloat(styles.getPropertyValue(`border-${side}-width`)) > 0
	) ||
	styles.boxShadow !== 'none' ||
	(styles.outlineStyle !== 'none' && parseFloat(styles.outlineWidth) > 0)

/**
 * Creates a span with the content and styles of the `::before` or `::after` pseudo element of the given element, or
 * returns `undefined` if the pseudo element does not need to be rendered.
 */
function createPseudoElementSpan(
	element: HTMLElement,
	pseudoSelector: '::before' | '::after'
): HTMLSpanElement | undefined {
	const pseudoElementStyles = element.ownerDocument.defaultView!.getComputedStyle(element, pseudoSelector)
	const content = cssValueParser(pseudoElementStyles.content).nodes.find(isTaggedUnionMember('type', 'string' as const))
	if (!content) {
		return undefined
	}
	const text = unescapeStringValue(content.value)
	// Pseudo elements without text and box decorations (like clearfixes) don't need to be rendered.
	// Leave them in place, as they can affect the layout.
	if (!text && !hasBoxDecoration(pseudoElementStyles)) {
		return undefined
	}
	// Pseudo elements are inline by default (like a span)
	const span = element.ownerDocument.createElement('span')
	span.dataset.pseudoElement = pseudoSelector
	copyCssStyles(pseudoElementStyles, span.style)
	span.textContent = text
	return span
}

type HiddenPseudoElement = 'before' | 'after' | 'marker'

const HIDDEN_PSEUDO_ELEMENTS_ATTRIBUTE = 'data-hidden-pseudo-elements'

const HIDDEN_PSEUDO_ELEMENTS_CSS = `
[${HIDDEN_PSEUDO_ELEMENTS_ATTRIBUTE}~="before"]::before,
[${HIDDEN_PSEUDO_ELEMENTS_ATTRIBUTE}~="after"]::after {
	display: none !important;
}
[${HIDDEN_PSEUDO_ELEMENTS_ATTRIBUTE}~="marker"] {
	list-style: none !important;
}
`

/**
 * Hides the given pseudo elements of the element until cleanup.
 *
 * Adding and removing a stylesheet invalidates the styles of the whole document (or shadow tree), which is very slow
 * on pages with large stylesheets when done for each element. Instead, one stylesheet per document or shadow root is
 * added on first use (and removed after the traversal), and the pseudo elements are hidden with an attribute, which
 * only invalidates the styles of the element.
 *
 * The stylesheet is not inserted next to the element so that the siblings of the element (which could change their
 * styles through structural selectors) are not changed.
 */
function hidePseudoElements(
	element: HTMLElement,
	pseudoElements: HiddenPseudoElement[],
	context: Pick<TraversalContext, 'pseudoElementStyles'>,
	cleanupFunctions: (() => void)[]
): void {
	const root = element.getRootNode()
	if (!context.pseudoElementStyles.has(root)) {
		const style = element.ownerDocument.createElement('style')
		style.textContent = HIDDEN_PSEUDO_ELEMENTS_CSS
		if (isShadowRoot(root)) {
			// Rules only apply in their own shadow tree
			root.append(style)
		} else {
			;(element.ownerDocument.head ?? element.ownerDocument.documentElement).append(style)
		}
		context.pseudoElementStyles.set(root, style)
	}
	element.setAttribute(HIDDEN_PSEUDO_ELEMENTS_ATTRIBUTE, pseudoElements.join(' '))
	cleanupFunctions.push(() => element.removeAttribute(HIDDEN_PSEUDO_ELEMENTS_ATTRIBUTE))
}

/**
 * Inserting temporary elements (for pseudo elements) changes which elements match structural selectors like
 * `:first-child`, `:last-child`, `:nth-child()` or `:empty`. Keeps the computed styles of the given elements as they
 * were before the insertion (by overriding changed properties with inline styles) until cleanup.
 */
function preserveStyles(elements: Element[], insert: () => void, cleanupFunctions: (() => void)[]): void {
	const snapshots = elements.filter(hasStyle).map(element => {
		const styles = element.ownerDocument.defaultView!.getComputedStyle(element)
		const values = new Map<string, string>()
		for (const property of getStandardProperties(styles)) {
			// `list-style` is changed on purpose to hide list markers.
			if (!property.startsWith('list-style')) {
				values.set(property, styles.getPropertyValue(property))
			}
		}
		return { element, styles, values }
	})
	insert()
	for (const { element, styles, values } of snapshots) {
		const changed = [...values].filter(([property, value]) => styles.getPropertyValue(property) !== value)
		if (changed.length === 0) {
			continue
		}
		const previous = changed.map(
			([property]) =>
				[property, element.style.getPropertyValue(property), element.style.getPropertyPriority(property)] as const
		)
		for (const [property, value] of changed) {
			element.style.setProperty(property, value, 'important')
		}
		cleanupFunctions.push(() => {
			for (const [property, value, priority] of previous) {
				if (value) {
					element.style.setProperty(property, value, priority)
				} else {
					element.style.removeProperty(property)
				}
			}
		})
	}
}

/**
 * Creates a span with the text and styles of the `::marker` of list items (numbers, bullets), or returns `undefined`
 * if the element has no textual marker.
 */
function createListMarkerSpan(element: HTMLElement, styles: CSSStyleDeclaration): HTMLSpanElement | undefined {
	const markerText = getListMarkerText(element, styles)
	if (!markerText) {
		return undefined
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
	return span
}

/**
 * Renders the `::marker` of list items by temporarily inserting the span created by `createListMarkerSpan()`.
 * Markers inside the content must be hidden with `hidePseudoElements()`.
 */
function insertListMarker(
	element: HTMLElement,
	styles: CSSStyleDeclaration,
	span: HTMLSpanElement,
	inside: boolean,
	cleanupFunctions: (() => void)[]
): void {
	if (inside) {
		// The marker is an inline box at the start of the content. Replace it with the span (which takes the same space).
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

/**
 * Renders the document of a same-origin iframe (cross-origin iframes can't be accessed).
 */
function handleIFrame(
	iframe: HTMLIFrameElement,
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly,
	id: string,
	svgContainer: SVGElement,
	context: TraversalContext
): void {
	let iframeDocument: Document | null
	try {
		iframeDocument = iframe.contentDocument
	} catch {
		iframeDocument = null
	}
	if (!iframeDocument?.documentElement || !iframeDocument.defaultView) {
		return
	}
	// The iframe's viewport is its content box
	const viewport = insetRectangle(bounds, getBorderAndPaddingWidths(styles, bounds))
	const group = context.svgDocument.createElementNS(svgNamespace, 'g')
	group.dataset.iframeDocument = iframeDocument.location.href
	group.setAttribute('transform', `translate(${viewport.x} ${viewport.y})`)
	const mask = createRectangleMask(
		{ x: 0, y: 0, width: viewport.width, height: viewport.height },
		undefined,
		`mask-for-${id}-document`,
		context
	)
	group.append(mask)
	group.setAttribute('mask', `url(#${mask.id})`)
	svgContainer.append(group)
	// Only render what is visible in the capture area, in the coordinates of the iframe
	const captureArea = context.options.captureArea
	const stackingLayers = createStackingLayers(group)
	walkNode(iframeDocument.documentElement, {
		...context,
		currentSvgParent: stackingLayers.inFlowNonPositionedDescendants,
		owner: group,
		stackingLayers,
		flowClips: [],
		absoluteClips: [],
		link: undefined,
		ancestorMasks: [],
		options: {
			...context.options,
			captureArea: new DOMRectReadOnly(
				captureArea.x - viewport.x,
				captureArea.y - viewport.y,
				captureArea.width,
				captureArea.height
			),
		},
	})
	finishStackingLayers(stackingLayers)
}

function addBackgroundAndBorders(
	element: Element,
	styles: CSSStyleDeclaration,
	bounds: DOMRect,
	backgroundAndBordersContainer: SVGElement,
	window: Window,
	context: Pick<TraversalContext, 'getUniqueId' | 'svgDocument'>
): void {
	if (isVisible(styles)) {
		const shadows = createBoxShadows(styles, bounds, context)
		backgroundAndBordersContainer.append(
			...shadows.outer,
			...createElementBackgrounds(element, styles, bounds, window, context),
			...shadows.inner,
			...createBorders(styles, bounds, context)
		)
	}
}

/**
 * Creates the backgrounds of an element, considering that the background of the root element (or of the <body> if
 * the root element has none) is painted on the whole canvas.
 * @see https://drafts.csswg.org/css-backgrounds-3/#special-backgrounds
 */
function createElementBackgrounds(
	element: Element,
	styles: CSSStyleDeclaration,
	bounds: DOMRect,
	window: Window,
	context: Pick<TraversalContext, 'getUniqueId' | 'svgDocument'>
): SVGElement[] {
	const { documentElement, body } = element.ownerDocument
	if (element !== documentElement && element !== body) {
		return createBackgrounds(styles, bounds, window, context)
	}
	const rootStyles = element === documentElement ? styles : window.getComputedStyle(documentElement)
	const rootHasBackground = !isTransparent(rootStyles.backgroundColor) || rootStyles.backgroundImage !== 'none'
	if (element === body) {
		// The body's background is propagated to the canvas if the root element has none
		return rootHasBackground ? createBackgrounds(styles, bounds, window, context) : []
	}
	const backgroundStyles = rootHasBackground || !body ? styles : window.getComputedStyle(body)
	return createBackgrounds(backgroundStyles, getCanvasRectangle(element.ownerDocument), window, context)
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
