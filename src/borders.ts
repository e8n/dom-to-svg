import { isTransparent, type Side } from './css.js'
import { svgNamespace } from './dom.js'
import {
	type CornerRadii,
	getBorderWidths,
	getCornerRadii,
	hasRadius,
	insetRadii,
	insetRectangle,
	type Rectangle,
	roundedRectanglePath,
} from './shapes.js'
import type { TraversalContext } from './traversal.js'

interface BorderSide {
	side: Side
	width: number
	style: string
	color: string
}

const SIDES: Side[] = ['top', 'right', 'bottom', 'left']

const isDashed = (style: string): boolean => style === 'dashed' || style === 'dotted'

function getBorderSides(styles: CSSStyleDeclaration): BorderSide[] {
	return SIDES.map(side => ({
		side,
		width: parseFloat(styles.getPropertyValue(`border-${side}-width`)) || 0,
		style: styles.getPropertyValue(`border-${side}-style`),
		color: styles.getPropertyValue(`border-${side}-color`),
	})).filter(
		({ width, style, color }) => width > 0 && style !== 'none' && style !== 'hidden' && !!color && !isTransparent(color)
	)
}

/**
 * Returns the color a side is painted with, considering the 3D border styles.
 */
function getSideColor({ side, style, color }: BorderSide): string {
	const isTopLeft = side === 'top' || side === 'left'
	const darken =
		(style === 'inset' && isTopLeft) ||
		(style === 'outset' && !isTopLeft) ||
		(style === 'groove' && isTopLeft) ||
		(style === 'ridge' && !isTopLeft)
	if (!darken) {
		return color
	}
	const match = color.match(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/)
	if (!match) {
		return color
	}
	// Low-light border
	// https://stackoverflow.com/questions/4147940/how-do-browsers-determine-which-exact-colors-to-use-for-border-inset-or-outset
	const components = match.slice(1, 4).map(value => Math.round(parseInt(value, 10) * (2 / 3)))
	if (match[4]) {
		components.push(parseFloat(match[4]))
	}
	return `rgba(${components.join(', ')})`
}

/**
 * Creates the SVG elements for the borders of an element. Borders are drawn inside of the border box like in CSS.
 */
export function createBorders(
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly,
	context: Pick<TraversalContext, 'svgDocument' | 'getUniqueId'>
): SVGElement[] {
	const sides = getBorderSides(styles)
	if (sides.length === 0) {
		return []
	}
	const widths = getBorderWidths(styles)
	const outerRadii = getCornerRadii(styles, bounds)
	const innerRectangle = insetRectangle(bounds, widths)
	const innerRadii = insetRadii(outerRadii, widths)
	const ringPath = `${roundedRectanglePath(bounds, outerRadii)} ${roundedRectanglePath(innerRectangle, innerRadii)}`

	const elements: SVGElement[] = []
	const solidSides = sides.filter(side => !isDashed(side.style))
	const dashedSides = sides.filter(side => isDashed(side.style))

	if (solidSides.length > 0) {
		const colors = new Set(solidSides.map(getSideColor))
		if (colors.size === 1 && dashedSides.length === 0) {
			// One color: fill the area between the outer and inner edge
			const ring = context.svgDocument.createElementNS(svgNamespace, 'path')
			ring.setAttribute('d', ringPath)
			ring.setAttribute('fill-rule', 'evenodd')
			ring.setAttribute('fill', [...colors][0]!)
			ring.dataset.border = 'all'
			elements.push(ring)
		} else {
			// Each side is a trapezoid from the outer to the inner edge (the corners are mitered like in CSS).
			const group = context.svgDocument.createElementNS(svgNamespace, 'g')
			for (const side of solidSides) {
				const trapezoid = context.svgDocument.createElementNS(svgNamespace, 'polygon')
				trapezoid.setAttribute('points', getTrapezoidPoints(side.side, bounds, widths, outerRadii))
				trapezoid.setAttribute('fill', getSideColor(side))
				trapezoid.dataset.border = side.side
				group.append(trapezoid)
			}
			if (hasRadius(outerRadii)) {
				const mask = context.svgDocument.createElementNS(svgNamespace, 'mask')
				mask.id = context.getUniqueId('border-mask')
				const ring = context.svgDocument.createElementNS(svgNamespace, 'path')
				ring.setAttribute('d', ringPath)
				ring.setAttribute('fill-rule', 'evenodd')
				ring.setAttribute('fill', '#ffffff')
				mask.append(ring)
				elements.push(mask)
				group.setAttribute('mask', `url(#${mask.id})`)
			}
			elements.push(group)
		}
	}

	if (dashedSides.length > 0) {
		elements.push(...createDashedBorders(dashedSides, bounds, outerRadii, sides.length, context))
	}
	return elements
}

