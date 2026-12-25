/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// The service worker of the site. It keeps the files of the editor in the browser as long as the site has the same version:
// GitHub Pages lets browsers use them for ten minutes only, and then they ask for each one again.

/** What is used of `ServiceWorkerGlobalScope`, whose types do not go together with the ones of a page. */
interface IExtendableEvent extends Event {
	waitUntil(promise: Promise<unknown>): void;
}

interface IFetchEvent extends IExtendableEvent {
	readonly request: Request;
	respondWith(response: Promise<Response>): void;
}

interface IServiceWorker {
	readonly clients: { claim(): Promise<void> };
	skipWaiting(): Promise<void>;
	addEventListener(type: 'install' | 'activate', listener: (event: IExtendableEvent) => void): void;
	addEventListener(type: 'fetch', listener: (event: IFetchEvent) => void): void;
}

const worker = self as unknown as IServiceWorker;
const version = new URL(location.href).searchParams.get('version') ?? '';
const site = new URL('./', location.href);
const folders = ['out/', 'extensions/', 'node_modules/'].map(folder => new URL(folder, site).href);

// Other sites may be at the same origin
const cachePrefix = `editor ${site.pathname} `;
const cacheName = cachePrefix + version;

worker.addEventListener('install', event => event.waitUntil(worker.skipWaiting()));
worker.addEventListener('activate', event => event.waitUntil((async () => {
	for (const name of await caches.keys()) {
		if (name.startsWith(cachePrefix) && name !== cacheName) {
			await caches.delete(name);
		}
	}
	await worker.clients.claim();
})()));

worker.addEventListener('fetch', event => {
	const { method, url, headers } = event.request;
	if (method === 'GET' && !headers.has('range') && folders.some(folder => url.startsWith(folder))) {
		event.respondWith(getFile(url, event));
	}
});

/** The files that are being loaded, so that none is loaded twice at the same time. */
const loading = new Map<string, Promise<unknown>>();

async function getFile(url: string, event: IFetchEvent): Promise<Response> {
	const address = new URL(url);
	address.search = '';
	address.hash = '';
	const key = address.href;
	while (loading.has(key)) {
		await loading.get(key);
	}

	const { promise, resolve } = Promise.withResolvers<void>();
	loading.set(key, promise);
	const done = () => {
		loading.delete(key);
		resolve();
	};
	try {
		const cache = await caches.open(cacheName);
		const kept = await cache.match(key);
		if (kept) {
			done();
			return kept;
		}

		// An address of its own for each version, as caches on the way may still have the file of the last one
		address.searchParams.set('version', version);
		const response = await fetch(address);
		if (!response.ok || !response.body) {
			done();
			return response;
		}

		// Without the address of the response, which the browser would take for the one of the file. It is not compressed any more
		const headers = new Headers(response.headers);
		headers.delete('content-encoding');
		headers.delete('content-length');
		const file = new Response(response.body, { headers });
		event.waitUntil(cache.put(key, file.clone())
			.catch(() => { /* there is no space: it works without */ })
			.finally(done));
		return file;
	} catch (error) {
		done();
		throw error;
	}
}
