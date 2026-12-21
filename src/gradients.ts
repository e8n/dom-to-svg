import cssValueParser from 'postcss-value-parser'

import { svgNamespace } from './dom.js'
import type { Rectangle } from './shapes.js'
import type { TraversalContext } from './traversal.js'

type ValueNode = cssValueParser.Node

/** Splits the arguments of a CSS function at commas. */
function splitArguments(node: cssValueParser.FunctionNode): ValueNode[][] {
	const parts: ValueNode[][] = [[]]
	for (const child of node.nodes) {
		if (child.type === 'div' && child.value === ',') {
			parts.push([])
		} else if (child.type !== 'space' && child.type !== 'comment') {
			parts[parts.length - 1]!.push(child)
		}
	}
	return parts.filter(part => part.length > 0)
}

/** Stringifies nodes of one argument, separated by spaces (space nodes are removed by `splitArguments()`). */
const stringifyNodes = (nodes: ValueNode[]): string => nodes.map(node => cssValueParser.stringify(node)).join(' ')

const isLengthOrPercentage = (node: ValueNode): boolean =>
	(node.type === 'word' && /^-?[\d.]+(px|%)?$/.test(node.value)) || (node.type === 'function' && node.value === 'calc')

/**
 * Resolves a length or percentage (or a simple `calc()` of both) to pixels.
 */
export function resolveLength(node: ValueNode | string, percentageBase: number): number | undefined {
	const value = typeof node === 'string' ? node : cssValueParser.stringify(node)
	const calc = value.match(/^calc\((.*)\)$/)
	if (calc) {
		// calc(A% + Bpx), calc(A% - Bpx), calc(Bpx + A%) etc.
		let sum = 0
		for (const [, sign, term] of calc[1]!.matchAll(/([+-]?)\s*(-?[\d.]+(?:px|%))/g)) {
			const resolved = resolveLength(term!, percentageBase) ?? 0
			sum += sign === '-' ? -resolved : resolved
		}
		return sum
	}
	if (value.endsWith('%')) {
		return (parseFloat(value) / 100) * percentageBase
	}
	if (value.endsWith('px') || /^-?[\d.]+$/.test(value)) {
		return parseFloat(value)
	}
	return undefined
}

interface ColorStop {
	color: string
	/** Position along the gradient ray in pixels, if specified */
	position?: number
}

/**
 * Parses color stops and resolves missing positions.
 * @see https://drafts.csswg.org/css-images-3/#color-stop-fixup
 */
function parseColorStops(stopArguments: ValueNode[][], rayLength: number): Required<ColorStop>[] {
	const stops: ColorStop[] = []
	for (const nodes of stopArguments) {
		const colorNodes = nodes.filter(node => !isLengthOrPercentage(node))
		const positions = nodes.filter(isLengthOrPercentage).map(node => resolveLength(node, rayLength))
		if (colorNodes.length === 0) {
			// Color interpolation hint, not supported
			continue
		}
		const color = stringifyNodes(colorNodes)
		if (positions.length === 0) {
			stops.push({ color })
		}
		for (const position of positions) {
			stops.push({ color, position })
		}
	}
	if (stops.length === 0) {
		return []
	}
	stops[0]!.position ??= 0
	stops[stops.length - 1]!.position ??= rayLength
	// Positions can't decrease
	let max = -Infinity
	for (const stop of stops) {
		if (stop.position !== undefined) {
			stop.position = Math.max(stop.position, max)
			max = stop.position
		}
	}
	// Distribute stops without position evenly between their neighbors
	for (let index = 1; index < stops.length; index++) {
		if (stops[index]!.position === undefined) {
			const start = index - 1
			let end = index
			while (stops[end]!.position === undefined) {
				end++
			}
			const startPosition = stops[start]!.position!
			const step = (stops[end]!.position! - startPosition) / (end - start)
			for (let between = start + 1; between < end; between++) {
				stops[between]!.position = startPosition + step * (between - start)
			}
		}
	}
	return stops as Required<ColorStop>[]
}

function createStopElements(
	stops: Required<ColorStop>[],
	start: number,
	length: number,
	svgDocument: XMLDocument
): SVGStopElement[] {
	return stops.map(({ color, position }) => {
		const stop = svgDocument.createElementNS(svgNamespace, 'stop')
		const offset = length === 0 ? 0 : (position - start) / length
		stop.setAttribute('offset', Math.min(1, Math.max(0, offset)).toString())
		// Split alpha into stop-opacity for SVG viewers that don't support CSS Color 4 colors
		const rgba = color.match(/^rgba\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\s*\)$/)
		if (rgba) {
			stop.setAttribute('stop-color', `rgb(${rgba[1]}, ${rgba[2]}, ${rgba[3]})`)
			stop.setAttribute('stop-opacity', rgba[4]!)
		} else if (color === 'transparent') {
			stop.setAttribute('stop-color', 'rgb(0, 0, 0)')
			stop.setAttribute('stop-opacity', '0')
		} else {
			stop.setAttribute('stop-color', color)
		}
		return stop
	})
}

