import cssValueParser from 'postcss-value-parser'

import { svgNamespace } from './dom.js'
import { parseShadows } from './shadows.js'
import type { Rectangle } from './shapes.js'
import type { TraversalContext } from './traversal.js'

const parseAmount = (value: string | undefined, fallback: number): number => {
	if (!value) {
		return fallback
	}
	return value.endsWith('%') ? parseFloat(value) / 100 : parseFloat(value)
}

const parseAngle = (value: string | undefined): number => {
	if (!value) {
		return 0
	}
	const number = parseFloat(value)
	if (value.endsWith('rad')) {
		return (number * 180) / Math.PI
	}
	if (value.endsWith('turn')) {
		return number * 360
	}
	if (value.endsWith('grad')) {
		return number * 0.9
	}
	return number
}

/**
 * Converts a computed CSS `filter` value (e.g. `blur(2px) grayscale(1)`) to an SVG filter.
 * Returns `undefined` if the value contains no supported filter functions (e.g. `url()` references).
 *
 * @param region The area the filter output can cover, in user space.
 */
export function createCssFilter(
	value: string,
	region: Rectangle,
	color: string,
	context: Pick<TraversalContext, 'svgDocument' | 'getUniqueId'>
): SVGFilterElement | undefined {
	if (!value || value === 'none') {
		return undefined
	}
	const { svgDocument } = context
	const filter = svgDocument.createElementNS(svgNamespace, 'filter')
	filter.id = context.getUniqueId('filter')
	// CSS filters operate in the sRGB color space
	filter.setAttribute('color-interpolation-filters', 'sRGB')

	let input = 'SourceGraphic'
	let margin = 0
	let index = 0
	const add = <K extends keyof SVGElementTagNameMap>(
		tagName: K,
		attributes: Record<string, string | number>
	): SVGElementTagNameMap[K] => {
		const primitive = svgDocument.createElementNS(svgNamespace, tagName)
		for (const [name, attributeValue] of Object.entries(attributes)) {
			primitive.setAttribute(name, attributeValue.toString())
		}
		filter.append(primitive)
		return primitive
	}
	/** Adds a primitive that takes the output of the previous filter function as input */
	const chain = <K extends keyof SVGElementTagNameMap>(
		tagName: K,
		attributes: Record<string, string | number>
	): SVGElementTagNameMap[K] => {
		const result = `filter-result-${index++}`
		const primitive = add(tagName, { in: input, result, ...attributes })
		input = result
		return primitive
	}
	const componentTransfer = (functions: Record<string, string | number>): void => {
		const transfer = chain('feComponentTransfer', {})
		for (const channel of ['R', 'G', 'B'] as const) {
			const transferFunction = svgDocument.createElementNS(svgNamespace, `feFunc${channel}`)
			for (const [name, attributeValue] of Object.entries(functions)) {
				transferFunction.setAttribute(name, attributeValue.toString())
			}
			transfer.append(transferFunction)
		}
	}

	for (const node of cssValueParser(value).nodes) {
		if (node.type !== 'function') {
			continue
		}
		const argument = node.nodes.find(child => child.type === 'word')?.value
		switch (node.value) {
			case 'blur': {
				const radius = parseFloat(argument ?? '0') || 0
				chain('feGaussianBlur', { stdDeviation: radius })
				margin += radius * 3
				break
			}
			case 'brightness': {
				componentTransfer({ type: 'linear', slope: parseAmount(argument, 1) })
				break
			}
			case 'contrast': {
				const amount = parseAmount(argument, 1)
				componentTransfer({ type: 'linear', slope: amount, intercept: -(0.5 * amount) + 0.5 })
				break
			}
			case 'grayscale': {
				chain('feColorMatrix', { type: 'saturate', values: 1 - Math.min(1, parseAmount(argument, 1)) })
				break
			}
			case 'saturate': {
				chain('feColorMatrix', { type: 'saturate', values: parseAmount(argument, 1) })
				break
			}
			case 'hue-rotate': {
				chain('feColorMatrix', { type: 'hueRotate', values: parseAngle(argument) })
				break
			}
			case 'invert': {
				const amount = Math.min(1, parseAmount(argument, 1))
				componentTransfer({ type: 'table', tableValues: `${amount} ${1 - amount}` })
				break
			}
			case 'opacity': {
				const amount = Math.min(1, parseAmount(argument, 1))
				const transfer = chain('feComponentTransfer', {})
				const alpha = svgDocument.createElementNS(svgNamespace, 'feFuncA')
				alpha.setAttribute('type', 'table')
				alpha.setAttribute('tableValues', `0 ${amount}`)
				transfer.append(alpha)
				break
			}
			case 'sepia': {
				const amount = Math.min(1, parseAmount(argument, 1))
				// https://drafts.fxtf.org/filter-effects/#sepiaEquivalent
				const matrix = [
					[0.393 + 0.607 * (1 - amount), 0.769 - 0.769 * (1 - amount), 0.189 - 0.189 * (1 - amount)],
					[0.349 - 0.349 * (1 - amount), 0.686 + 0.314 * (1 - amount), 0.168 - 0.168 * (1 - amount)],
					[0.272 - 0.272 * (1 - amount), 0.534 - 0.534 * (1 - amount), 0.131 + 0.869 * (1 - amount)],
				]
				chain('feColorMatrix', {
					type: 'matrix',
					values: [...matrix.map(row => [...row, 0, 0].join(' ')), '0 0 0 1 0'].join(' '),
				})
				break
			}
			case 'drop-shadow': {
				const [shadow] = parseShadows(cssValueParser.stringify(node.nodes))
				if (!shadow) {
					break
				}
				const source = input
				const blurResult = `filter-result-${index++}`
				add('feGaussianBlur', { in: source, stdDeviation: shadow.blur / 2, result: blurResult })
				const offsetResult = `filter-result-${index++}`
				add('feOffset', { in: blurResult, dx: shadow.offsetX, dy: shadow.offsetY, result: offsetResult })
				const floodResult = `filter-result-${index++}`
				add('feFlood', {
					'flood-color': shadow.color === 'currentcolor' ? color : shadow.color,
					result: floodResult,
				})
				const shadowResult = `filter-result-${index++}`
				add('feComposite', { in: floodResult, in2: offsetResult, operator: 'in', result: shadowResult })
				const merge = chain('feMerge', {})
				merge.removeAttribute('in')
				for (const mergeInput of [shadowResult, source]) {
					const mergeNode = svgDocument.createElementNS(svgNamespace, 'feMergeNode')
					mergeNode.setAttribute('in', mergeInput)
					merge.append(mergeNode)
				}
				margin += Math.abs(shadow.offsetX) + Math.abs(shadow.offsetY) + shadow.blur * 2
				break
			}
			default:
				// url() references to SVG filters in the page are not supported
				break
		}
	}
	if (index === 0) {
		return undefined
	}
	filter.setAttribute('filterUnits', 'userSpaceOnUse')
	filter.setAttribute('x', (region.x - margin).toString())
	filter.setAttribute('y', (region.y - margin).toString())
	filter.setAttribute('width', (region.width + margin * 2).toString())
	filter.setAttribute('height', (region.height + margin * 2).toString())
	return filter
}
