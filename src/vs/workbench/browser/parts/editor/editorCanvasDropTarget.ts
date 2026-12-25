/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { DataTransfers } from '../../../../base/browser/dnd.js';
import { addDisposableListener, EventHelper, EventType, getWindow, isHTMLElement } from '../../../../base/browser/dom.js';
import { Direction } from '../../../../base/browser/ui/grid/grid.js';
import { Disposable, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { isMacintosh } from '../../../../base/common/platform.js';
import { CodeDataTransfers, containsDragType, Extensions as DragAndDropExtensions, IDragAndDropContributionRegistry, LocalSelectionTransfer } from '../../../../platform/dnd/browser/dnd.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { EditorInputCapabilities } from '../../../common/editor.js';
import { GroupDirection, IEditorGroup, IEditorGroupsService } from '../../../services/editor/common/editorGroupsService.js';
import { DraggedEditorGroupIdentifier, DraggedEditorIdentifier, ResourcesDropHandler } from '../../dnd.js';
import { CanvasDocks, IPagePosition } from '../canvas/canvasDocks.js';
import { IEditorGroupView } from './editor.js';
import type { EditorCanvas } from './editorCanvas.js';
import type { MainEditorPart } from './editorPart.js';

/**
 * Makes a window of what is dropped on the canvas beside the windows: files, such as from the explorer, or editors of
 * other windows.
 */
export class EditorCanvasDropTarget extends Disposable {

	private readonly editorTransfer = LocalSelectionTransfer.getInstance<DraggedEditorIdentifier>();
	private readonly groupTransfer = LocalSelectionTransfer.getInstance<DraggedEditorGroupIdentifier>();

	/** The places at the sides of the canvas, while editors are dragged over it. */
	private readonly docks = this._register(new MutableDisposable<CanvasDocks>());
	private dockSide: Direction | undefined;

	constructor(
		private readonly part: MainEditorPart,
		private readonly getCanvas: () => EditorCanvas | undefined,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@IEditorGroupsService private readonly editorGroupsService: IEditorGroupsService
	) {
		super();

		const element = part.element;
		for (const type of [EventType.DRAG_ENTER, EventType.DRAG_OVER]) {
			this._register(addDisposableListener(element, type, (e: DragEvent) => this.onDragOver(e)));
		}
		this._register(addDisposableListener(element, EventType.DRAG_LEAVE, (e: DragEvent) => {
			if (!isHTMLElement(e.relatedTarget) || !element.contains(e.relatedTarget)) {
				this.end();
			}
		}));
		this._register(addDisposableListener(getWindow(element), EventType.DRAG_END, () => this.end()));
		this._register(addDisposableListener(element, EventType.DROP, (e: DragEvent) => this.onDrop(e)));
	}

	private end(): void {
		if (this.docks.value) { // else something else is dragged, such as a view, which shows where it goes itself
			this.docks.clear();
			this.getCanvas()?.showDrop(undefined);
		}
	}

	private hasEditors(e: DragEvent): boolean {
		return this.editorTransfer.hasData(DraggedEditorIdentifier.prototype)
			|| this.groupTransfer.hasData(DraggedEditorGroupIdentifier.prototype)
			|| containsDragType(e, DataTransfers.FILES, CodeDataTransfers.FILES, DataTransfers.RESOURCES, CodeDataTransfers.EDITORS, ...Array.from(Registry.as<IDragAndDropContributionRegistry>(DragAndDropExtensions.DragAndDropContribution).getAll(), contribution => contribution.dataFormatKey));
	}

	private onDragOver(e: DragEvent): void {
		const canvas = this.getCanvas();
		if (!canvas || !isHTMLElement(e.target) || !canvas.isOnCanvas(e.target) || !this.hasEditors(e)) {
			this.end();
			return;
		}

		const docks = this.docks.value ??= canvas.createDocks(e, side => this.dockSide = side);
		const takes = !e.target.closest('.canvas-window:not(.backdrop), .canvas-minimap');
		const dock = takes ? docks.find(e) : undefined;
		docks.show(dock);
		canvas.showDrop(takes && !dock ? e : undefined);
		if (takes) {
			EventHelper.stop(e, true);
			if (e.dataTransfer) {
				e.dataTransfer.dropEffect = this.isCopy(e) || containsDragType(e, DataTransfers.FILES) ? 'copy' : 'move';
			}
		}
	}

	private isCopy(e: DragEvent): boolean {
		return isMacintosh ? e.altKey : e.ctrlKey;
	}

	private onDrop(e: DragEvent): void {
		const canvas = this.getCanvas();
		const takes = canvas && isHTMLElement(e.target) && canvas.isOnCanvas(e.target) && !e.target.closest('.canvas-window:not(.backdrop), .canvas-minimap') && this.hasEditors(e);
		this.dockSide = undefined;
		if (takes) {
			this.docks.value?.find(e)?.dock();
		}
		const side = this.dockSide as Direction | undefined;
		this.end();
		if (!takes) {
			return;
		}

		EventHelper.stop(e, true);
		const at = { clientX: e.clientX, clientY: e.clientY };

		const editors = this.editorTransfer.getData(DraggedEditorIdentifier.prototype);
		if (editors?.length) {
			this.editorTransfer.clearData(DraggedEditorIdentifier.prototype);

			// The only editor of a window, such as from the list of open editors: the window goes there
			const only = editors.length === 1 && !this.isCopy(e) ? this.part.getGroup(editors[0].identifier.groupId) : undefined;
			if (only?.count === 1) {
				this.moveGroup(only, at, side);
				return;
			}

			const target = this.addGroup(at, side);
			for (const { identifier: { editor, groupId } } of editors) {
				const source = this.editorGroupsService.getGroup(groupId);
				if (source && this.isCopy(e) && !editor.hasCapability(EditorInputCapabilities.Singleton)) {
					source.copyEditor(editor, target);
				} else {
					source?.moveEditor(editor, target);
				}
			}
			target.focus();
			return;
		}

		const groups = this.groupTransfer.getData(DraggedEditorGroupIdentifier.prototype);
		if (groups?.length) {
			this.groupTransfer.clearData(DraggedEditorGroupIdentifier.prototype);
			const own = this.part.getGroup(groups[0].identifier);
			if (own) {
				this.moveGroup(own, at, side);
				return;
			}

			const target = this.addGroup(at, side);
			this.editorGroupsService.mergeGroup(groups[0].identifier, target);
			target.focus();
			return;
		}

		const handler = this.instantiationService.createInstance(ResourcesDropHandler, { allowWorkspaceOpen: false });
		handler.handleDrop(e, getWindow(this.part.element), () => this.addGroup(at, side), group => group?.focus());
	}

	/**
	 * Moves a group, with its window or out of it, or from where it is docked.
	 */
	private moveGroup(group: IEditorGroupView, at: IPagePosition, side: Direction | undefined): void {
		if (side !== undefined) {
			this.part.dockGroup(group, side);
		} else {
			this.part.moveGroupToWindow(group, at);
		}
	}

	/**
	 * A group that shows in a window at a position in the page, or docked at a side of the canvas. The group that is empty
	 * already, if there is one, takes the place.
	 */
	private addGroup(at: IPagePosition, side: Direction | undefined): IEditorGroup {
		const group = this.part.groups.find(candidate => candidate.isEmpty) ?? this.part.addGroup(this.part.activeGroup, GroupDirection.RIGHT);
		if (side !== undefined) {
			this.getCanvas()?.placeDocked(group as IEditorGroupView, side);
		} else {
			this.getCanvas()?.placeAt(group as IEditorGroupView, at);
		}

		return group;
	}
}