/**
 * Stop offsets in SVG are clamped to [0, 1], so stops outside of the gradient vector need to be handled by extending
 * the vector. Returns the range of the gradient ray that the SVG gradient vector needs to span.
 */
function getStopRange(stops: Required<ColorStop>[], length: number, repeating: boolean): [number, number] {
	const first = stops[0]!.position
	const last = stops[stops.length - 1]!.position
	if (repeating) {
		return [first, last]
	}
	return [Math.min(0, first), Math.max(length, last)]
}

function parseAngle(value: string): number | undefined {
	const match = value.match(/^(-?[\d.]+)(deg|rad|grad|turn)$/)
	if (!match) {
		return undefined
	}
	const number = parseFloat(match[1]!)
	switch (match[2]) {
		case 'rad':
			return (number * 180) / Math.PI
		case 'grad':
			return number * 0.9
		case 'turn':
			return number * 360
		default:
			return number
	}
}

/**
 * Returns the CSS gradient angle (clockwise from "to top") for the direction argument of a linear gradient.
 */
function getLinearGradientAngle(direction: string, { width, height }: Rectangle): number | undefined {
	const angle = parseAngle(direction)
	if (angle !== undefined) {
		return angle
	}
	const keywords = direction.match(/^to\s+(.+)$/)?.[1]?.split(/\s+/)
	if (!keywords) {
		return undefined
	}
	const vertical = keywords.find(keyword => keyword === 'top' || keyword === 'bottom')
	const horizontal = keywords.find(keyword => keyword === 'left' || keyword === 'right')
	if (!vertical) {
		return horizontal === 'left' ? 270 : 90
	}
	if (!horizontal) {
		return vertical === 'top' ? 0 : 180
	}
	// Corners: the gradient line is perpendicular to the diagonal that doesn't touch the corner
	const cornerAngle = (Math.atan2(height, width) * 180) / Math.PI
	if (vertical === 'top') {
		return horizontal === 'right' ? cornerAngle : 360 - cornerAngle
	}
	return horizontal === 'right' ? 180 - cornerAngle : 180 + cornerAngle
}

function createLinearGradient(
	node: cssValueParser.FunctionNode,
	area: Rectangle,
	svgDocument: XMLDocument
): SVGLinearGradientElement | undefined {
	const parts = splitArguments(node)
	let angle = 180
	const parsedAngle = getLinearGradientAngle(stringifyNodes(parts[0] ?? []), area)
	if (parsedAngle !== undefined) {
		angle = parsedAngle
		parts.shift()
	}
	const radians = (angle * Math.PI) / 180
	const directionX = Math.sin(radians)
	const directionY = -Math.cos(radians)
	// Length of the gradient line, so that the corners get the start and end colors
	const length = Math.abs(area.width * directionX) + Math.abs(area.height * directionY)
	const startX = area.x + area.width / 2 - (directionX * length) / 2
	const startY = area.y + area.height / 2 - (directionY * length) / 2

	const stops = parseColorStops(parts, length)
	if (stops.length === 0) {
		return undefined
	}
	const repeating = node.value.includes('repeating-')
	const [first, last] = getStopRange(stops, length, repeating)

	const gradient = svgDocument.createElementNS(svgNamespace, 'linearGradient')
	gradient.setAttribute('gradientUnits', 'userSpaceOnUse')
	gradient.setAttribute('x1', (startX + directionX * first).toString())
	gradient.setAttribute('y1', (startY + directionY * first).toString())
	gradient.setAttribute('x2', (startX + directionX * last).toString())
	gradient.setAttribute('y2', (startY + directionY * last).toString())
	if (repeating) {
		gradient.setAttribute('spreadMethod', 'repeat')
	}
	gradient.append(...createStopElements(stops, first, last - first, svgDocument))
	return gradient
}

const POSITION_KEYWORDS: Record<string, number> = { left: 0, top: 0, center: 50, right: 100, bottom: 100 }

/**
 * Parses a `<position>` like `center`, `left top`, `20% 30px` into coordinates.
 */
function parsePosition(nodes: ValueNode[], area: Rectangle): { x: number; y: number } {
	const values = nodes.map(node => cssValueParser.stringify(node))
	let x = area.width / 2
	let y = area.height / 2
	const resolve = (value: string, base: number): number =>
		value in POSITION_KEYWORDS ? (POSITION_KEYWORDS[value]! / 100) * base : (resolveLength(value, base) ?? base / 2)
	if (values.length === 1) {
		const value = values[0]!
		if (value === 'top' || value === 'bottom') {
			y = resolve(value, area.height)
		} else {
			x = resolve(value, area.width)
		}
	} else if (values.length >= 2) {
		let [first, second] = values as [string, string]
		// Keywords can be in either order, e.g. "top left"
		if (first === 'top' || first === 'bottom' || second === 'left' || second === 'right') {
			;[first, second] = [second, first]
		}
		x = resolve(first, area.width)
		y = resolve(second, area.height)
	}
	return { x: area.x + x, y: area.y + y }
}

