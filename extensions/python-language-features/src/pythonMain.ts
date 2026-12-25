/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { env, ExtensionContext, Uri } from 'vscode';
import { LanguageClient, LanguageClientOptions } from 'vscode-languageclient/browser';

/** The server asks for another worker, which finds the problems in files while it answers requests itself. */
interface INewWorkerMessage {
	readonly type: 'browser/newWorker';
	readonly initialData: unknown;
	readonly port: MessagePort;
}

/** What the server would ask the user for. It cannot see packages, so that it does not tell that they are missing. */
const analysisSettings = {
	typeCheckingMode: 'off',
	diagnosticMode: 'openFilesOnly',
	autoImportCompletions: true,
	diagnosticSeverityOverrides: {
		reportMissingImports: 'none',
		reportMissingModuleSource: 'none',
		reportUndefinedVariable: 'warning'
	},
	inlayHints: {
		variableTypes: false,
		callArgumentNames: false,
		callArgumentNamesMatching: false,
		functionReturnTypes: false,
		genericTypes: false
	}
};

export async function activate(context: ExtensionContext): Promise<void> {
	if (env.remoteName) {
		return; // Python is there, with its packages
	}

	const serverUri = Uri.joinPath(context.extensionUri, 'dist/browser/pyright.worker.js').toString();
	const workers: Worker[] = [];
	const startWorker = () => {
		const worker = new Worker(serverUri);
		workers.push(worker);
		return worker;
	};
	context.subscriptions.push({ dispose: () => workers.forEach(worker => worker.terminate()) });

	const server = startWorker();
	server.addEventListener('message', event => {
		const message = event.data as INewWorkerMessage | undefined;
		if (message?.type === 'browser/newWorker') {
			event.stopImmediatePropagation(); // it is not for the client
			const { initialData, port } = message;
			startWorker().postMessage({ type: 'browser/boot', mode: 'background', initialData, port }, [port]);
		}
	});
	server.postMessage({ type: 'browser/boot', mode: 'foreground' });

	const clientOptions: LanguageClientOptions = {
		documentSelector: [{ language: 'python' }],
		initializationOptions: { files: {} }, // besides the standard library
		middleware: {
			workspace: {
				configuration: ({ items }) => items.map(({ section }) => section === 'basedpyright' ? { analysis: analysisSettings } : {})
			}
		}
	};
	const client = new LanguageClient('python', 'Python', server, clientOptions);
	client.registerFeature({
		// The server does not answer requests for problems in the browser. It sends them by itself to clients that cannot ask
		fillClientCapabilities: capabilities => {
			delete capabilities.textDocument?.diagnostic;
			delete capabilities.workspace?.diagnostics;
		},
		initialize: () => { },
		getState: () => ({ kind: 'static' }),
		clear: () => { }
	});
	context.subscriptions.push(client);
	await client.start();
}
