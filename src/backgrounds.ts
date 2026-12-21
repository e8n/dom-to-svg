import cssValueParser from 'postcss-value-parser'

import { isTransparent, unescapeStringValue } from './css.js'
import { svgNamespace } from './dom.js'
import { convertGradient, resolveLength } from './gradients.js'
import {
	type CornerRadii,
	createRectangleMask,
	createRectangleShape,
	getBorderAndPaddingWidths,
	getBorderWidths,
	getCornerRadii,
	hasRadius,
	insetRadii,
	insetRectangle,
	type Rectangle,
} from './shapes.js'
import type { TraversalContext } from './traversal.js'

type Box = 'border-box' | 'padding-box' | 'content-box'

interface BoxGeometry {
	rectangle: Rectangle
	radii: CornerRadii
}

/** Splits a computed comma-separated list value (e.g. `background-size`) into its items. */
function splitList(value: string): string[] {
	const items: string[] = []
	let depth = 0
	let current = ''
	for (const character of value) {
		if (character === '(') {
			depth++
		} else if (character === ')') {
			depth--
		}
		if (character === ',' && depth === 0) {
			items.push(current.trim())
			current = ''
		} else {
			current += character
		}
	}
	items.push(current.trim())
	return items
}

/** Returns the n-th value of a list property. Lists that are shorter than the number of layers are repeated. */
const getListItem = (list: string[], index: number): string => list[index % list.length] ?? ''

function getBoxes(styles: CSSStyleDeclaration, bounds: DOMRectReadOnly): Record<Box, BoxGeometry> {
	const radii = getCornerRadii(styles, bounds)
	const borders = getBorderWidths(styles)
	const bordersAndPadding = getBorderAndPaddingWidths(styles, bounds)
	return {
		'border-box': { rectangle: bounds, radii },
		'padding-box': { rectangle: insetRectangle(bounds, borders), radii: insetRadii(radii, borders) },
		'content-box': {
			rectangle: insetRectangle(bounds, bordersAndPadding),
			radii: insetRadii(radii, bordersAndPadding),
		},
	}
}

/** Whether the rectangle `outer` contains `inner` (with a small tolerance for rounding). */
const contains = (outer: Rectangle, inner: Rectangle): boolean =>
	outer.x <= inner.x + 0.01 &&
	outer.y <= inner.y + 0.01 &&
	outer.x + outer.width >= inner.x + inner.width - 0.01 &&
	outer.y + outer.height >= inner.y + inner.height - 0.01

function toBox(value: string, fallback: Box): Box {
	// -webkit-mask-clip/origin use the old values without -box
	const box = /^(border|padding|content)$/.test(value) ? `${value}-box` : value
	return box === 'border-box' || box === 'padding-box' || box === 'content-box' ? box : fallback
}

/**
 * Returns the intrinsic size of an image, if it is known without waiting for it to load
 * (which is usually the case, because the page already loaded it).
 */
function getImageSize(url: string, window: Window): { width: number; height: number } | undefined {
	const image = new (window as Window & typeof globalThis).Image()
	image.src = url
	if (image.complete && image.naturalWidth > 0 && image.naturalHeight > 0) {
		return { width: image.naturalWidth, height: image.naturalHeight }
	}
	return undefined
}

/**
 * Computes the size of one background tile.
 * @see https://drafts.csswg.org/css-backgrounds-3/#the-background-size
 */
function getTileSize(
	backgroundSize: string,
	area: Rectangle,
	intrinsic: { width: number; height: number } | undefined
): { width: number; height: number } {
	const ratio = intrinsic ? intrinsic.width / intrinsic.height : undefined
	if (backgroundSize === 'cover' || backgroundSize === 'contain') {
		if (!ratio) {
			return { width: area.width, height: area.height }
		}
		const scale = (backgroundSize === 'cover' ? Math.max : Math.min)(
			area.width / intrinsic!.width,
			area.height / intrinsic!.height
		)
		return { width: intrinsic!.width * scale, height: intrinsic!.height * scale }
	}
	const [cssWidth = 'auto', cssHeight = 'auto'] = backgroundSize.split(/\s+(?![^(]*\))/)
	let width = cssWidth === 'auto' ? undefined : resolveLength(cssWidth, area.width)
	let height = cssHeight === 'auto' ? undefined : resolveLength(cssHeight, area.height)
	if (width === undefined && height === undefined) {
		width = intrinsic?.width ?? area.width
		height = intrinsic?.height ?? area.height
	} else if (width === undefined) {
		width = ratio ? height! * ratio : area.width
	} else if (height === undefined) {
		height = ratio ? width / ratio : area.height
	}
	return { width, height: height! }
}

/** Resolves a computed `background-position-x/y` value (percentages are relative to the free space). */
const resolvePosition = (value: string, areaLength: number, tileLength: number): number =>
	resolveLength(value || '0%', areaLength - tileLength) ?? 0

/**
 * Returns the `[x, y]` repeat style of a computed `background-repeat` value.
 */
