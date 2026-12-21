import { resolveLength } from './gradients.js'

const TRANSFORM_PROPERTIES = ['transform', 'translate', 'rotate', 'scale'] as const

interface ElementWithStyle extends Element {
	style: CSSStyleDeclaration
}

// Not `instanceof`, which fails for objects of the page in Firefox content scripts (Xray wrappers)
const hasStyle = (element: Element): element is ElementWithStyle =>
	typeof (element as Partial<ElementWithStyle>).style?.setProperty === 'function'

/**
 * Returns whether the element has a CSS transform (including the individual transform properties).
 */
export const isTransformed = (styles: CSSStyleDeclaration): boolean =>
	TRANSFORM_PROPERTIES.some(property => {
		const value = styles.getPropertyValue(property)
		return !!value && value !== 'none'
	})

/** Converts a computed `matrix()` or `matrix3d()` to an SVG `matrix()` (3D transforms are flattened). */
function convertMatrix(value: string): string | undefined {
	const numbers = value.match(/-?[\d.]+(?:e-?\d+)?/g)?.map(Number)
	if (value.startsWith('matrix3d(') && numbers?.length === 16) {
		const [a, b, , , c, d, , , , , , , e, f] = numbers
		return `matrix(${[a, b, c, d, e, f].join(' ')})`
	}
	if (value.startsWith('matrix(') && numbers?.length === 6) {
		return `matrix(${numbers.join(' ')})`
	}
	return undefined
}

function parseAngle(value: string): number {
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
 * Converts the CSS transform of an element to an SVG transform attribute value and removes the CSS transform from
 * the element while it is traversed, so that the layout of the element and its descendants can be read without
 * the transform applied. The transform is then applied to the whole SVG group of the element.
 *
 * Returns a function that creates the SVG transform for the untransformed border box, and a function to restore
 * the CSS transform.
 */
export function removeTransform(
	element: Element,
	styles: CSSStyleDeclaration
): { getSvgTransform: (bounds: DOMRectReadOnly) => string; restore: () => void } | undefined {
	if (!hasStyle(element) || !isTransformed(styles)) {
		return undefined
	}
	const values = Object.fromEntries(
		TRANSFORM_PROPERTIES.map(property => [property, styles.getPropertyValue(property)])
	) as Record<(typeof TRANSFORM_PROPERTIES)[number], string>
	const [originX = '0px', originY = '0px'] = styles.transformOrigin.split(' ')

	const previous = TRANSFORM_PROPERTIES.map(
		property =>
			[property, element.style.getPropertyValue(property), element.style.getPropertyPriority(property)] as const
	)
	for (const property of TRANSFORM_PROPERTIES) {
		element.style.setProperty(property, 'none', 'important')
	}
	const restore = (): void => {
		for (const [property, value, priority] of previous) {
			if (value) {
				element.style.setProperty(property, value, priority)
			} else {
				element.style.removeProperty(property)
			}
		}
	}

	const getSvgTransform = (bounds: DOMRectReadOnly): string => {
		const originLeft = bounds.x + (resolveLength(originX, bounds.width) ?? 0)
		const originTop = bounds.y + (resolveLength(originY, bounds.height) ?? 0)
		// https://drafts.csswg.org/css-transforms-2/#ctm
		const transforms = [`translate(${originLeft} ${originTop})`]
		if (values.translate && values.translate !== 'none') {
			const [x = '0px', y = '0px'] = values.translate.split(' ')
			transforms.push(`translate(${resolveLength(x, bounds.width) ?? 0} ${resolveLength(y, bounds.height) ?? 0})`)
		}
		if (values.rotate && values.rotate !== 'none') {
			// Only rotations around the z axis can be represented in 2D, e.g. "45deg", "z 45deg" or "0 0 1 45deg"
			const angle = values.rotate.split(' ').pop()!
			transforms.push(`rotate(${parseAngle(angle)})`)
		}
		if (values.scale && values.scale !== 'none') {
			const [x = '1', y = x] = values.scale.split(' ')
			const factor = (value: string): number => parseFloat(value) / (value.endsWith('%') ? 100 : 1)
			transforms.push(`scale(${factor(x)} ${factor(y)})`)
		}
		const matrix = values.transform !== 'none' && convertMatrix(values.transform)
		if (matrix) {
			transforms.push(matrix)
		}
		transforms.push(`translate(${-originLeft} ${-originTop})`)
		return transforms.join(' ')
	}

	return { getSvgTransform, restore }
}
