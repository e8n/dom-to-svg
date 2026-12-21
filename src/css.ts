export const isCSSFontFaceRule = (rule: CSSRule): rule is CSSFontFaceRule => rule.type === CSSRule.FONT_FACE_RULE
export const isCSSImportRule = (rule: CSSRule): rule is CSSImportRule => rule.type === CSSRule.IMPORT_RULE

export const isInline = (styles: CSSStyleDeclaration): boolean =>
	styles.displayOutside === 'inline' || styles.display.startsWith('inline-')

export const isPositioned = (styles: CSSStyleDeclaration): boolean => styles.position !== 'static'

export const isInFlow = (styles: CSSStyleDeclaration): boolean =>
	styles.float !== 'none' && styles.position !== 'absolute' && styles.position !== 'fixed'

export const isTransparent = (color: string): boolean => color === 'transparent' || color === 'rgba(0, 0, 0, 0)'

/** A side of a box. */
export type Side = 'top' | 'bottom' | 'right' | 'left'

/** The 4 sides of a box. */
const SIDES: Side[] = ['top', 'bottom', 'right', 'left']

/** Whether the given side is a horizontal side. */
export const isHorizontal = (side: Side): boolean => side === 'bottom' || side === 'top'

/**
 * The two corners for each side, in order of lower coordinate to higher coordinate.
 */
const CORNERS: Record<Side, [Side, Side]> = {
	top: ['left', 'right'],
	bottom: ['left', 'right'],
	left: ['top', 'bottom'],
	right: ['top', 'bottom'],
}

/**
 * Returns the (elliptic) border radii for a given side.
 * For example, for the top side it will return the horizontal top-left and the horizontal top-right border radii.
 */
export function getBorderRadiiForSide(
	side: Side,
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly
): [number, number] {
	const [horizontalStyle1, verticalStyle1] = styles
		.getPropertyValue(
			isHorizontal(side) ? `border-${side}-${CORNERS[side][0]}-radius` : `border-${CORNERS[side][0]}-${side}-radius`
		)
		.split(' ')

	const [horizontalStyle2, verticalStyle2] = styles
		.getPropertyValue(
			isHorizontal(side) ? `border-${side}-${CORNERS[side][1]}-radius` : `border-${CORNERS[side][1]}-${side}-radius`
		)
		.split(' ')

	if (isHorizontal(side)) {
		return [
			parseCSSLength(horizontalStyle1 || '0px', bounds.width) ?? 0,
			parseCSSLength(horizontalStyle2 || '0px', bounds.width) ?? 0,
		]
	}
	return [
		parseCSSLength(verticalStyle1 || horizontalStyle1 || '0px', bounds.height) ?? 0,
		parseCSSLength(verticalStyle2 || horizontalStyle2 || '0px', bounds.height) ?? 0,
	]
}

/**
 * Returns the factor by which all border radii have to be scaled to fit correctly.
 *
 * @see https://drafts.csswg.org/css-backgrounds-3/#corner-overlap
 */
export const calculateOverlappingCurvesFactor = (styles: CSSStyleDeclaration, bounds: DOMRectReadOnly): number =>
	Math.min(
		...SIDES.map(side => {
			const length = isHorizontal(side) ? bounds.width : bounds.height
			const radiiSum = getBorderRadiiForSide(side, styles, bounds).reduce((sum, radius) => sum + radius, 0)
			return length / radiiSum
		}),
		1
	)

export const isVisible = (styles: CSSStyleDeclaration): boolean =>
	styles.displayOutside !== 'none' &&
	styles.display !== 'none' &&
	styles.visibility !== 'hidden' &&
	styles.opacity !== '0'

export function parseCSSLength(length: string, containerLength: number): number | undefined {
	if (length.endsWith('px')) {
		return parseFloat(length)
	}
	if (length.endsWith('%')) {
		return (parseFloat(length) / 100) * containerLength
	}
	return undefined
}

export const unescapeStringValue = (value: string): string =>
	value
		// Replace hex escape sequences
		.replace(/\\([\da-f]{1,2})/gi, (substring, codePoint) => String.fromCodePoint(parseInt(codePoint, 16)))
		// Replace all other escapes (quotes, backslash, etc)
		.replace(/\\(.)/g, '$1')

let standardProperties: readonly string[] = []

/**
 * Returns the names of the properties of a computed style declaration, without custom properties.
 *
 * Custom properties are already resolved in the other properties, and pages can define thousands of them (e.g. design
 * tokens on `:root`), which makes iterating over all properties of every element very slow. All computed styles have
 * the same standard properties, so they are only enumerated once.
 */
export function getStandardProperties(styles: CSSStyleDeclaration): readonly string[] {
	// The computed styles of elements that are not in a document are empty
	if (standardProperties.length === 0) {
		standardProperties = [...styles].filter(property => !property.startsWith('--'))
	}
	return standardProperties
}

/**
 * Copies computed styles to the inline styles of another element. Custom properties are not copied.
 */
export function copyCssStyles(from: CSSStyleDeclaration, to: CSSStyleDeclaration): void {
	for (const property of getStandardProperties(from)) {
		to.setProperty(property, from.getPropertyValue(property))
	}
}