function parseRepeat(value: string): [string, string] {
	switch (value) {
		case 'repeat-x':
			return ['repeat', 'no-repeat']
		case 'repeat-y':
			return ['no-repeat', 'repeat']
		default: {
			const [x = 'repeat', y = x] = value.split(/\s+/)
			return [x, y]
		}
	}
}

/**
 * Creates the content of a single background tile.
 */
function createTileContent(
	layer: cssValueParser.FunctionNode,
	tile: Rectangle,
	window: Window,
	context: Pick<TraversalContext, 'getUniqueId' | 'svgDocument'>
): { content: SVGElement; definitions: SVGElement[] } | undefined {
	if (layer.value === 'url') {
		const urlArgument = layer.nodes[0]
		if (!urlArgument) {
			return undefined
		}
		const image = context.svgDocument.createElementNS(svgNamespace, 'image')
		image.id = context.getUniqueId('background-image') // read by inlineResources()
		image.setAttribute('x', tile.x.toString())
		image.setAttribute('y', tile.y.toString())
		image.setAttribute('width', tile.width.toString())
		image.setAttribute('height', tile.height.toString())
		image.setAttribute('preserveAspectRatio', 'none')
		// Technically not correct, because relative URLs should be resolved relative to the stylesheet,
		// not the page. But we have no means to know what stylesheet the style came from
		// (unless we iterate through all rules in all style sheets and find the matching one).
		const url = new URL(unescapeStringValue(urlArgument.value), window.location.href)
		image.setAttribute('xlink:href', url.href)
		return { content: image, definitions: [] }
	}
	const gradient = convertGradient(layer, tile, context)
	if (!gradient) {
		return undefined
	}
	gradient.id = context.getUniqueId(gradient.tagName)
	const rectangle = context.svgDocument.createElementNS(svgNamespace, 'rect')
	rectangle.setAttribute('x', tile.x.toString())
	rectangle.setAttribute('y', tile.y.toString())
	rectangle.setAttribute('width', tile.width.toString())
	rectangle.setAttribute('height', tile.height.toString())
	rectangle.setAttribute('fill', `url(#${gradient.id})`)
	return { content: rectangle, definitions: [gradient] }
}

/** The values of the background-* or mask-* properties, split into lists */
interface LayerProperties {
	layers: cssValueParser.FunctionNode[]
	clips: string[]
	origins: string[]
	sizes: string[]
	repeats: string[]
	positionsX: string[]
	positionsY: string[]
	defaultOrigin: Box
}

const parseLayers = (image: string): cssValueParser.FunctionNode[] =>
	!image || image === 'none'
		? []
		: cssValueParser(image).nodes.filter((node): node is cssValueParser.FunctionNode => node.type === 'function')

const getBackgroundProperties = (styles: CSSStyleDeclaration): LayerProperties => ({
	layers: parseLayers(styles.backgroundImage),
	clips: splitList(styles.backgroundClip),
	origins: splitList(styles.backgroundOrigin),
	sizes: splitList(styles.backgroundSize),
	repeats: splitList(styles.backgroundRepeat),
	positionsX: splitList(styles.backgroundPositionX),
	positionsY: splitList(styles.backgroundPositionY),
	defaultOrigin: 'padding-box',
})

function getMaskProperties(styles: CSSStyleDeclaration): LayerProperties {
	// Chrome only supports some of the mask properties unprefixed
	const get = (name: string): string =>
		styles.getPropertyValue(`mask-${name}`) || styles.getPropertyValue(`-webkit-mask-${name}`)
	const positions = splitList(get('position'))
	return {
		layers: parseLayers(get('image')),
		clips: splitList(get('clip')),
		origins: splitList(get('origin')),
		sizes: splitList(get('size')),
		repeats: splitList(get('repeat')),
		positionsX: get('position-x') ? splitList(get('position-x')) : positions.map(position => position.split(' ')[0]!),
		positionsY: get('position-y')
			? splitList(get('position-y'))
			: positions.map(position => position.split(' ')[1] ?? '50%'),
		defaultOrigin: 'border-box',
	}
}

/**
 * Creates the SVG elements for the layers of background-image or mask-image.
 */
