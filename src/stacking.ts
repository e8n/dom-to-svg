import { isPositioned } from './css.js'
import { svgNamespace } from './dom.js'
import { isTransformed } from './transform.js'

declare global {
	interface CSSStyleDeclaration {
		// @font-face
		src: string

		mixBlendMode: string
		maskBorder: string | undefined
		isolation: string
		webkitOverflowScrolling: string
		contain: string
		displayOutside: string
		displayInside: string
	}
}

const stackingContextEstablishingProperties = new Set<string>([
	'backdrop-filter',
	'clip-path',
	'contain',
	'filter',
	'isolation',
	'mask',
	'mask-border',
	'mask-image',
	'mix-blend-mode',
	'opacity',
	'perspective',
	'position',
	'rotate',
	'scale',
	'transform',
	'translate',
	'z-index',
])

/** Whether a property is supported by the browser and has a value other than `none`. */
const isSet = (value: string | undefined): boolean => !!value && value !== 'none'

export function establishesStackingContext(
	styles: CSSStyleDeclaration,
	parentStyles: CSSStyleDeclaration | null
): boolean {
	// https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_Positioning/Understanding_z_index/The_stacking_context
	return !!(
		((styles.position === 'absolute' || styles.position === 'relative') && styles.zIndex !== 'auto') ||
		styles.position === 'fixed' ||
		styles.position === 'sticky' ||
		(parentStyles && /flex|grid/.test(parentStyles.display) && styles.zIndex !== 'auto') ||
		parseFloat(styles.opacity) !== 1 ||
		styles.mixBlendMode !== 'normal' ||
		isTransformed(styles) ||
		isSet(styles.filter) ||
		isSet(styles.backdropFilter) ||
		isSet(styles.perspective) ||
		isSet(styles.clipPath) ||
		isSet(styles.mask) ||
		isSet(styles.maskImage) ||
		// Not supported by all browsers
		isSet(styles.maskBorder) ||
		styles.isolation === 'isolate' ||
		styles.webkitOverflowScrolling === 'touch' ||
		/layout|paint|strict|content/.test(styles.contain) ||
		styles.contentVisibility === 'auto' ||
		styles.willChange.split(',').some(property => stackingContextEstablishingProperties.has(property.trim()))
	)
}

export interface StackingLayers {
	/** 1. The background and borders of the element forming the stacking context. */
	readonly rootBackgroundAndBorders: SVGGElement

	/** 2. The child stacking contexts with negative stack levels (most negative first). */
	readonly childStackingContextsWithNegativeStackLevels: SVGGElement

	/**
	 * 3. The in-flow, non-positioned descendants. Block-level and inline-level descendants are not separated to keep the
	 * structure of the document.
	 */
	readonly inFlowNonPositionedDescendants: SVGGElement

	/** 4. The non-positioned floats. */
	readonly nonPositionedFloats: SVGGElement

	/** 5. The child stacking contexts with stack level 0 and the positioned descendants with stack level 0. */
	readonly childStackingContextsWithStackLevelZeroAndPositionedDescendantsWithStackLevelZero: SVGGElement

	/** 6. The child stacking contexts with positive stack levels (least positive first). */
	readonly childStackingContextsWithPositiveStackLevels: SVGGElement
}

const STACKING_LAYER_NAMES: readonly (keyof StackingLayers)[] = [
	'rootBackgroundAndBorders',
	'childStackingContextsWithNegativeStackLevels',
	'inFlowNonPositionedDescendants',
	'nonPositionedFloats',
	'childStackingContextsWithStackLevelZeroAndPositionedDescendantsWithStackLevelZero',
	'childStackingContextsWithPositiveStackLevels',
]

function createStackingLayer(parent: SVGElement, layerName: keyof StackingLayers): SVGGElement {
	const layer = parent.ownerDocument.createElementNS(svgNamespace, 'g')
	layer.dataset.stackingLayer = layerName
	parent.append(layer)
	return layer
}

export function createStackingLayers(container: SVGElement): StackingLayers {
	container.dataset.stackingContext = 'true'
	return {
		rootBackgroundAndBorders: createStackingLayer(container, 'rootBackgroundAndBorders'),
		childStackingContextsWithNegativeStackLevels: createStackingLayer(
			container,
			'childStackingContextsWithNegativeStackLevels'
		),
		inFlowNonPositionedDescendants: createStackingLayer(container, 'inFlowNonPositionedDescendants'),
		nonPositionedFloats: createStackingLayer(container, 'nonPositionedFloats'),
		childStackingContextsWithStackLevelZeroAndPositionedDescendantsWithStackLevelZero: createStackingLayer(
			container,
			'childStackingContextsWithStackLevelZeroAndPositionedDescendantsWithStackLevelZero'
		),
		childStackingContextsWithPositiveStackLevels: createStackingLayer(
			container,
			'childStackingContextsWithPositiveStackLevels'
		),
	}
}

/**
 * Returns the layer of the parent stacking context an element is painted in, or `undefined` if it is painted in the
 * normal flow, together with its parent.
 */
export function determineStackingLayer(
	styles: CSSStyleDeclaration,
	isStackingContext: boolean
): keyof StackingLayers | undefined {
	// https://www.w3.org/TR/CSS22/visuren.html#layers
	// https://www.w3.org/TR/CSS22/zindex.html
	if (isStackingContext || isPositioned(styles)) {
		// The z-index only applies to elements that establish a stacking context because of it, others have `auto`.
		const zIndex = parseInt(styles.zIndex, 10) || 0
		if (zIndex < 0) {
			return 'childStackingContextsWithNegativeStackLevels'
		}
		if (zIndex > 0) {
			return 'childStackingContextsWithPositiveStackLevels'
		}
		return 'childStackingContextsWithStackLevelZeroAndPositionedDescendantsWithStackLevelZero'
	}
	if (styles.float !== 'none') {
		return 'nonPositionedFloats'
	}
	return undefined
}

function sortChildrenByZIndex(parent: SVGElement): void {
	const sorted = [...parent.children].sort((a, b) => {
		const zIndexA = (a as SVGElement).dataset.zIndex
		const zIndexB = (b as SVGElement).dataset.zIndex
		if (!zIndexA || !zIndexB) {
			// E.g. a <clipPath>
			return 0
		}
		return parseInt(zIndexA, 10) - parseInt(zIndexB, 10)
	})
	for (const child of sorted) {
		parent.append(child)
	}
}

function sortStackingLayerChildren(stackingLayers: StackingLayers): void {
	sortChildrenByZIndex(stackingLayers.childStackingContextsWithNegativeStackLevels)
	sortChildrenByZIndex(stackingLayers.childStackingContextsWithPositiveStackLevels)
}

/**
 * Removes all stacking layers that are empty.
 */
function cleanupStackingLayerChildren(stackingLayers: StackingLayers): void {
	for (const name of STACKING_LAYER_NAMES) {
		const layer = stackingLayers[name]
		if (!layer.hasChildNodes()) {
			layer.remove()
		}
	}
}

/** Sorts and cleans up the layers of a stacking context after all descendants were added. */
export function finishStackingLayers(stackingLayers: StackingLayers): void {
	sortStackingLayerChildren(stackingLayers)
	cleanupStackingLayerChildren(stackingLayers)
}
