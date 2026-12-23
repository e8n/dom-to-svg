import { copyCssStyles } from './css.js'
import { svgNamespace } from './dom.js'
import type { TraversalContext } from './traversal.js'
import { walkNode } from './traversal.js'

export type FormControlElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

export const isFormControlElement = (element: Element): element is FormControlElement =>
	(element.tagName === 'INPUT' || element.tagName === 'SELECT' || element.tagName === 'TEXTAREA') &&
	element.namespaceURI === 'http://www.w3.org/1999/xhtml'

const TEXT_INPUT_TYPES = new Set([
	'text',
	'search',
	'email',
	'url',
	'tel',
	'number',
	'password',
	'date',
	'datetime-local',
	'month',
	'week',
	'time',
])
const BUTTON_INPUT_TYPES = new Set(['button', 'submit', 'reset'])

const DEFAULT_ACCENT_COLOR = 'rgb(0, 117, 255)'

/**
 * Renders the content of a form control (text, selected option, checkbox state) into the SVG.
 */
export function handleFormControl(
	element: FormControlElement,
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly,
	svgContainer: SVGElement,
	context: TraversalContext
): void {
	const hasNativeAppearance = styles.appearance !== 'none' && styles.getPropertyValue('-webkit-appearance') !== 'none'

	if (element.tagName === 'TEXTAREA') {
		const textarea = element as HTMLTextAreaElement
		renderTextMirror(textarea, styles, bounds, textarea.value || textarea.placeholder, {
			multiLine: true,
			placeholder: !textarea.value,
			context,
		})
		return
	}

	if (element.tagName === 'SELECT') {
		const select = element as HTMLSelectElement
		if (select.multiple || select.size > 1) {
			// List boxes render their options as real boxes
			for (const option of select.options) {
				const optionBounds = option.getBoundingClientRect()
				if (optionBounds.width > 0 && optionBounds.height > 0) {
					renderTextMirror(option, window(element).getComputedStyle(option), optionBounds, option.text, {
						multiLine: false,
						context,
					})
				}
			}
			return
		}
		const text = select.selectedOptions[0]?.text ?? ''
		renderTextMirror(select, styles, bounds, text, { multiLine: false, context })
		if (hasNativeAppearance) {
			svgContainer.append(createDropdownArrow(styles, bounds, context))
		}
		return
	}

	const input = element as HTMLInputElement
	const type = input.type
	if (type === 'checkbox' || type === 'radio') {
		if (hasNativeAppearance) {
			svgContainer.append(createCheckableControl(input, styles, bounds, context))
		}
		return
	}
	if (BUTTON_INPUT_TYPES.has(type)) {
		// The default label is only used without a value attribute. Buttons with an empty value have no label.
		const defaultLabel = type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : ''
		const label = input.hasAttribute('value') ? input.value : defaultLabel
		renderTextMirror(input, styles, bounds, label, { multiLine: false, center: true, context })
		return
	}
	if (TEXT_INPUT_TYPES.has(type)) {
		const value = type === 'password' ? '•'.repeat(input.value.length) : input.value
		renderTextMirror(input, styles, bounds, value || input.placeholder, {
			multiLine: false,
			placeholder: !value,
			context,
		})
	}
}

const window = (element: Element): Window => element.ownerDocument.defaultView!

/**
 * Lets the browser lay out the given text like the content of the form control by inserting a temporary element with
 * the same styles at the same position, and renders its text into the SVG.
 */
function renderTextMirror(
	element: HTMLElement,
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly,
	text: string,
	{
		multiLine,
		center = false,
		placeholder = false,
		context,
	}: { multiLine: boolean; center?: boolean; placeholder?: boolean; context: TraversalContext }
): void {
	if (!text) {
		return
	}
	const document = element.ownerDocument
	const mirror = document.createElement('div')
	copyCssStyles(styles, mirror.style)
	Object.assign(mirror.style, {
		position: 'fixed',
		left: `${bounds.left}px`,
		top: `${bounds.top}px`,
		right: 'auto',
		bottom: 'auto',
		width: `${bounds.width}px`,
		height: `${bounds.height}px`,
		minWidth: '0',
		minHeight: '0',
		maxWidth: 'none',
		maxHeight: 'none',
		margin: '0',
		boxSizing: 'border-box',
		borderColor: 'transparent',
		background: 'transparent',
		boxShadow: 'none',
		transform: 'none',
		overflow: 'hidden',
		visibility: 'visible',
		opacity: '1',
		pointerEvents: 'none',
		userSelect: 'text',
	})
	if (multiLine) {
		mirror.style.display = 'block'
		mirror.style.whiteSpace = 'pre-wrap'
		mirror.style.overflowWrap = 'break-word'
	} else {
		// Single-line controls center their text vertically
		mirror.style.display = 'flex'
		mirror.style.alignItems = 'center'
		mirror.style.whiteSpace = 'pre'
		const textAlign = center ? 'center' : styles.textAlign
		mirror.style.justifyContent =
			textAlign === 'center'
				? 'center'
				: textAlign === 'right' || (textAlign === 'end' && styles.direction === 'ltr')
					? 'flex-end'
					: 'flex-start'
	}
	if (placeholder) {
		const placeholderStyles = window(element).getComputedStyle(element, '::placeholder')
		mirror.style.color = placeholderStyles.color
		mirror.style.setProperty('-webkit-text-fill-color', placeholderStyles.color)
		mirror.style.opacity = placeholderStyles.opacity
	}
	mirror.textContent = text
	document.body.append(mirror)
	try {
		if (multiLine) {
			mirror.scrollTop = element.scrollTop
		}
		for (const child of mirror.childNodes) {
			walkNode(child, context)
		}
	} finally {
		mirror.remove()
	}
}

