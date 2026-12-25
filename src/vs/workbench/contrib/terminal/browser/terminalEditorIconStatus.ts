/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { DisposableStore, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { IObservable, observableValue } from '../../../../base/common/observable.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { TerminalCapability } from '../../../../platform/terminal/common/capabilities/capabilities.js';
import { EditorIconStatus, EditorIconStatusExtension, IEditorIconStatusProvider, IEditorIconStatusRegistry } from '../../../browser/parts/editor/editorGroupIcon.js';
import { EditorInput } from '../../../common/editor/editorInput.js';
import { TerminalEditorInput } from './terminalEditorInput.js';

/**
 * Shows on the icon of a minimized terminal whether a command runs in it, and whether it succeeded once it is done.
 */
class TerminalEditorIconStatusProvider implements IEditorIconStatusProvider {

	track(editor: EditorInput, store: DisposableStore): IObservable<EditorIconStatus> | undefined {
		const capabilities = editor instanceof TerminalEditorInput ? editor.terminalInstance?.capabilities : undefined;
		if (!capabilities) {
			return undefined;
		}

		const status = observableValue<EditorIconStatus>('terminalEditorIconStatus', EditorIconStatus.None);
		const listeners = store.add(new MutableDisposable<DisposableStore>());
		const listen = () => {
			const detection = capabilities.get(TerminalCapability.CommandDetection);
			if (!detection) {
				listeners.clear();
				return;
			}

			const commandStore = listeners.value = new DisposableStore();
			if (detection.executingCommand) {
				status.set(EditorIconStatus.Working, undefined);
			}
			commandStore.add(detection.onCommandExecuted(() => status.set(EditorIconStatus.Working, undefined)));
			commandStore.add(detection.onCommandFinished(command => status.set(command.exitCode ? EditorIconStatus.Failed : EditorIconStatus.Done, undefined)));
		};
		store.add(capabilities.onDidChangeCapabilities(listen));
		listen();

		return status;
	}
}

Registry.as<IEditorIconStatusRegistry>(EditorIconStatusExtension).providers.push(new TerminalEditorIconStatusProvider());