/**
 * Returns the polygon of one side of the border: from the outer edge along the miter lines through the corners of the
 * inner edge. With rounded corners, the miter lines are extended further inwards so the polygons also cover the
 * rounded inner corners (they get clipped to the rounded border shape).
 */
function getTrapezoidPoints(
	side: Side,
	outer: Rectangle,
	widths: { top: number; right: number; bottom: number; left: number },
	radii: CornerRadii
): string {
	const right = outer.x + outer.width
	const bottom = outer.y + outer.height
	// Point on the miter line of a corner, extended by the corner radius
	const miter = (
		x: number,
		y: number,
		directionX: number,
		directionY: number,
		horizontalWidth: number,
		verticalWidth: number,
		[radiusX, radiusY]: [number, number]
	): [number, number] => {
		const width = Math.min(horizontalWidth || Infinity, verticalWidth || Infinity)
		const factor = width === Infinity ? 1 : 1 + Math.max(radiusX, radiusY) / width
		return [x + directionX * horizontalWidth * factor, y + directionY * verticalWidth * factor]
	}
	const topLeft = miter(outer.x, outer.y, 1, 1, widths.left, widths.top, radii.topLeft)
	const topRight = miter(right, outer.y, -1, 1, widths.right, widths.top, radii.topRight)
	const bottomRight = miter(right, bottom, -1, -1, widths.right, widths.bottom, radii.bottomRight)
	const bottomLeft = miter(outer.x, bottom, 1, -1, widths.left, widths.bottom, radii.bottomLeft)
	type Point = [number, number]
	const points = (
		{
			top: [[outer.x, outer.y], [right, outer.y], topRight, topLeft],
			right: [[right, outer.y], [right, bottom], bottomRight, topRight],
			bottom: [[right, bottom], [outer.x, bottom], bottomLeft, bottomRight],
			left: [[outer.x, bottom], [outer.x, outer.y], topLeft, bottomLeft],
		} satisfies Record<Side, Point[]>
	)[side]
	return points.map(([x, y]) => `${x},${y}`).join(' ')
}

function setDashAttributes(element: SVGElement, { style, width, color }: BorderSide): void {
	element.setAttribute('fill', 'none')
	element.setAttribute('stroke', color)
	element.setAttribute('stroke-width', width.toString())
	if (style === 'dotted') {
		// Round dots with a gap of one dot
		element.setAttribute('stroke-linecap', 'round')
		element.setAttribute('stroke-dasharray', `0 ${width * 2}`)
	} else {
		element.setAttribute('stroke-dasharray', `${width * 3} ${width * 3}`)
	}
}

function createDashedBorders(
	sides: BorderSide[],
	bounds: DOMRectReadOnly,
	outerRadii: CornerRadii,
	visibleSideCount: number,
	context: Pick<TraversalContext, 'svgDocument'>
): SVGElement[] {
	const [first] = sides
	const uniform =
		sides.length === 4 &&
		visibleSideCount === 4 &&
		sides.every(side => side.style === first!.style && side.width === first!.width && side.color === first!.color)
	if (uniform && hasRadius(outerRadii)) {
		// Stroke along the center line of the border
		const half = first!.width / 2
		const center = insetRectangle(bounds, { top: half, right: half, bottom: half, left: half })
		const path = context.svgDocument.createElementNS(svgNamespace, 'path')
		path.setAttribute(
			'd',
			roundedRectanglePath(center, insetRadii(outerRadii, { top: half, right: half, bottom: half, left: half }))
		)
		setDashAttributes(path, first!)
		path.dataset.border = 'all'
		return [path]
	}
	return sides.map(side => {
		const half = side.width / 2
		const line = context.svgDocument.createElementNS(svgNamespace, 'line')
		const right = bounds.x + bounds.width
		const bottom = bounds.y + bounds.height
		const [x1, y1, x2, y2] = {
			top: [bounds.x, bounds.y + half, right, bounds.y + half],
			bottom: [bounds.x, bottom - half, right, bottom - half],
			left: [bounds.x + half, bounds.y, bounds.x + half, bottom],
			right: [right - half, bounds.y, right - half, bottom],
		}[side.side]
		line.setAttribute('x1', x1!.toString())
		line.setAttribute('y1', y1!.toString())
		line.setAttribute('x2', x2!.toString())
		line.setAttribute('y2', y2!.toString())
		setDashAttributes(line, side)
		line.dataset.border = side.side
		return line
	})
}
