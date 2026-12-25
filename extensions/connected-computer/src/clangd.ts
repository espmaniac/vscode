/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable, Uri, workspace } from 'vscode';
import { LanguageClient } from 'vscode-languageclient/browser';
import { Computer } from './computer';
import { SCHEME } from './fileSystem';

/** Starts clangd on the computer, for suggestions, navigation and problems in C and C++. */
export async function startClangd(computer: Computer): Promise<Disposable> {
	// The compilers of PlatformIO tell where their headers are
	const command = ['clangd', `--query-driver=${computer.info.home}/.platformio/packages/*/bin/*`];
	const folder = workspace.workspaceFolders?.find(({ uri }) => uri.scheme === SCHEME)?.uri.path ?? computer.info.folder;
	const socket = computer.open('language-server', { command: JSON.stringify(command), folder });
	await new Promise((resolve, reject) => {
		socket.onopen = resolve;
		socket.onerror = reject;
	});

	// The client wants a worker, which a port can stand for
	const { port1, port2 } = new MessageChannel();
	port1.start();
	port2.onmessage = ({ data }) => socket.send(JSON.stringify(data));
	socket.onmessage = ({ data }) => port2.postMessage(JSON.parse(data));

	const client = new LanguageClient('clangd', 'clangd', port1 as unknown as Worker, {
		documentSelector: ['c', 'cpp', 'objective-c', 'objective-cpp'].map(language => ({ language, scheme: SCHEME })),
		uriConverters: {
			code2Protocol: uri => uri.with({ scheme: 'file' }).toString(),
			protocol2Code: value => Uri.parse(value).with({ scheme: SCHEME })
		}
	});
	await client.start();
	return new Disposable(() => {
		client.dispose();
		socket.close();
	});
}
