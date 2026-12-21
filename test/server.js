// Serves test/fixtures on :8085 and a fresh IIFE bundle of src/ at /dom-to-svg.js.
// :8086 serves the same fixtures, to test cross-origin resources.
// Query parameters: ?cors adds CORS headers, ?octet-stream serves the file as application/octet-stream.
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'

import * as esbuild from 'esbuild'

const root = path.dirname(new URL(import.meta.url).pathname)
const types = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ttf': 'font/ttf',
	'.woff2': 'font/woff2',
}

const handler = async (request, response) => {
	const { pathname, searchParams } = new URL(request.url, 'http://localhost')
	try {
		if (pathname === '/dom-to-svg.js') {
			const result = await esbuild.build({
				entryPoints: [path.join(root, '../src/index.ts')],
				bundle: true,
				format: 'iife',
				globalName: 'domToSvg',
				write: false,
			})
			response.writeHead(200, { 'content-type': types['.js'] })
			response.end(result.outputFiles[0].text)
			return
		}
		const file = path.join(root, path.normalize(pathname))
		if (!file.startsWith(path.join(root, 'fixtures'))) {
			throw new Error('outside of fixtures')
		}
		const body = await readFile(file)
		const headers = {
			'content-type': searchParams.has('octet-stream')
				? 'application/octet-stream'
				: (types[path.extname(file)] ?? 'application/octet-stream'),
		}
		if (searchParams.has('cors')) {
			headers['access-control-allow-origin'] = '*'
		}
		response.writeHead(200, headers)
		response.end(body)
	} catch (error) {
		response.writeHead(404).end(String(error))
	}
}

http.createServer(handler).listen(8085, '127.0.0.1')
http.createServer(handler).listen(8086, '127.0.0.1')
