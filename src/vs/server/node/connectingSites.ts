/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { connectionTokenQueryName, Schemas, VSCODE_AUTHORITY } from '../../base/common/network.js';

const NATIVE_WORKBENCH_ORIGIN = `${Schemas.vscodeFileResource}://${VSCODE_AUTHORITY}`;

/**
 * The web sites with an editor that may connect to the server, which are elsewhere than the server itself: static pages that
 * the user opens in the browser, to work with the files and the terminals of the computer that the server runs on.
 */
export class ConnectingSites {

	private readonly sites: readonly URL[];

	/**
	 * @param addresses What the user passes. Throws if one is not the address of a web page.
	 */
	constructor(addresses: readonly string[] = []) {
		this.sites = addresses.map(address => {
			const url = URL.canParse(address) ? new URL(address) : undefined;
			if (url?.protocol !== 'https:' && url?.protocol !== 'http:') {
				throw new Error(`Not the address of a web page: ${address}`);
			}

			return url;
		});
	}

	/** Whether `origin` is the one of a site that may connect. */
	matches(origin: string): boolean {
		return this.sites.some(site => site.origin === origin);
	}

	/**
	 * Whether a web socket may be opened. Browsers let any page open one, and tell which page it is. As soon as there are
	 * sites that may connect, others may not, besides the page of the server itself and what is not a page.
	 */
	allowsWebSocket(origin: string | undefined, host: string | undefined): boolean {
		if (!this.sites.length || !origin || origin === NATIVE_WORKBENCH_ORIGIN || this.matches(origin)) {
			return true;
		}

		return !!host && URL.canParse(origin) && new URL(origin).host === host;
	}

	/**
	 * The links that connect the sites to the server. What is after the hash stays in the browser: the server of the site
	 * does not get to see the token.
	 */
	getLinks(address: string, connectionToken: string | undefined): string[] {
		return this.sites.map(site => {
			const link = new URL(site);
			link.hash = new URLSearchParams({ connect: address, ...(connectionToken ? { [connectionTokenQueryName]: connectionToken } : undefined) }).toString();
			return link.toString();
		});
	}
}
