/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, EventHelper } from '../../../../base/browser/dom.js';
import { Direction } from '../../../../base/browser/ui/grid/grid.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { Emitter, Event } from '../../../../base/common/event.js';
import { Disposable, DisposableMap, DisposableStore, toDisposable } from '../../../../base/common/lifecycle.js';
import { onUnexpectedError } from '../../../../base/common/errors.js';
import { localize } from '../../../../nls.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IProgressIndicator } from '../../../../platform/progress/common/progress.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { IPaneComposite } from '../../../common/panecomposite.js';
import { Extensions as ViewExtensions, IViewContainersRegistry, IViewDescriptorService, ViewContainer, ViewContainerLocation } from '../../../common/views.js';
import { IEditorGroupsService } from '../../../services/editor/common/editorGroupsService.js';
import { IExtensionService } from '../../../services/extensions/common/extensions.js';
import { IWorkbenchLayoutService, Parts, Position, SINGLE_WINDOW_PARTS } from '../../../services/layout/browser/layoutService.js';
import { ILifecycleService, LifecyclePhase } from '../../../services/lifecycle/common/lifecycle.js';
import { IPinnedViewContainerState } from '../../../services/panecomposite/browser/panecomposite.js';
import { CompositeDragAndDropObserver, toggleDropEffect } from '../../dnd.js';
import { Extensions, PaneCompositeDescriptor, PaneCompositeRegistry } from '../../panecomposite.js';
import { MainEditorPart } from '../editor/editorPart.js';
import { IPaneCompositePart } from '../paneCompositePart.js';
import { Canvas, ICanvasWindowState } from './canvas.js';
import { getSideOf, ICanvasDock, IPageRect } from './canvasDocks.js';
import { CANVAS_GRID, ICanvasCamera, ICanvasSize } from './canvasModel.js';
import { ToolWindow } from './toolWindow.js';

interface IToolWindowState {
	readonly id: string;
	readonly open: boolean;
	readonly window: ICanvasWindowState;
}

interface IToolWindowsState {
	readonly camera: ICanvasCamera;
	readonly windows: readonly IToolWindowState[];
}

/** How large the window of a tool opens at first: wide if its views are made for below the editors, else high. */
const WIDE_WINDOW: ICanvasSize = { width: CANVAS_GRID * 30, height: CANVAS_GRID * 14 };
const HIGH_WINDOW: ICanvasSize = { width: CANVAS_GRID * 18, height: CANVAS_GRID * 24 };

/** How deep a part of the workbench gets, as far as is known before it shows, in pixels. */
const HIDDEN_PART_SIZE = 300;

/**
 * The view containers on the canvas, each in a window of its own. Unlike in the other parts, several show at once.
 */
export class ToolWindowsPart extends Disposable implements IPaneCompositePart {

	private static readonly STATE_KEY = 'workbench.canvas.toolWindows';

	/** The windows are in no part of their own: this is the one that they are in without a canvas. */
	readonly partId: SINGLE_WINDOW_PARTS = Parts.PANEL_PART;
	readonly registryId = Extensions.Canvas;

	// The windows are views of the canvas themselves; the part is not one of the workbench grid
	readonly element = $('.tool-windows');
	readonly minimumWidth = 0;
	readonly maximumWidth = Number.POSITIVE_INFINITY;
	readonly minimumHeight = 0;
	readonly maximumHeight = Number.POSITIVE_INFINITY;
	readonly onDidChange = Event.None;
	layout(): void { }

	private readonly _onDidPaneCompositeOpen = this._register(new Emitter<IPaneComposite>());
	readonly onDidPaneCompositeOpen = this._onDidPaneCompositeOpen.event;

	private readonly _onDidPaneCompositeClose = this._register(new Emitter<IPaneComposite>());
	readonly onDidPaneCompositeClose = this._onDidPaneCompositeClose.event;

	readonly onDidChangePinnedViewContainers = Event.None;

	private readonly registry = Registry.as<PaneCompositeRegistry>(Extensions.Canvas);
	private readonly windows = new Map<string, ToolWindow>();
	private readonly windowDisposables = this._register(new DisposableMap<string>());

	/** Where windows were, for those that are closed or that open later, such as of an extension. */
	private readonly states = new Map<string, IToolWindowState>();
	private lastActive: string | undefined;

