/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append } from '../../../../base/browser/dom.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Disposable, DisposableStore, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { autorun, derived, IObservable } from '../../../../base/common/observable.js';
import { localize } from '../../../../nls.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { EditorResourceAccessor, SideBySideEditor } from '../../../common/editor.js';
import { EditorInput } from '../../../common/editor/editorInput.js';
import { IResourceLabel, ResourceLabel } from '../../labels.js';
import { IEditorGroupView } from './editor.js';

/** What became of the work an editor does while its window is minimized, such as a command in a terminal. */
export const enum EditorIconStatus {
	None,
	Working,
	Done,
	Failed
}

export interface IEditorIconStatusProvider {
	/**
	 * Follows the work an editor does from now on, if it is one that this provider knows.
	 */
	track(editor: EditorInput, store: DisposableStore): IObservable<EditorIconStatus> | undefined;
}

export interface IEditorIconStatusRegistry {
	readonly providers: IEditorIconStatusProvider[];
}

export const EditorIconStatusExtension = 'workbench.contributions.editorIconStatus';

Registry.add(EditorIconStatusExtension, { providers: [] } satisfies IEditorIconStatusRegistry);

/**
 * The icon of a minimized editor group: of its active editor, with how many others it has, whether something is unsaved,
 * and what became of the work in it.
 */
export class EditorGroupIcon extends Disposable {

	private readonly label: IResourceLabel;
	private readonly count: HTMLElement;
	private readonly status: HTMLElement;
	private readonly tracked = this._register(new MutableDisposable<DisposableStore>());
	private trackedEditors: readonly EditorInput[] = [];

	constructor(
		private readonly container: HTMLElement,
		private readonly group: IEditorGroupView,
		@IInstantiationService instantiationService: IInstantiationService
	) {
		super();

		this.label = this._register(instantiationService.createInstance(ResourceLabel, append(container, $('.canvas-icon-label.show-file-icons')), {})).element;
		this.count = append(container, $('.canvas-icon-count'));
		this.status = append(container, $('.canvas-icon-status'));

		const scheduler = this._register(new RunOnceScheduler(() => this.render(), 0));
		this._register(group.onDidModelChange(() => scheduler.schedule()));
		this.render();
	}

	private render(): void {
		const editor = this.group.activeEditor;
		if (!editor) {
			return;
		}

		const others = this.group.count - 1;
		this.label.setResource({
			resource: EditorResourceAccessor.getOriginalUri(editor, { supportSideBySide: SideBySideEditor.BOTH }),
			name: editor.getName()
		}, {
			title: editor.getTitle(),
			icon: editor.getIcon(),
			extraClasses: editor.getLabelExtraClasses(),
			italic: !this.group.isPinned(editor)
		});
		this.count.textContent = others > 0 ? `+${others}` : '';
		this.container.classList.toggle('dirty', this.group.editors.some(candidate => candidate.isDirty() && !candidate.isSaving()));
		this.container.setAttribute('aria-label', others > 0
			? localize('canvasIcon.several', "{0} and {1} more, minimized", editor.getName(), others)
			: localize('canvasIcon', "{0}, minimized", editor.getName()));

		this.trackStatus();
	}

	private trackStatus(): void {
		const editors = this.group.editors;
		if (editors.length === this.trackedEditors.length && editors.every((editor, index) => editor === this.trackedEditors[index])) {
			return;
		}

		this.trackedEditors = [...editors];
		const store = this.tracked.value = new DisposableStore();
		const { providers } = Registry.as<IEditorIconStatusRegistry>(EditorIconStatusExtension);
		const statuses = editors.flatMap(editor => providers.map(provider => provider.track(editor, store))).filter(status => !!status);

		// What went wrong is more important than what still runs, and that than what is done
		const status = derived(reader => {
			const all = statuses.map(status => status.read(reader));
			return [EditorIconStatus.Failed, EditorIconStatus.Working, EditorIconStatus.Done].find(candidate => all.includes(candidate)) ?? EditorIconStatus.None;
		});
		store.add(autorun(reader => {
			const value = status.read(reader);
			this.status.classList.toggle('working', value === EditorIconStatus.Working);
			this.status.classList.toggle('done', value === EditorIconStatus.Done);
			this.status.classList.toggle('failed', value === EditorIconStatus.Failed);
		}));
	}
}
