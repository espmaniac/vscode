/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ExtensionContext, l10n, TerminalProfile, TextDocument, window, workspace } from 'vscode';
import { startClangd } from './clangd';
import { Computer } from './computer';
import { ComputerFileSystem, SCHEME } from './fileSystem';
import { ComputerSearch } from './search';
import { ComputerTerminal } from './terminal';

export async function activate(context: ExtensionContext): Promise<void> {
	const computer = await Computer.find();
	if (!computer) {
		return;
	}

	const fileSystem = new ComputerFileSystem(computer);
	const search = new ComputerSearch(computer);
	context.subscriptions.push(
		fileSystem,
		workspace.registerFileSystemProvider(SCHEME, fileSystem, { isCaseSensitive: computer.info.platform === 'linux' }),
		workspace.registerFileSearchProvider(SCHEME, search),
		workspace.registerTextSearchProvider(SCHEME, search),
		window.registerTerminalProfileProvider('computer.shell', {
			provideTerminalProfile: () => new TerminalProfile({ name: computer.info.shell, pty: new ComputerTerminal(computer) })
		})
	);

	if (computer.info.clangd) {
		let isStarted = false;
		const start = ({ languageId, uri }: TextDocument) => {
			if (!isStarted && uri.scheme === SCHEME && ['c', 'cpp', 'objective-c', 'objective-cpp'].includes(languageId)) {
				isStarted = true;
				startClangd(computer).then(clangd => context.subscriptions.push(clangd), error => window.showWarningMessage(l10n.t("clangd did not start: {0}", String(error))));
			}
		};
		workspace.textDocuments.forEach(start);
		context.subscriptions.push(workspace.onDidOpenTextDocument(start));
	}
}