function createCheckableControl(
	input: HTMLInputElement,
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly,
	context: TraversalContext
): SVGGElement {
	const accentColor = styles.accentColor && styles.accentColor !== 'auto' ? styles.accentColor : DEFAULT_ACCENT_COLOR
	const group = context.svgDocument.createElementNS(svgNamespace, 'g')
	group.dataset.formControl = input.type
	if (input.disabled) {
		group.setAttribute('opacity', '0.5')
	}
	const size = Math.min(bounds.width, bounds.height)
	const x = bounds.x + (bounds.width - size) / 2
	const y = bounds.y + (bounds.height - size) / 2
	const active = input.checked || (input.type === 'checkbox' && input.indeterminate)

	if (input.type === 'radio') {
		const outer = context.svgDocument.createElementNS(svgNamespace, 'circle')
		outer.setAttribute('cx', (x + size / 2).toString())
		outer.setAttribute('cy', (y + size / 2).toString())
		outer.setAttribute('r', (size / 2 - 0.5).toString())
		outer.setAttribute('fill', '#ffffff')
		outer.setAttribute('stroke', active ? accentColor : 'rgb(118, 118, 118)')
		outer.setAttribute('stroke-width', '1')
		group.append(outer)
		if (active) {
			const dot = context.svgDocument.createElementNS(svgNamespace, 'circle')
			dot.setAttribute('cx', (x + size / 2).toString())
			dot.setAttribute('cy', (y + size / 2).toString())
			dot.setAttribute('r', (size * 0.3).toString())
			dot.setAttribute('fill', accentColor)
			group.append(dot)
		}
		return group
	}

	const box = context.svgDocument.createElementNS(svgNamespace, 'rect')
	box.setAttribute('x', (x + 0.5).toString())
	box.setAttribute('y', (y + 0.5).toString())
	box.setAttribute('width', (size - 1).toString())
	box.setAttribute('height', (size - 1).toString())
	box.setAttribute('rx', (size / 6).toString())
	box.setAttribute('fill', active ? accentColor : '#ffffff')
	box.setAttribute('stroke', active ? accentColor : 'rgb(118, 118, 118)')
	box.setAttribute('stroke-width', '1')
	group.append(box)
	if (active) {
		const mark = context.svgDocument.createElementNS(svgNamespace, 'path')
		mark.setAttribute(
			'd',
			input.indeterminate
				? `M ${x + size * 0.25} ${y + size / 2} H ${x + size * 0.75}`
				: `M ${x + size * 0.22} ${y + size * 0.52} L ${x + size * 0.42} ${y + size * 0.72} L ${x + size * 0.78} ${
						y + size * 0.3
					}`
		)
		mark.setAttribute('fill', 'none')
		mark.setAttribute('stroke', '#ffffff')
		mark.setAttribute('stroke-width', (size / 7).toString())
		mark.setAttribute('stroke-linecap', 'round')
		mark.setAttribute('stroke-linejoin', 'round')
		group.append(mark)
	}
	return group
}

function createDropdownArrow(
	styles: CSSStyleDeclaration,
	bounds: DOMRectReadOnly,
	context: TraversalContext
): SVGPathElement {
	const size = Math.min(8, bounds.height / 3)
	const centerX = bounds.right - parseFloat(styles.borderRightWidth || '0') - 4 - size / 2 - 2
	const centerY = bounds.y + bounds.height / 2
	const arrow = context.svgDocument.createElementNS(svgNamespace, 'path')
	arrow.dataset.formControl = 'dropdown-arrow'
	arrow.setAttribute(
		'd',
		`M ${centerX - size / 2} ${centerY - size / 4} L ${centerX} ${centerY + size / 4} L ${centerX + size / 2} ${
			centerY - size / 4
		}`
	)
	arrow.setAttribute('fill', 'none')
	arrow.setAttribute('stroke', styles.color)
	arrow.setAttribute('stroke-width', '1.5')
	arrow.setAttribute('stroke-linecap', 'round')
	arrow.setAttribute('stroke-linejoin', 'round')
	return arrow
}
