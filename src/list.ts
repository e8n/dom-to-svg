import cssValueParser from 'postcss-value-parser'

import { unescapeStringValue } from './css.js'
import { isTaggedUnionMember } from './util.js'

const bullets: Record<string, string> = {
	disc: '•',
	circle: '◦',
	square: '▪',
	'disclosure-open': '▾',
	'disclosure-closed': '▸',
}

/**
 * Returns the text of the `::marker` of the given element, or `undefined` if it has no (textual) marker.
 */
export function getListMarkerText(element: HTMLElement, styles: CSSStyleDeclaration): string | undefined {
	if (!styles.display.split(' ').includes('list-item')) {
		return undefined
	}
	const window = element.ownerDocument.defaultView!
	const markerStyles = window.getComputedStyle(element, '::marker')

	// ::marker { content: '...' } overrides the list-style-type
	if (markerStyles.content === 'none') {
		return undefined
	}
	if (markerStyles.content && markerStyles.content !== 'normal') {
		const strings = cssValueParser(markerStyles.content).nodes.filter(isTaggedUnionMember('type', 'string' as const))
		return strings.length > 0 ? strings.map(node => unescapeStringValue(node.value)).join('') : undefined
	}

	// TODO support list-style-image
	const listStyleType = styles.listStyleType
	if (listStyleType === 'none') {
		return undefined
	}
	// list-style-type: '★ '
	const stringType = cssValueParser(listStyleType).nodes.find(isTaggedUnionMember('type', 'string' as const))
	if (stringType) {
		return unescapeStringValue(stringType.value)
	}
	const bullet = bullets[listStyleType]
	if (bullet) {
		return bullet + ' '
	}
	return formatOrdinal(getListItemOrdinal(element), listStyleType) + '. '
}

/**
 * Determines the ordinal value of a list item according to the HTML rules for `<ol start reversed>` and `<li value>`.
 */
function getListItemOrdinal(element: HTMLElement): number {
	const parent = element.parentElement
	if (!parent) {
		return 1
	}
	const window = element.ownerDocument.defaultView!
	const items = [...parent.children].filter(
		child => child === element || window.getComputedStyle(child).display.split(' ').includes('list-item')
	)
	const isOrderedList = parent.tagName === 'OL'
	const reversed = isOrderedList && parent.hasAttribute('reversed')
	const startAttribute = isOrderedList ? parseInt(parent.getAttribute('start') ?? '', 10) : NaN
	let ordinal = !isNaN(startAttribute) ? startAttribute : reversed ? items.length : 1
	for (const item of items) {
		const value = item.tagName === 'LI' ? parseInt(item.getAttribute('value') ?? '', 10) : NaN
		if (!isNaN(value)) {
			ordinal = value
		}
		if (item === element) {
			return ordinal
		}
		ordinal += reversed ? -1 : 1
	}
	return ordinal
}

function formatOrdinal(ordinal: number, listStyleType: string): string {
	switch (listStyleType) {
		case 'decimal-leading-zero':
			return ordinal >= 0 && ordinal < 10 ? `0${ordinal}` : `${ordinal}`
		case 'lower-alpha':
		case 'lower-latin':
			return ordinal > 0 ? toAlphabetic(ordinal, 'abcdefghijklmnopqrstuvwxyz') : `${ordinal}`
		case 'upper-alpha':
		case 'upper-latin':
			return ordinal > 0 ? toAlphabetic(ordinal, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') : `${ordinal}`
		case 'lower-greek':
			return ordinal > 0 ? toAlphabetic(ordinal, 'αβγδεζηθικλμνξοπρστυφχψω') : `${ordinal}`
		case 'lower-roman':
			return ordinal > 0 && ordinal < 4000 ? toRoman(ordinal).toLowerCase() : `${ordinal}`
		case 'upper-roman':
			return ordinal > 0 && ordinal < 4000 ? toRoman(ordinal) : `${ordinal}`
		default:
			// decimal and all counter styles that are not implemented
			return `${ordinal}`
	}
}

/** Bijective base-n numbering: a, b, ..., z, aa, ab, ... */
function toAlphabetic(ordinal: number, alphabet: string): string {
	const letters = [...alphabet]
	let result = ''
	while (ordinal > 0) {
		ordinal--
		result = letters[ordinal % letters.length]! + result
		ordinal = Math.floor(ordinal / letters.length)
	}
	return result
}

function toRoman(ordinal: number): string {
	const numerals: [number, string][] = [
		[1000, 'M'],
		[900, 'CM'],
		[500, 'D'],
		[400, 'CD'],
		[100, 'C'],
		[90, 'XC'],
		[50, 'L'],
		[40, 'XL'],
		[10, 'X'],
		[9, 'IX'],
		[5, 'V'],
		[4, 'IV'],
		[1, 'I'],
	]
	let result = ''
	for (const [value, numeral] of numerals) {
		while (ordinal >= value) {
			result += numeral
			ordinal -= value
		}
	}
	return result
}
