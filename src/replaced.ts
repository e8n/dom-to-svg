import { parseCSSLength } from './css.js'
import { svgNamespace } from './dom.js'
import {
	createRectangleMask,
	getBorderAndPaddingWidths,
	getCornerRadii,
	hasRadius,
	insetRadii,
	insetRectangle,
	type Rectangle,
} from './shapes.js'
import type { TraversalContext } from './traversal.js'

/**
 * Computes the rectangle the content of a replaced element (image, canvas, video) is drawn into, according to
 * `object-fit` and `object-position`.
 */
export function getObjectRectangle(
	contentBox: Rectangle,
	naturalWidth: number,
	naturalHeight: number,
	styles: CSSStyleDeclaration
): Rectangle {
	if (!naturalWidth || !naturalHeight || styles.objectFit === 'fill' || !styles.objectFit) {
		return contentBox
	}
	const containScale = Math.min(contentBox.width / naturalWidth, contentBox.height / naturalHeight)
	const coverScale = Math.max(contentBox.width / naturalWidth, contentBox.height / naturalHeight)
	let scale: number
	switch (styles.objectFit) {
		case 'contain':
			scale = containScale
			break
		case 'cover':
			scale = coverScale
			break
		case 'none':
			scale = 1
			break
		case 'scale-down':
			scale = Math.min(1, containScale)
			break
		default:
			return contentBox
	}
	const width = naturalWidth * scale
	const height = naturalHeight * scale
	const [positionX = '50%', positionY = '50%'] = styles.objectPosition.split(' ')
	// Percentages are relative to the free space, like background-position
	const offsetX = parseCSSLength(positionX, contentBox.width - width) ?? (contentBox.width - width) / 2
	const offsetY = parseCSSLength(positionY, contentBox.height - height) ?? (contentBox.height - height) / 2
	return { x: contentBox.x + offsetX, y: contentBox.y + offsetY, width, height }
}

/**
 * Creates an `<image>` for the content of a replaced element, positioned according to `object-fit` and
 * `object-position` and clipped to the (rounded) content box.
 */
export function createReplacedContentImage(
	href: string,
	naturalWidth: number,
	naturalHeight: number,
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly,
	id: string,
	context: Pick<TraversalContext, 'svgDocument' | 'getUniqueId'>
): { image: SVGImageElement; mask?: SVGMaskElement } {
	const insets = getBorderAndPaddingWidths(styles, bounds)
	const contentBox = insetRectangle(bounds, insets)
	const objectRectangle = getObjectRectangle(contentBox, naturalWidth, naturalHeight, styles)

	const svgImage = context.svgDocument.createElementNS(svgNamespace, 'image')
	svgImage.id = `${id}-image` // read by inlineResources()
	svgImage.setAttribute('xlink:href', href)
	svgImage.setAttribute('x', objectRectangle.x.toString())
	svgImage.setAttribute('y', objectRectangle.y.toString())
	svgImage.setAttribute('width', objectRectangle.width.toString())
	svgImage.setAttribute('height', objectRectangle.height.toString())
	// The rectangle already has the aspect ratio of object-fit
	svgImage.setAttribute('preserveAspectRatio', 'none')

	const contentRadii = insetRadii(getCornerRadii(styles, bounds), insets)
	const overflows =
		objectRectangle.x < contentBox.x - 0.5 ||
		objectRectangle.y < contentBox.y - 0.5 ||
		objectRectangle.width > contentBox.width + 0.5 ||
		objectRectangle.height > contentBox.height + 0.5
	if (!hasRadius(contentRadii) && !overflows) {
		return { image: svgImage }
	}
	const mask = createRectangleMask(contentBox, contentRadii, `mask-for-${id}-image`, context)
	svgImage.setAttribute('mask', `url(#${mask.id})`)
	return { image: svgImage, mask }
}
