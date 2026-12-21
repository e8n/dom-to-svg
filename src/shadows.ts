import { isTransparent } from './css.js'
import { svgNamespace } from './dom.js'
import {
	type CornerRadii,
	createRectangleMask,
	createRectangleShape,
	getBorderWidths,
	getCornerRadii,
	insetRadii,
	insetRectangle,
	type Rectangle,
	roundedRectanglePath,
} from './shapes.js'
import type { TraversalContext } from './traversal.js'

const NO_RADII: CornerRadii = { topLeft: [0, 0], topRight: [0, 0], bottomRight: [0, 0], bottomLeft: [0, 0] }

export interface Shadow {
	color: string
	offsetX: number
	offsetY: number
	blur: number
	spread: number
	inset: boolean
}

/**
 * Parses a computed `box-shadow` or `text-shadow` value, e.g. `rgba(0, 0, 0, 0.2) 0px 4px 8px 0px inset`.
 */
export function parseShadows(value: string): Shadow[] {
	if (!value || value === 'none') {
		return []
	}
	const shadows: Shadow[] = []
	// Split at commas that are not inside of color functions
	for (const shadow of value.split(/,(?![^(]*\))/)) {
		const color = shadow.match(/(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)|#[\da-f]+|\b[a-z]+\b(?<!inset)/i)
		const lengths = shadow
			.replace(color?.[0] ?? '', '')
			.match(/-?[\d.]+(?:px)?(?=\s|$)/g)
			?.map(parseFloat)
		if (!lengths || lengths.length < 2) {
			continue
		}
		const [offsetX = 0, offsetY = 0, blur = 0, spread = 0] = lengths
		shadows.push({
			color: color?.[0] ?? 'currentcolor',
			offsetX,
			offsetY,
			blur,
			spread,
			inset: /\binset\b/.test(shadow),
		})
	}
	return shadows.filter(shadow => !isTransparent(shadow.color))
}

/**
 * Creates a filter that blurs like CSS shadows with the given blur radius.
 * The filter region is in user space so that it is large enough for the blur.
 */
function createBlurFilter(
	blur: number,
	region: Rectangle,
	context: Pick<TraversalContext, 'svgDocument' | 'getUniqueId'>
): SVGFilterElement {
	const filter = context.svgDocument.createElementNS(svgNamespace, 'filter')
	filter.id = context.getUniqueId('shadow-blur')
	filter.setAttribute('filterUnits', 'userSpaceOnUse')
	filter.setAttribute('x', (region.x - blur * 2).toString())
	filter.setAttribute('y', (region.y - blur * 2).toString())
	filter.setAttribute('width', (region.width + blur * 4).toString())
	filter.setAttribute('height', (region.height + blur * 4).toString())
	const gaussianBlur = context.svgDocument.createElementNS(svgNamespace, 'feGaussianBlur')
	// The CSS blur radius is twice the standard deviation
	gaussianBlur.setAttribute('stdDeviation', (blur / 2).toString())
	filter.append(gaussianBlur)
	return filter
}

/** Grows (or with negative values, shrinks) rounded corners by the spread distance */
function spreadRadii(radii: CornerRadii, spread: number): CornerRadii {
	if (spread < 0) {
		return insetRadii(radii, { top: -spread, right: -spread, bottom: -spread, left: -spread })
	}
	// https://drafts.csswg.org/css-backgrounds-3/#shadow-shape
	const grow = (radius: number): number =>
		radius === 0 ? 0 : radius >= spread ? radius + spread : radius + spread * (1 + (radius / spread - 1) ** 3)
	const corner = ([x, y]: [number, number]): [number, number] => [grow(x), grow(y)]
	return {
		topLeft: corner(radii.topLeft),
		topRight: corner(radii.topRight),
		bottomRight: corner(radii.bottomRight),
		bottomLeft: corner(radii.bottomLeft),
	}
}

/**
 * Creates the SVG elements for the `box-shadow` of an element.
 * Outer shadows are painted below the background, inner (inset) shadows above the background.
 */
export function createBoxShadows(
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly,
	context: Pick<TraversalContext, 'svgDocument' | 'getUniqueId'>
): { outer: SVGElement[]; inner: SVGElement[] } {
	const shadows = parseShadows(styles.boxShadow)
	const outer: SVGElement[] = []
	const inner: SVGElement[] = []
	if (shadows.length === 0 || bounds.width <= 0 || bounds.height <= 0) {
		return { outer, inner }
	}
	const radii = getCornerRadii(styles, bounds)
	// The first shadow is the top-most
	for (const shadow of [...shadows].reverse()) {
		const color = shadow.color === 'currentcolor' ? styles.color : shadow.color
		if (!shadow.inset) {
			const shadowRectangle = insetRectangle(
				{ x: bounds.x + shadow.offsetX, y: bounds.y + shadow.offsetY, width: bounds.width, height: bounds.height },
				{ top: -shadow.spread, right: -shadow.spread, bottom: -shadow.spread, left: -shadow.spread }
			)
			const shape = createRectangleShape(shadowRectangle, spreadRadii(radii, shadow.spread), context)
			shape.setAttribute('fill', color)
			shape.dataset.shadow = 'outer'
			if (shadow.blur > 0) {
				const filter = createBlurFilter(shadow.blur, shadowRectangle, context)
				shape.setAttribute('filter', `url(#${filter.id})`)
				outer.push(filter)
			}
			// Outer shadows are only painted outside of the border box
			const extent = Math.abs(shadow.offsetX) + Math.abs(shadow.offsetY) + shadow.spread + shadow.blur * 2 + 1
			const mask = context.svgDocument.createElementNS(svgNamespace, 'mask')
			mask.id = context.getUniqueId('shadow-mask')
			const maskRegion = insetRectangle(bounds, { top: -extent, right: -extent, bottom: -extent, left: -extent })
			mask.setAttribute('maskUnits', 'userSpaceOnUse')
			mask.setAttribute('x', maskRegion.x.toString())
			mask.setAttribute('y', maskRegion.y.toString())
			mask.setAttribute('width', maskRegion.width.toString())
			mask.setAttribute('height', maskRegion.height.toString())
			const visible = context.svgDocument.createElementNS(svgNamespace, 'path')
			visible.setAttribute('d', `${roundedRectanglePath(maskRegion, NO_RADII)} ${roundedRectanglePath(bounds, radii)}`)
			visible.setAttribute('fill-rule', 'evenodd')
			visible.setAttribute('fill', '#ffffff')
			mask.append(visible)
			const group = context.svgDocument.createElementNS(svgNamespace, 'g')
			group.setAttribute('mask', `url(#${mask.id})`)
			group.append(shape)
			outer.push(mask, group)
		} else {
			// Inset shadows are painted inside of the padding box, outside of the padding box shrunk by the spread
			const borders = getBorderWidths(styles)
			const paddingBox = insetRectangle(bounds, borders)
			const paddingRadii = insetRadii(radii, borders)
			const hole = insetRectangle(
				{ ...paddingBox, x: paddingBox.x + shadow.offsetX, y: paddingBox.y + shadow.offsetY },
				{ top: shadow.spread, right: shadow.spread, bottom: shadow.spread, left: shadow.spread }
			)
			const extent = Math.abs(shadow.offsetX) + Math.abs(shadow.offsetY) + Math.abs(shadow.spread) + shadow.blur * 2 + 1
			const outside = insetRectangle(paddingBox, { top: -extent, right: -extent, bottom: -extent, left: -extent })
			const ring = context.svgDocument.createElementNS(svgNamespace, 'path')
			ring.setAttribute(
				'd',
				`${roundedRectanglePath(outside, NO_RADII)} ${roundedRectanglePath(hole, spreadRadii(paddingRadii, -shadow.spread))}`
			)
			ring.setAttribute('fill-rule', 'evenodd')
			ring.setAttribute('fill', color)
			ring.dataset.shadow = 'inset'
			if (shadow.blur > 0) {
				const filter = createBlurFilter(shadow.blur, outside, context)
				ring.setAttribute('filter', `url(#${filter.id})`)
				inner.push(filter)
			}
			const mask = createRectangleMask(paddingBox, paddingRadii, 'inset-shadow-mask', context)
			const group = context.svgDocument.createElementNS(svgNamespace, 'g')
			group.setAttribute('mask', `url(#${mask.id})`)
			group.append(ring)
			inner.push(mask, group)
		}
	}
	return { outer, inner }
}

/**
 * Creates a filter for the `text-shadow` of text, or returns `undefined` if the text has no shadow.
 */
export function createTextShadowFilter(
	styles: CSSStyleDeclaration,
	context: Pick<TraversalContext, 'svgDocument' | 'getUniqueId'>
): SVGFilterElement | undefined {
	const shadows = parseShadows(styles.textShadow)
	if (shadows.length === 0) {
		return undefined
	}
	const filter = context.svgDocument.createElementNS(svgNamespace, 'filter')
	filter.id = context.getUniqueId('text-shadow')
	// Generous filter region relative to the text bounding box
	filter.setAttribute('x', '-50%')
	filter.setAttribute('y', '-50%')
	filter.setAttribute('width', '200%')
	filter.setAttribute('height', '200%')
	const merge = context.svgDocument.createElementNS(svgNamespace, 'feMerge')
	// The first shadow is the top-most
	for (const [index, shadow] of [...shadows].reverse().entries()) {
		const result = `shadow${index}`
		const blur = context.svgDocument.createElementNS(svgNamespace, 'feGaussianBlur')
		blur.setAttribute('in', 'SourceAlpha')
		blur.setAttribute('stdDeviation', (shadow.blur / 2).toString())
		const offset = context.svgDocument.createElementNS(svgNamespace, 'feOffset')
		offset.setAttribute('dx', shadow.offsetX.toString())
		offset.setAttribute('dy', shadow.offsetY.toString())
		const flood = context.svgDocument.createElementNS(svgNamespace, 'feFlood')
		flood.setAttribute('flood-color', shadow.color === 'currentcolor' ? styles.color : shadow.color)
		const composite = context.svgDocument.createElementNS(svgNamespace, 'feComposite')
		composite.setAttribute('in2', `${result}-offset`)
		composite.setAttribute('operator', 'in')
		composite.setAttribute('result', result)
		offset.setAttribute('result', `${result}-offset`)
		filter.append(blur, offset, flood, composite)
		const mergeNode = context.svgDocument.createElementNS(svgNamespace, 'feMergeNode')
		mergeNode.setAttribute('in', result)
		merge.append(mergeNode)
	}
	const source = context.svgDocument.createElementNS(svgNamespace, 'feMergeNode')
	source.setAttribute('in', 'SourceGraphic')
	merge.append(source)
	filter.append(merge)
	return filter
}