function createLayers(
	properties: LayerProperties,
	boxes: Record<Box, BoxGeometry>,
	window: Window,
	context: Pick<TraversalContext, 'getUniqueId' | 'svgDocument'>
): SVGElement[] {
	const elements: SVGElement[] = []
	// The first layer is the top-most
	for (const [index, layer] of [...properties.layers.entries()].reverse()) {
		const clip = boxes[toBox(getListItem(properties.clips, index), 'border-box')]
		const area = boxes[toBox(getListItem(properties.origins, index), properties.defaultOrigin)].rectangle
		if (clip.rectangle.width <= 0 || clip.rectangle.height <= 0 || area.width <= 0 || area.height <= 0) {
			continue
		}
		const intrinsic =
			layer.value === 'url' && layer.nodes[0]
				? getImageSize(new URL(unescapeStringValue(layer.nodes[0].value), window.location.href).href, window)
				: undefined
		const tile = getTileSize(getListItem(properties.sizes, index), area, intrinsic)
		if (tile.width <= 0 || tile.height <= 0) {
			continue
		}
		const [repeatX, repeatY] = parseRepeat(getListItem(properties.repeats, index))
		const x = area.x + resolvePosition(getListItem(properties.positionsX, index), area.width, tile.width)
		const y = area.y + resolvePosition(getListItem(properties.positionsY, index), area.height, tile.height)
		const tileRectangle = { x, y, ...tile }
		const clipRectangle = clip.rectangle

		// Avoid <pattern> where possible, as it is not supported well by editors like Figma.
		if (contains(tileRectangle, clipRectangle) || (repeatX === 'no-repeat' && repeatY === 'no-repeat')) {
			const tileContent = createTileContent(layer, tileRectangle, window, context)
			if (!tileContent) {
				continue
			}
			const { content, definitions } = tileContent
			if (content.tagName === 'rect' && contains(tileRectangle, clipRectangle)) {
				// Fill the clip area with the gradient directly
				const shape = createRectangleShape(clipRectangle, clip.radii, context)
				shape.setAttribute('fill', content.getAttribute('fill')!)
				elements.push(...definitions, shape)
			} else if (contains(clipRectangle, tileRectangle) && !hasRadius(clip.radii)) {
				elements.push(...definitions, content)
			} else {
				const mask = createRectangleMask(clipRectangle, clip.radii, 'background-mask', context)
				content.setAttribute('mask', `url(#${mask.id})`)
				elements.push(...definitions, mask, content)
			}
			continue
		}

		const tileContent = createTileContent(layer, { x: 0, y: 0, ...tile }, window, context)
		if (!tileContent) {
			continue
		}

		// Fill the clip area with a pattern of the tile. If the tile shouldn't repeat on an axis, make the pattern
		// big enough that no repetition is visible in the clip area.
		const noRepeatSize = (start: number, tileLength: number, clipStart: number, clipLength: number): number =>
			Math.max(start + tileLength - clipStart, clipStart + clipLength - start, tileLength) + 1
		const pattern = context.svgDocument.createElementNS(svgNamespace, 'pattern')
		pattern.id = context.getUniqueId('background-pattern')
		pattern.setAttribute('patternUnits', 'userSpaceOnUse')
		pattern.setAttribute('x', x.toString())
		pattern.setAttribute('y', y.toString())
		pattern.setAttribute(
			'width',
			(repeatX === 'no-repeat'
				? noRepeatSize(x, tile.width, clipRectangle.x, clipRectangle.width)
				: tile.width
			).toString()
		)
		pattern.setAttribute(
			'height',
			(repeatY === 'no-repeat'
				? noRepeatSize(y, tile.height, clipRectangle.y, clipRectangle.height)
				: tile.height
			).toString()
		)
		pattern.append(...tileContent.definitions, tileContent.content)

		const shape = createRectangleShape(clipRectangle, clip.radii, context)
		shape.setAttribute('fill', `url(#${pattern.id})`)
		elements.push(pattern, shape)
	}
	return elements
}

/**
 * Creates the SVG elements for the background color and all background layers of an element.
 */
export function createBackgrounds(
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly,
	window: Window,
	context: Pick<TraversalContext, 'getUniqueId' | 'svgDocument'>
): SVGElement[] {
	if (bounds.width <= 0 || bounds.height <= 0) {
		return []
	}
	const boxes = getBoxes(styles, bounds)
	const properties = getBackgroundProperties(styles)
	const elements: SVGElement[] = []

	// The background color is painted below all layers in the clip area of the bottom layer.
	if (!isTransparent(styles.backgroundColor)) {
		const lastIndex = Math.max(properties.layers.length, properties.clips.length) - 1
		const { rectangle, radii } = boxes[toBox(getListItem(properties.clips, lastIndex), 'border-box')]
		const background = createRectangleShape(rectangle, radii, context)
		background.setAttribute('fill', styles.backgroundColor)
		elements.push(background)
	}
	elements.push(...createLayers(properties, boxes, window, context))
	return elements
}

/**
 * Creates an SVG mask for the CSS mask-image of an element, or returns `undefined` if the element has no mask.
 */
export function createCssMask(
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly,
	window: Window,
	context: Pick<TraversalContext, 'getUniqueId' | 'svgDocument'>
): SVGMaskElement | undefined {
	const properties = getMaskProperties(styles)
	if (properties.layers.length === 0) {
		return undefined
	}
	const mask = context.svgDocument.createElementNS(svgNamespace, 'mask')
	mask.id = context.getUniqueId('css-mask')
	// CSS masks with images use the alpha channel by default (mask-mode: match-source)
	const mode = styles.getPropertyValue('mask-mode')
	mask.setAttribute('mask-type', mode === 'luminance' ? 'luminance' : 'alpha')
	if (bounds.width > 0 && bounds.height > 0) {
		mask.append(...createLayers(properties, getBoxes(styles, bounds), window, context))
	}
	return mask
}
