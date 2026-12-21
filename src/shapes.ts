import { calculateOverlappingCurvesFactor, parseCSSLength } from './css.js'
import { svgNamespace } from './dom.js'
import type { TraversalContext } from './traversal.js'

/** Horizontal and vertical radius of a corner */
export type CornerRadius = [x: number, y: number]

export interface CornerRadii {
	topLeft: CornerRadius
	topRight: CornerRadius
	bottomRight: CornerRadius
	bottomLeft: CornerRadius
}

export interface Rectangle {
	x: number
	y: number
	width: number
	height: number
}

const CORNER_PROPERTIES = {
	topLeft: 'border-top-left-radius',
	topRight: 'border-top-right-radius',
	bottomRight: 'border-bottom-right-radius',
	bottomLeft: 'border-bottom-left-radius',
} as const

/**
 * Returns the (elliptic) radii of all four corners of the border box, scaled down if they overlap.
 */
export function getCornerRadii(styles: CSSStyleDeclaration, bounds: DOMRectReadOnly): CornerRadii {
	const factor = calculateOverlappingCurvesFactor(styles, bounds)
	const radius = (property: string): CornerRadius => {
		const [horizontal = '0px', vertical = horizontal] = styles.getPropertyValue(property).split(' ')
		return [
			(parseCSSLength(horizontal, bounds.width) ?? 0) * factor,
			(parseCSSLength(vertical, bounds.height) ?? 0) * factor,
		]
	}
	return {
		topLeft: radius(CORNER_PROPERTIES.topLeft),
		topRight: radius(CORNER_PROPERTIES.topRight),
		bottomRight: radius(CORNER_PROPERTIES.bottomRight),
		bottomLeft: radius(CORNER_PROPERTIES.bottomLeft),
	}
}

export const hasRadius = (radii: CornerRadii): boolean => Object.values(radii).some(([x, y]) => x > 0 && y > 0)

/**
 * Returns the radii of a box inset into the given box by the given amounts (e.g. the padding box from the border box).
 * @see https://drafts.csswg.org/css-backgrounds-3/#corner-shaping
 */
export function insetRadii(
	radii: CornerRadii,
	{ top, right, bottom, left }: { top: number; right: number; bottom: number; left: number }
): CornerRadii {
	const shrink = ([x, y]: CornerRadius, horizontal: number, vertical: number): CornerRadius => [
		Math.max(0, x - horizontal),
		Math.max(0, y - vertical),
	]
	return {
		topLeft: shrink(radii.topLeft, left, top),
		topRight: shrink(radii.topRight, right, top),
		bottomRight: shrink(radii.bottomRight, right, bottom),
		bottomLeft: shrink(radii.bottomLeft, left, bottom),
	}
}

/** Returns the widths of the border on each side. */
export const getBorderWidths = (
	styles: CSSStyleDeclaration
): { top: number; right: number; bottom: number; left: number } => ({
	top: parseFloat(styles.borderTopWidth) || 0,
	right: parseFloat(styles.borderRightWidth) || 0,
	bottom: parseFloat(styles.borderBottomWidth) || 0,
	left: parseFloat(styles.borderLeftWidth) || 0,
})

/** Returns the widths of border plus padding on each side. */
export function getBorderAndPaddingWidths(
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly
): { top: number; right: number; bottom: number; left: number } {
	const borders = getBorderWidths(styles)
	return {
		top: borders.top + (parseCSSLength(styles.paddingTop, bounds.width) ?? 0),
		right: borders.right + (parseCSSLength(styles.paddingRight, bounds.width) ?? 0),
		bottom: borders.bottom + (parseCSSLength(styles.paddingBottom, bounds.width) ?? 0),
		left: borders.left + (parseCSSLength(styles.paddingLeft, bounds.width) ?? 0),
	}
}

export const insetRectangle = (
	rectangle: Rectangle,
	{ top, right, bottom, left }: { top: number; right: number; bottom: number; left: number }
): Rectangle => ({
	x: rectangle.x + left,
	y: rectangle.y + top,
	width: Math.max(0, rectangle.width - left - right),
	height: Math.max(0, rectangle.height - top - bottom),
})

/**
 * Returns the path data for a rectangle with the given (elliptic) corner radii.
 */
export function roundedRectanglePath({ x, y, width, height }: Rectangle, radii: CornerRadii): string {
	const { topLeft, topRight, bottomRight, bottomLeft } = radii
	return [
		`M ${x + topLeft[0]} ${y}`,
		`H ${x + width - topRight[0]}`,
		`A ${topRight[0]} ${topRight[1]} 0 0 1 ${x + width} ${y + topRight[1]}`,
		`V ${y + height - bottomRight[1]}`,
		`A ${bottomRight[0]} ${bottomRight[1]} 0 0 1 ${x + width - bottomRight[0]} ${y + height}`,
		`H ${x + bottomLeft[0]}`,
		`A ${bottomLeft[0]} ${bottomLeft[1]} 0 0 1 ${x} ${y + height - bottomLeft[1]}`,
		`V ${y + topLeft[1]}`,
		`A ${topLeft[0]} ${topLeft[1]} 0 0 1 ${x + topLeft[0]} ${y}`,
		'Z',
	].join(' ')
}

/**
 * Creates a shape for the given rectangle, as a <rect> if possible or as a <path> if it has rounded corners.
 */
export function createRectangleShape(
	rectangle: Rectangle,
	radii: CornerRadii | undefined,
	context: Pick<TraversalContext, 'svgDocument'>
): SVGRectElement | SVGPathElement {
	if (radii && hasRadius(radii)) {
		const path = context.svgDocument.createElementNS(svgNamespace, 'path')
		path.setAttribute('d', roundedRectanglePath(rectangle, radii))
		return path
	}
	const rect = context.svgDocument.createElementNS(svgNamespace, 'rect')
	rect.setAttribute('x', rectangle.x.toString())
	rect.setAttribute('y', rectangle.y.toString())
	rect.setAttribute('width', rectangle.width.toString())
	rect.setAttribute('height', rectangle.height.toString())
	return rect
}

/**
 * Creates a <mask> that shows only the given (rounded) rectangle.
 * <mask> is used instead of <clipPath> because Figma supports <mask>, but not <clipPath>.
 */
export function createRectangleMask(
	rectangle: Rectangle,
	radii: CornerRadii | undefined,
	idPrefix: string,
	context: Pick<TraversalContext, 'svgDocument' | 'getUniqueId'>
): SVGMaskElement {
	const mask = context.svgDocument.createElementNS(svgNamespace, 'mask')
	mask.id = context.getUniqueId(idPrefix)
	const shape = createRectangleShape(rectangle, radii, context)
	shape.setAttribute('fill', '#ffffff')
	mask.append(shape)
	return mask
}