	constructor(
		private readonly openDocked: (id: string, location: ViewContainerLocation) => Promise<unknown>,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@IViewDescriptorService private readonly viewDescriptorService: IViewDescriptorService,
		@IEditorGroupsService private readonly editorGroupsService: IEditorGroupsService,
		@IExtensionService private readonly extensionService: IExtensionService,
		@IStorageService private readonly storageService: IStorageService,
		@IWorkbenchLayoutService private readonly layoutService: IWorkbenchLayoutService,
		@ILifecycleService lifecycleService: ILifecycleService
	) {
		super();

		this._register(this.registry.onDidDeregister(descriptor => this.removeWindow(descriptor.id)));
		this._register(this.storageService.onWillSaveState(() => this.saveState()));
		lifecycleService.when(LifecyclePhase.Restored).then(() => this.restoreState()).catch(onUnexpectedError);
	}

	private get canvas(): Canvas | undefined {
		const { mainPart } = this.editorGroupsService;
		return mainPart instanceof MainEditorPart ? mainPart.surface : undefined;
	}

	//#region State

	private restoreState(): void {
		const canvas = this.canvas;
		if (!canvas || this._store.isDisposed) {
			return;
		}

		this.registerDropTarget(canvas);

		const raw = this.storageService.get(ToolWindowsPart.STATE_KEY, StorageScope.WORKSPACE);
		if (!raw) {
			return;
		}

		let state: IToolWindowsState;
		try {
			state = JSON.parse(raw);
		} catch (error) {
			onUnexpectedError(error);
			return;
		}

		if (!canvas.views.length) {
			canvas.showCamera(state.camera);
		}
		for (const window of state.windows) {
			if (this.states.has(window.id)) {
				continue; // opened meanwhile
			}
			this.states.set(window.id, window);
			if (window.open) {
				canvas.withoutReveal(() => this.openPaneComposite(window.id)).catch(onUnexpectedError);
			}
		}
	}

	private saveState(): void {
		const canvas = this.canvas;
		if (!canvas) {
			return;
		}

		for (const id of this.windows.keys()) {
			this.keepState(id);
		}
		if (this.states.size) {
			const state: IToolWindowsState = { camera: canvas.camera, windows: Array.from(this.states.values()) };
			this.storageService.store(ToolWindowsPart.STATE_KEY, JSON.stringify(state), StorageScope.WORKSPACE, StorageTarget.MACHINE);
		} else {
			this.storageService.remove(ToolWindowsPart.STATE_KEY, StorageScope.WORKSPACE);
		}
	}

	private keepState(id: string): void {
		const window = this.windows.get(id);
		const state = window && this.canvas?.getState(window);
		if (state) {
			this.states.set(id, { id, open: true, window: state });
		}
	}

	//#endregion

	//#region Windows

	async openPaneComposite(id: string | undefined, focus?: boolean): Promise<IPaneComposite | undefined> {
		id ??= this.lastActive;
		if (!id) {
			return undefined;
		}

		if (!this.registry.getPaneComposite(id)) {
			await this.extensionService.whenInstalledExtensionsRegistered(); // it may be the one of an extension
		}

		const canvas = this.canvas;
		const descriptor = this.registry.getPaneComposite(id);
		const container = this.viewDescriptorService.getViewContainerById(id);
		if (!canvas || !descriptor || !container) {
			return undefined;
		}

		const window = this.windows.get(id) ?? this.createWindow(canvas, descriptor, container);
		const wasPlaced = canvas.isPlaced(window);
		if (!wasPlaced) {
			this.place(canvas, window, container);
		}
		if (focus || !wasPlaced) {
			canvas.reveal(window);
		} else {
			// It shows, but the user did not ask to go there: the camera follows once it gets the focus
			canvas.restore(window);
			canvas.raise(window);
		}
		if (!canvas.isMinimized(window)) {
			window.setVisible(true);
		}
		this.lastActive = id;
		if (focus) {
			window.focus();
		}

		return window.composite;
	}

	private place(canvas: Canvas, window: ToolWindow, container: ViewContainer): void {
		const state = this.states.get(container.id);
		if (state) {
			// A closed window opens as a window, also if it was minimized when it was closed
			canvas.place(window, state.window.rect, state.open && state.window.order || undefined, state.open ? state.window.icon : undefined);
			return;
		}

		const size = this.getInitialSize(container);
		canvas.placeBeside(window, canvas.topView, size === WIDE_WINDOW ? Direction.Down : Direction.Right, size);
	}

	private getInitialSize(container: ViewContainer | null): ICanvasSize {
		return container && Registry.as<IViewContainersRegistry>(ViewExtensions.ViewContainersRegistry).getViewContainerLocation(container) === ViewContainerLocation.Panel ? WIDE_WINDOW : HIGH_WINDOW;
	}

