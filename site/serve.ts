/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Serves the site as static hosting does, below /editor/

import { createReadStream, existsSync, statSync } from 'fs';
import { createServer, type RequestListener, type Server } from 'http';
import { createServer as createSecureServer } from 'https';
import { extname, join, normalize, sep } from 'path';
import { SITE } from './paths.ts';

const TYPES: Record<string, string> = {
	'.css': 'text/css',
	'.html': 'text/html; charset=utf-8',
	'.ico': 'image/x-icon',
	'.js': 'text/javascript',
	'.json': 'application/json',
	'.mjs': 'text/javascript',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.ttf': 'font/ttf',
	'.txt': 'text/plain',
	'.wasm': 'application/wasm',
	'.woff2': 'font/woff2'
};

function findFile(url: string): string | undefined {
	const { pathname } = new URL(url, 'http://localhost');
	if (!pathname.startsWith('/editor/')) {
		return undefined;
	}

	const file = normalize(join(SITE, decodeURIComponent(pathname.slice('/editor'.length)), pathname.endsWith('/') ? 'index.html' : ''));
	return file.startsWith(SITE + sep) && existsSync(file) && statSync(file).isFile() ? file : undefined;
}

/** Only this computer can reach it. With a certificate, it is served over https. */
export function serveSite(port: number, certificate?: { readonly key: Buffer; readonly cert: Buffer }): Promise<Server> {
	const handle: RequestListener = (request, response) => {
		const file = findFile(request.url ?? '');
		if (!file) {
			response.writeHead(404).end('Not found');
			return;
		}
		response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' });
		createReadStream(file).pipe(response);
	};
	const server: Server = certificate ? createSecureServer(certificate, handle) : createServer(handle);
	return new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', () => resolve(server)));
}
