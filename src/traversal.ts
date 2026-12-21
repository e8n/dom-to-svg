import { isElement, isTextNode } from './dom.js'
import { handleElement } from './element.js'
import { StackingLayers } from './stacking.js'
import { handleTextNode } from './text.js'

export interface DomToSvgOptions {
	/**
	 * To visual area to contrain the SVG too.
	 * Elements that do not intersect the capture area are not included in the SVG.
	 */
	captureArea?: DOMRectReadOnly

	/**
	 * Whether to include `<a>` tags in the SVG so links are still interactive.
	 *
	 * @default true
	 */
	keepLinks?: boolean
}

export interface TraversalContext {
	readonly svgDocument: XMLDocument
	readonly currentSvgParent: SVGElement
	readonly parentStackingLayer: SVGGElement
	readonly stackingLayers: StackingLayers

	/**
	 * Masks for ancestor elements (that are `overflow: hidden`) affecting the current element, from closest to furthest.
	 */
	readonly ancestorMasks: { mask: SVGMaskElement; forElement: Element }[]

	readonly labels: Map<HTMLLabelElement, string>
	readonly getUniqueId: (prefix: string) => string

	/**
	 * The `<style>` elements that hide rendered pseudo elements, one per document or shadow root. They are added on
	 * first use and removed after the traversal.
	 */
	readonly pseudoElementStyles: Map<Node, HTMLStyleElement>
	readonly options: Required<DomToSvgOptions>
}

/**
 * Returns the shadow root of an element. Closed shadow roots are available in Firefox extension content scripts.
 */
export const getShadowRoot = (element: Element): ShadowRoot | null =>
	element.shadowRoot ??
	(element as Element & { openOrClosedShadowRoot?: ShadowRoot | null }).openOrClosedShadowRoot ??
	null

/**
 * Returns the children of an element in the flat tree, i.e. how they are rendered: the shadow tree of shadow hosts
 * and the nodes assigned to <slot>s.
 */
export function getRenderedChildNodes(element: Element): Iterable<Node> {
	const shadowRoot = getShadowRoot(element)
	if (shadowRoot) {
		return shadowRoot.childNodes
	}
	if (element.tagName === 'SLOT' && element.getRootNode() instanceof element.ownerDocument.defaultView!.ShadowRoot) {
		const assignedNodes = (element as HTMLSlotElement).assignedNodes({ flatten: true })
		if (assignedNodes.length > 0) {
			return assignedNodes
		}
	}
	return element.childNodes
}

export function walkNode(node: Node, context: TraversalContext): void {
	if (isElement(node)) {
		handleElement(node, context)
	} else if (isTextNode(node)) {
		handleTextNode(node, context)
	}
}