	private createWindow(canvas: Canvas, descriptor: PaneCompositeDescriptor, container: ViewContainer): ToolWindow {
		const { id } = descriptor;
		const store = new DisposableStore();
		this.windowDisposables.set(id, store);
		const window: ToolWindow = store.add(this.instantiationService.createInstance(ToolWindow, descriptor, {
			container,
			hide: () => this.hidePaneComposite(id),
			minimize: () => {
				canvas.minimize(window);
				this.focusEditor();
			},
			restore: () => this.openPaneComposite(id, true),
			isMinimized: () => canvas.isMinimized(window),
			dock: location => this.dock(container, location),
			getDock: side => this.getDock(container, side),
			getDockIn: location => this.getDockIn(container, location)
		}));
		this.windows.set(id, window);
		canvas.add(window);
		store.add(toDisposable(() => {
			this.windows.delete(id);
			canvas.remove(window);
		}));
		store.add(window.onDidChangeVisibility(visible => (visible ? this._onDidPaneCompositeOpen : this._onDidPaneCompositeClose).fire(window.composite)));
		store.add(window.composite.onDidFocus(() => {
			this.lastActive = id;
			canvas.reveal(window);
		}));

		return window;
	}

	/** Once the view container left the canvas, or the workbench. */
	private removeWindow(id: string): void {
		const window = this.windows.get(id);
		if (window) {
			this.keepState(id);
			window.setVisible(false);
			this.windowDisposables.deleteAndDispose(id);
		}
		if (this.lastActive === id) {
			this.lastActive = undefined;
		}
	}

	hidePaneComposite(id: string): void {
		const window = this.windows.get(id);
		const canvas = this.canvas;
		if (!window || !canvas?.isPlaced(window)) {
			return;
		}

		const state = canvas.getState(window);
		if (state) {
			this.states.set(id, { id, open: false, window: state });
		}
		const hadFocus = window.hasFocus;
		canvas.hide(window);
		window.setVisible(false);
		if (hadFocus) {
			this.focusEditor();
		}
	}

	private focusEditor(): void {
		this.canvas?.withoutReveal(() => this.editorGroupsService.mainPart.activeGroup.focus());
	}

	private dock(container: ViewContainer, location: ViewContainerLocation): void {
		const move = () => {
			this.viewDescriptorService.moveViewContainerToLocation(container, location, undefined, 'canvas');
			this.openDocked(container.id, location).catch(onUnexpectedError);
		};
		if (this.canvas) {
			this.canvas.withoutShift(move);
		} else {
			move();
		}
	}

	/** The part of the workbench at a side of the canvas, as the user arranged them. */
	private getDock(container: ViewContainer, side: Direction): ICanvasDock | undefined {
		const sideBarSide = this.layoutService.getSideBarPosition() === Position.LEFT ? Direction.Left : Direction.Right;
		if (side === Direction.Left || side === Direction.Right) {
			return this.getDockIn(container, side === sideBarSide ? ViewContainerLocation.Sidebar : ViewContainerLocation.AuxiliaryBar);
		}

		const panelPosition = this.layoutService.getPanelPosition();
		return panelPosition === (side === Direction.Up ? Position.TOP : Position.BOTTOM) ? this.getDockIn(container, ViewContainerLocation.Panel) : undefined;
	}

	private getDockIn(container: ViewContainer, location: ViewContainerLocation): ICanvasDock {
		const label = location === ViewContainerLocation.Sidebar ? localize('dock.sideBar', "Primary Side Bar") : location === ViewContainerLocation.Panel ? localize('dock.panel', "Panel") : localize('dock.auxiliaryBar', "Secondary Side Bar");
		const partId = location === ViewContainerLocation.Sidebar ? Parts.SIDEBAR_PART : location === ViewContainerLocation.Panel ? Parts.PANEL_PART : Parts.AUXILIARYBAR_PART;
		return { area: this.getPartArea(partId), label, dock: () => this.dock(container, location) };
	}

	/** What a part takes, or once it shows, will take of the canvas. */
	private getPartArea(partId: SINGLE_WINDOW_PARTS): IPageRect {
		const element = this.layoutService.isVisible(partId) ? this.layoutService.getContainer(mainWindow, partId) : undefined;
		if (element || !this.canvas) {
			return (element ?? this.layoutService.mainContainer).getBoundingClientRect();
		}

		const { area } = this.canvas;
		const position = partId === Parts.PANEL_PART ? this.layoutService.getPanelPosition() : (partId === Parts.SIDEBAR_PART) === (this.layoutService.getSideBarPosition() === Position.LEFT) ? Position.LEFT : Position.RIGHT;
		switch (position) {
			case Position.LEFT: return getSideOf(area, Direction.Left, Math.min(HIDDEN_PART_SIZE, area.width / 2));
			case Position.RIGHT: return getSideOf(area, Direction.Right, Math.min(HIDDEN_PART_SIZE, area.width / 2));
			case Position.TOP: return getSideOf(area, Direction.Up, Math.min(HIDDEN_PART_SIZE, area.height / 2));
			case Position.BOTTOM: return getSideOf(area, Direction.Down, Math.min(HIDDEN_PART_SIZE, area.height / 2));
		}
	}