function createRadialGradient(
	node: cssValueParser.FunctionNode,
	area: Rectangle,
	svgDocument: XMLDocument
): SVGRadialGradientElement | undefined {
	const parts = splitArguments(node)
	let shape = 'ellipse'
	let size = 'farthest-corner'
	const explicitSize: number[] = []
	let center = { x: area.x + area.width / 2, y: area.y + area.height / 2 }

	// The first argument is the shape/size/position unless it is a color stop
	const firstValues = (parts[0] ?? []).map(part => cssValueParser.stringify(part))
	const isShapeArgument = firstValues.some(
		value =>
			value === 'circle' || value === 'ellipse' || value === 'at' || /^(closest|farthest)-(side|corner)$/.test(value)
	)
	if (isShapeArgument) {
		const nodes = parts.shift()!
		const atIndex = nodes.findIndex(part => part.type === 'word' && part.value === 'at')
		const shapeNodes = atIndex === -1 ? nodes : nodes.slice(0, atIndex)
		if (atIndex !== -1) {
			center = parsePosition(nodes.slice(atIndex + 1), area)
		}
		for (const shapeNode of shapeNodes) {
			const value = cssValueParser.stringify(shapeNode)
			if (value === 'circle' || value === 'ellipse') {
				shape = value
			} else if (/^(closest|farthest)-(side|corner)$/.test(value)) {
				size = value
			} else if (isLengthOrPercentage(shapeNode)) {
				explicitSize.push(resolveLength(shapeNode, explicitSize.length === 0 ? area.width : area.height) ?? 0)
			}
		}
		if (
			explicitSize.length === 1 &&
			!shapeNodes.some(shapeNode => shapeNode.type === 'word' && shapeNode.value === 'ellipse')
		) {
			shape = 'circle'
		}
	}

	// Distances from the center to the sides
	const left = center.x - area.x
	const right = area.x + area.width - center.x
	const top = center.y - area.y
	const bottom = area.y + area.height - center.y
	const closestX = Math.min(Math.abs(left), Math.abs(right))
	const closestY = Math.min(Math.abs(top), Math.abs(bottom))
	const farthestX = Math.max(Math.abs(left), Math.abs(right))
	const farthestY = Math.max(Math.abs(top), Math.abs(bottom))

	let radiusX: number
	let radiusY: number
	if (explicitSize.length > 0) {
		radiusX = explicitSize[0]!
		radiusY = explicitSize[1] ?? radiusX
	} else if (shape === 'circle') {
		const radius = {
			'closest-side': Math.min(closestX, closestY),
			'farthest-side': Math.max(farthestX, farthestY),
			'closest-corner': Math.hypot(closestX, closestY),
			'farthest-corner': Math.hypot(farthestX, farthestY),
		}[size]!
		radiusX = radiusY = radius
	} else {
		const [sideX, sideY] = size.startsWith('closest') ? [closestX, closestY] : [farthestX, farthestY]
		if (size.endsWith('side')) {
			radiusX = sideX
			radiusY = sideY
		} else {
			// The ellipse through the corner with the same aspect ratio as the side ellipse
			radiusX = sideX * Math.SQRT2
			radiusY = sideY * Math.SQRT2
		}
	}

	if (radiusX <= 0 || radiusY <= 0) {
		return undefined
	}
	const stops = parseColorStops(parts, radiusX)
	if (stops.length === 0) {
		return undefined
	}
	const repeating = node.value.includes('repeating-')
	const [first, last] = getStopRange(stops, radiusX, repeating)
	// SVG gradients can't start at a radius > 0 except with fr, which is not widely supported, so start at 0.
	const start = repeating ? first : 0
	const end = Math.max(last, start + 1e-3)

	const gradient = svgDocument.createElementNS(svgNamespace, 'radialGradient')
	gradient.setAttribute('gradientUnits', 'userSpaceOnUse')
	gradient.setAttribute('cx', center.x.toString())
	gradient.setAttribute('cy', center.y.toString())
	gradient.setAttribute('r', end.toString())
	if (start > 0) {
		gradient.setAttribute('fr', start.toString())
	}
	if (radiusY !== radiusX) {
		// Scale the circle into an ellipse around the center
		const scaleY = radiusY / radiusX
		gradient.setAttribute('gradientTransform', `translate(0 ${center.y}) scale(1 ${scaleY}) translate(0 ${-center.y})`)
	}
	if (repeating) {
		gradient.setAttribute('spreadMethod', 'repeat')
	}
	gradient.append(...createStopElements(stops, start, end - start, svgDocument))
	return gradient
}

/**
 * Converts a CSS gradient function to an SVG gradient for the given area, in user space coordinates.
 * Returns `undefined` for unsupported gradients (e.g. conic-gradient()).
 */
export function convertGradient(
	node: cssValueParser.FunctionNode,
	area: Rectangle,
	{ svgDocument }: Pick<TraversalContext, 'svgDocument'>
): SVGLinearGradientElement | SVGRadialGradientElement | undefined {
	if (/^(-webkit-)?(repeating-)?linear-gradient$/.test(node.value)) {
		return createLinearGradient(node, area, svgDocument)
	}
	if (/^(-webkit-)?(repeating-)?radial-gradient$/.test(node.value)) {
		return createRadialGradient(node, area, svgDocument)
	}
	return undefined
}
