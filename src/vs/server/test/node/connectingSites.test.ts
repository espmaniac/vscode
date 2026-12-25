/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';
import { ConnectingSites } from '../../node/connectingSites.js';

suite('Connecting sites', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	const host = '127.0.0.1:8000';

	test('only sites that were passed may connect, besides the page of the server and what is no page', () => {
		const sites = new ConnectingSites(['https://someone.github.io/editor/']);
		const origins = [undefined, 'vscode-file://vscode-app', 'http://127.0.0.1:8000', 'https://someone.github.io', 'https://other.github.io', 'http://someone.github.io', 'http://127.0.0.1:9000', 'null'];

		assert.deepStrictEqual({
			allowed: origins.filter(origin => sites.allowsWebSocket(origin, host)),
			readsResources: origins.filter(origin => origin && sites.matches(origin)),
			withoutSites: origins.filter(origin => new ConnectingSites().allowsWebSocket(origin, host)).length
		}, {
			allowed: [undefined, 'vscode-file://vscode-app', 'http://127.0.0.1:8000', 'https://someone.github.io'],
			readsResources: ['https://someone.github.io'],
			withoutSites: origins.length
		});
	});

	test('the link has the address and the token after the hash', () => {
		const sites = new ConnectingSites(['https://someone.github.io/editor/?ew=true']);

		assert.deepStrictEqual([...sites.getLinks(host, 'a b'), ...sites.getLinks(host, undefined)], [
			'https://someone.github.io/editor/?ew=true#connect=127.0.0.1%3A8000&tkn=a+b',
			'https://someone.github.io/editor/?ew=true#connect=127.0.0.1%3A8000'
		]);
	});

	test('takes only addresses of web pages', () => {
		assert.deepStrictEqual(['someone.github.io', 'file:///editor', '*'].filter(address => {
			try {
				return !!new ConnectingSites([address]);
			} catch {
				return false;
			}
		}), []);
	});
});
