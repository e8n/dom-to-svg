# DOM to SVG

[![CI status](https://github.com/demartinomarco/dom-to-svg/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/demartinomarco/dom-to-svg/actions)
![license: MIT](https://img.shields.io/npm/l/dom-to-svg)

Library to convert a given HTML DOM node into an accessible SVG "screenshot".

This is a maintained fork of [felixfbecker/dom-to-svg](https://github.com/felixfbecker/dom-to-svg), which is no longer
updated. It fixes many rendering bugs and adds support for more CSS features (see [Features](#features)).

## Installation

The fork is not published to npm. Install a [release](https://github.com/demartinomarco/dom-to-svg/releases) from
GitHub, which builds it on install:

```sh
npm install github:demartinomarco/dom-to-svg#v0.13.0
```

## Demo 📸

Try out the [SVG Screenshots extension](https://github.com/demartinomarco/svg-screenshots) for Chrome and Firefox,
which uses this library to allow you to take SVG screenshots of any webpage.

## Usage

```js
import { documentToSVG, elementToSVG, inlineResources, formatXML } from 'dom-to-svg'

// Capture the whole document
const svgDocument = documentToSVG(document)

// Capture specific element
const svgDocument = elementToSVG(document.querySelector('#my-element'))

// Inline external resources (fonts, images, etc) as data: URIs
await inlineResources(svgDocument.documentElement)

// Get SVG string
const svgString = new XMLSerializer().serializeToString(svgDocument)
```

The output can be used as-is as valid SVG or easily passed to other packages to pretty-print or compress.

## Features

- Does NOT rely on `<foreignObject>` - SVGs will work in design tools like Illustrator, Figma etc.
- Maintains DOM accessibility tree by annotating SVG with correct ARIA attributes.
- Maintains interactive links.
- Maintains text to allow copying to clipboard.
- Can inline external resources like images, fonts, etc to make SVG self-contained.
- Maintains CSS stacking order of elements.
- Outputs debug attributes on SVG to trace elements back to their DOM nodes.
- Renders borders (also dashed, dotted and with per-corner radii), backgrounds (images and gradients with position,
  size, repeat and clip), box and text shadows, CSS transforms, CSS masks and filters.
- Renders list markers, form controls, images with `object-fit`, canvas and video content, shadow DOM and same-origin
  iframes.
- Positions text at its baseline without `dominant-baseline`, which many editors don't support.

## Caveats

- Designed to run in the browser. Using JSDOM on the server will likely not work, but it can easily run inside Puppeteer.
- Cross-origin iframes and closed shadow roots can't be accessed (except in Firefox extension content scripts). Fonts of
  cross-origin stylesheets are only embedded by `inlineResources()` if CORS allows it, or in browser extensions with
  host permissions.
- `backdrop-filter`, SVG filters referenced with `url()` and animations are not supported.

## Development

```sh
npm install
npx playwright install chromium firefox
npm test
```

Tests render fixture pages from `test/fixtures` in Chromium and Firefox, convert them to SVG and compare the rendered
SVG with a screenshot of the page.
