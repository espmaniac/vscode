/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { Logger } from '../logging';

/**
 * The lib files of TypeScript, loaded with a single request. Without them, the server reads each with synchronous requests, one
 * after the other.
 */
export class BundledFiles {

	/**
	 * @param url Where the build puts the files, see `esbuild.browser.mts`.
	 * @returns Nothing if they cannot be loaded. The server reads the files one by one then.
	 */
	static async load(url: string, logger: Logger): Promise<BundledFiles | undefined> {
		try {
			const response = await fetch(url);
			if (!response.ok) {
				throw new Error(`${response.status} ${response.statusText}`);
			}
			return new BundledFiles(await response.json());
		} catch (error) {
			logger.tsLogger.info(`Could not load ${url}: ${error}`);
			return undefined;
		}
	}

	private readonly files: ReadonlyMap<string, string>;

	constructor(files: Readonly<Record<string, string>>) {
		this.files = new Map(Object.entries(files));
	}

	/**
	 * Whether it is known without a request if there is a file at `path`: next to the server are only the lib files, such as
	 * `/lib.dom.d.ts`, while folders have the translations.
	 */
	decidesOn(path: string): boolean {
		return path.lastIndexOf('/') === 0;
	}

	read(path: string): string | undefined {
		return this.files.get(path.slice(1));
	}
}