	/**
	 * Shows the window of a view container, or hides it if it is the one in front already.
	 */
	async togglePaneComposite(id: string, focus: boolean): Promise<void> {
		const window = this.windows.get(id);
		if (window && this.canvas?.isInFront(window)) {
			this.hidePaneComposite(id);
		} else {
			await this.openPaneComposite(id, focus);
		}
	}

	/**
	 * Takes view containers, and views, that are dragged out of the other parts.
	 */
	private registerDropTarget(canvas: Canvas): void {
		const takes = (id: string, type: 'view' | 'composite') => {
			const container = type === 'composite' ? this.viewDescriptorService.getViewContainerById(id) : this.viewDescriptorService.getViewContainerByViewId(id);
			return !!container && (type === 'composite' ? this.viewDescriptorService.getViewContainerLocation(container) !== ViewContainerLocation.Canvas : !!this.viewDescriptorService.getViewDescriptorById(id)?.canMoveView);
		};
		this._register(CompositeDragAndDropObserver.INSTANCE.registerTarget(canvas.element, {
			onDragOver: ({ eventData, dragAndDropData }) => {
				const { id, type } = dragAndDropData.getData();
				const isTaken = takes(id, type);
				toggleDropEffect(eventData.dataTransfer, 'move', isTaken);
				canvas.showDrop(isTaken ? eventData : undefined, this.getInitialSize(this.viewDescriptorService.getViewContainerById(id) ?? this.viewDescriptorService.getViewContainerByViewId(id)));
			},
			onDragLeave: () => canvas.showDrop(undefined, HIGH_WINDOW),
			onDragEnd: () => canvas.showDrop(undefined, HIGH_WINDOW),
			onDrop: ({ eventData, dragAndDropData }) => {
				const { id, type } = dragAndDropData.getData();
				if (!takes(id, type)) {
					return;
				}

				EventHelper.stop(eventData, true);
				canvas.showDrop(undefined, HIGH_WINDOW);
				let container = this.viewDescriptorService.getViewContainerById(id);
				canvas.withoutReveal(() => canvas.withoutShift(() => {
					if (type === 'view') {
						this.viewDescriptorService.moveViewToLocation(this.viewDescriptorService.getViewDescriptorById(id)!, ViewContainerLocation.Canvas, 'dnd');
						container = this.viewDescriptorService.getViewContainerByViewId(id);
					} else if (container) {
						this.viewDescriptorService.moveViewContainerToLocation(container, ViewContainerLocation.Canvas, undefined, 'dnd');
					}
				}));
				if (container) {
					// Where it is dropped, not where it was
					this.states.set(container.id, { id: container.id, open: true, window: { rect: canvas.getDropRect(eventData, this.getInitialSize(container)), order: 0 } });
					this.openPaneComposite(container.id, true).catch(onUnexpectedError);
				}
			}
		}));
	}

	//#endregion

	//#region Pane Composite Part

	/** The composite of a window that shows, rather than being closed or minimized. */
	getVisiblePaneComposite(id: string): IPaneComposite | undefined {
		const window = this.windows.get(id);
		return window?.isVisible ? window.composite : undefined;
	}

	getActivePaneComposite(): IPaneComposite | undefined {
		return (this.lastActive && this.getVisiblePaneComposite(this.lastActive)) || Array.from(this.windows.values()).find(window => window.isVisible)?.composite;
	}

	hideActivePaneComposite(): void {
		const active = this.getActivePaneComposite();
		if (active) {
			this.hidePaneComposite(active.getId());
		}
	}

	getPaneComposite(id: string): PaneCompositeDescriptor | undefined { return this.registry.getPaneComposite(id); }
	getPaneComposites(): PaneCompositeDescriptor[] { return this.registry.getPaneComposites().sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); }
	getPaneCompositeIds(): string[] { return this.getPaneComposites().map(({ id }) => id); }
	getPinnedPaneCompositeIds(): string[] { return this.getPaneCompositeIds(); }
	getVisiblePaneCompositeIds(): string[] { return this.getPaneCompositeIds().filter(id => this.getVisiblePaneComposite(id)); }
	getProgressIndicator(id: string): IProgressIndicator | undefined { return this.windows.get(id)?.progress; }
	getLastActivePaneCompositeId(): string { return this.lastActive ?? ''; }
	getPinnedViewContainers(): IPinnedViewContainerState[] { return []; }
	setWindowPinnedViewContainers(): void { /* there is no bar to pin them to */ }

	//#endregion
}
