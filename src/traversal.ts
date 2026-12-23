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
	/** The SVG element of the parent element, which owns `currentSvgParent` */
	readonly owner: SVGElement
	/** The layers of the closest stacking context */
	readonly stackingLayers: StackingLayers

	/**
	 * Masks of ancestors (that are `overflow: hidden`) within the closest stacking context that clip in-flow children.
	 * They need to be applied to elements that are painted in a stacking layer, outside of the group of the ancestor.
	 */
	readonly flowClips: readonly SVGMaskElement[]
	/** Like `flowClips`, but for absolutely positioned children, which are only clipped by their containing blocks. */
	readonly absoluteClips: readonly SVGMaskElement[]
	/** The link around the current element within the closest stacking context, if any */
	readonly link: SVGAElement | undefined

	/**
	 * Masks for ancestor stacking contexts (that are `overflow: hidden`) affecting the current element, from closest to furthest.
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

/** Whether the content of an element is not rendered because of `content-visibility`, e.g. for `hidden="until-found"`. */
const isContentSkipped = (element: Element): boolean =>
	element.ownerDocument.defaultView!.getComputedStyle(element).contentVisibility === 'hidden'

/**
 * Whether the page shows the content of a closed `<details>` element with `::details-content`. By default, browsers hide
 * it with `content-visibility` in the internal shadow root, which is not reflected in the styles of the content.
 */
const isDetailsContentVisible = (element: Element): boolean =>
	CSS.supports('selector(::details-content)') &&
	element.ownerDocument.defaultView!.getComputedStyle(element, '::details-content').contentVisibility !== 'hidden'

/**
 * Returns the children of an element in the flat tree, i.e. how they are rendered: the shadow tree of shadow hosts
 * and the nodes assigned to <slot>s.
 */
export function getRenderedChildNodes(element: Element): Iterable<Node> {
	if (isContentSkipped(element)) {
		return []
	}
	const shadowRoot = getShadowRoot(element)
	if (element.tagName === 'DETAILS' && !(element as HTMLDetailsElement).open && !isDetailsContentVisible(element)) {
		const summary = [...element.children].find(child => child.tagName === 'SUMMARY')
		return summary ? [summary] : []
	}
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
