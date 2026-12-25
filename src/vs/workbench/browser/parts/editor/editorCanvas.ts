/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, EventHelper, EventType, getWindow, isHTMLElement } from '../../../../base/browser/dom.js';
import { StandardMouseEvent } from '../../../../base/browser/mouseEvent.js';
import { Direction, GridBranchNode, GridNode, IGridStyles, isGridBranchNode, ISerializableView, ISerializedBranchNode, ISerializedGrid, ISerializedLeafNode, ISerializedNode, IViewSize, LayoutPriority, Orientation, orthogonal, SerializableGrid, Sizing } from '../../../../base/browser/ui/grid/grid.js';
import { IBoundarySashes } from '../../../../base/browser/ui/sash/sash.js';
import { IAction, Separator, SubmenuAction, toAction } from '../../../../base/common/actions.js';
import { Emitter, Event } from '../../../../base/common/event.js';
import { combinedDisposable, Disposable, DisposableMap, IDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { EditorGroupDockedContext } from '../../../common/contextkeys.js';
import { GroupModelChangeKind } from '../../../common/editor.js';
import { Canvas, CanvasDrag, ICanvasView, ICanvasWindowState } from '../canvas/canvas.js';
import { CanvasDocks, getSideOf, ICanvasDock, IPagePosition, IPageRect } from '../canvas/canvasDocks.js';
import { CANVAS_DEFAULT_WINDOW_SIZE, CANVAS_GRID, findCanvasNeighbor, ICanvasCamera, ICanvasRect, ICanvasSize } from '../canvas/canvasModel.js';
import { IEditorGroupView } from './editor.js';
import { EditorGroupIcon } from './editorGroupIcon.js';

/**
 * What an editor part needs from what arranges its groups: a grid, or a canvas.
 */
export type IEditorGroupsArrangement = Pick<SerializableGrid<IEditorGroupView>,
	'element' | 'minimumWidth' | 'maximumWidth' | 'minimumHeight' | 'maximumHeight' | 'onDidChange' | 'onDidScroll' | 'onWillChangeViewMaximized' | 'onDidChangeViewMaximized' |
	'orientation' | 'boundarySashes' | 'getViews' | 'getNeighborViews' | 'getViewSize' | 'resizeView' | 'resizeViewInDirection' | 'distributeViewSizes' |
	'maximizeView' | 'exitMaximizedView' | 'hasMaximizedView' | 'isViewMaximized' | 'expandView' | 'isViewExpanded' |
	'addView' | 'moveView' | 'removeView' | 'style' | 'serialize' | 'layout' | 'dispose'>;

/**
 * The state is the one of a grid with the docked groups, and in place of the canvas a branch with the groups that have a
 * window, and where that is: without a canvas, the groups restore side by side.
 */
interface ISerializedCanvasLeaf extends ISerializedLeafNode {
	readonly window?: ICanvasWindowState;
}

interface ISerializedCanvasBranch extends ISerializedBranchNode {
	readonly canvas?: boolean;
}

interface ISerializedCanvas extends ISerializedGrid {
	readonly camera?: ICanvasCamera;
}

interface IPlacement {
	readonly source?: IEditorGroupView;
	readonly direction: Direction;
	/** Where the window goes in the page, rather than next to `source`. */
	readonly at?: IPagePosition;
	/** Whether the group is docked at the side of the canvas that is `direction`. */
	readonly docked?: boolean;
}

/**
 * What the part does for the windows of its groups.
 */
export interface IEditorCanvasDelegate {
	/** Moves the editors of a group into another one. */
	join(group: IEditorGroupView, into: IEditorGroupView): void;
	minimize(group: IEditorGroupView): void;
	toggleMaximize(group: IEditorGroupView): void;
	/** Closes the windows of groups with their editors. */
	close(groups: readonly IEditorGroupView[]): void;
	/** Moves a group out of its window, next to the canvas or to a group that is docked there. */
	dock(group: IEditorGroupView, side: Direction, beside?: IEditorGroupView): void;
}

/** The sides of the canvas that a window can be docked at, with the names of the commands for it. */
export const DOCK_SIDES: readonly { readonly side: Direction; readonly id: string; readonly label: string; readonly preview: string }[] = [
	{ side: Direction.Left, id: 'left', label: localize('canvas.dockLeft', "Left"), preview: localize('canvas.dockLeftPreview', "Dock Left") },
	{ side: Direction.Right, id: 'right', label: localize('canvas.dockRight', "Right"), preview: localize('canvas.dockRightPreview', "Dock Right") },
	{ side: Direction.Up, id: 'top', label: localize('canvas.dockTop', "Top"), preview: localize('canvas.dockTopPreview', "Dock at Top") },
	{ side: Direction.Down, id: 'bottom', label: localize('canvas.dockBottom', "Bottom"), preview: localize('canvas.dockBottomPreview', "Dock at Bottom") }
];

function getDockPreview(side: Direction): string {
	return DOCK_SIDES.find(candidate => candidate.side === side)!.preview;
}

/** How much of the canvas, or of a docked group, a group that is docked there takes at most. */
const MAX_DOCK_SHARE = 0.5;

/** How close to its edge a window that is dropped on a docked group splits it, rather than joining it. */
const SPLIT_SHARE = 0.25;

/**
 * The window of a group.
 */
class EditorGroupWindow implements ICanvasView {

	constructor(
		readonly group: IEditorGroupView,
		private readonly canvas: EditorCanvas,
		private readonly delegate: IEditorCanvasDelegate,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@IContextMenuService private readonly contextMenuService: IContextMenuService
	) { }

	get element(): HTMLElement { return this.group.element; }
	get minimumWidth(): number { return this.group.minimumWidth; }
	get minimumHeight(): number { return this.group.minimumHeight; }

	layout(width: number, height: number, top: number, left: number): void {
		this.group.layout(width, height, top, left);
	}

	focus(): void {
		this.group.focus();
	}

	getDrag(target: Element): CanvasDrag {
		if (!target.closest('.editor-group-container > .title') || target.closest('.title-actions, .editor-actions, .tab-actions, .tabs-bar-add-tab, button, input')) {
			return CanvasDrag.None;
		}
		if (!target.closest('.tab')) {
			return CanvasDrag.Move;
		}

		// The only tab is the window; one of several is dragged out of it
		return this.group.count === 1 ? CanvasDrag.Join : CanvasDrag.None;
	}

	canJoin(into: ICanvasView): boolean {
		return into instanceof EditorGroupWindow;
	}

	join(into: ICanvasView): void {
		if (into instanceof EditorGroupWindow) {
			this.delegate.join(this.group, into.group);
		}
	}

	getDock(side: Direction): ICanvasDock | undefined {
		// At the top there is no guide: that is where windows are moved most
		return side === Direction.Up ? undefined : this.canvas.getDock(side, this.group, () => this.delegate.dock(this.group, side));
	}

	getDockAt(target: Element, at: IPagePosition): ICanvasDock | undefined {
		return this.canvas.getDockAt(target, at, this.group, this.delegate);
	}

	renderIcon(container: HTMLElement): IDisposable {
		return this.instantiationService.createInstance(EditorGroupIcon, container, this.group);
	}

	showContextMenu(e: MouseEvent): void {
		const others = this.canvas.groups.filter(group => group !== this.group && !group.isEmpty);
		const minimized = this.canvas.isMinimized(this.group);
		this.contextMenuService.showContextMenu({
			getAnchor: () => new StandardMouseEvent(getWindow(this.element), e),
			getActions: () => [
				minimized
					? toAction({ id: 'canvas.restore', label: localize('canvas.restore', "Restore"), run: () => this.canvas.reveal(this.group) })
					: toAction({ id: 'canvas.minimize', label: localize('canvas.minimize', "Minimize"), run: () => this.delegate.minimize(this.group) }),
				...(minimized ? [] : [toAction({
					id: 'canvas.maximize',
					label: this.canvas.isViewMaximized(this.group) ? localize('canvas.unmaximize', "Restore Size") : localize('canvas.maximize', "Maximize"),
					run: () => this.delegate.toggleMaximize(this.group)
				})]),
				new SubmenuAction('canvas.dock', localize('canvas.dock', "Dock"), DOCK_SIDES.map(({ side, id, label }): IAction => toAction({ id: `canvas.dock.${id}`, label, run: () => this.delegate.dock(this.group, side) }))),
				new Separator(),
				toAction({ id: 'canvas.close', label: localize('canvas.close', "Close Window"), run: () => this.delegate.close([this.group]) }),
				toAction({ id: 'canvas.closeOthers', label: localize('canvas.closeOthers', "Close Other Editor Windows"), enabled: others.length > 0, run: () => this.delegate.close(others) })
			]
		});
	}
}

/**
 * The place of the canvas in the grid with the docked groups. The canvas itself lies over it, rather than in it: a grid that
 * is rearranged takes its views out of the page for a moment, which would reload the webviews in the windows.
 */
class CanvasPlace implements ISerializableView {

	readonly element = $('.canvas-place');
	readonly minimumWidth = 200;
	readonly maximumWidth = Number.POSITIVE_INFINITY;
	readonly minimumHeight = 150;
	readonly maximumHeight = Number.POSITIVE_INFINITY;
	readonly onDidChange = Event.None;

	/** The canvas takes and gives the space as the window of the workbench is resized: what is docked keeps its size. */
	readonly priority = LayoutPriority.High;

	constructor(private readonly onLayout: (size: ICanvasSize, top: number, left: number) => void, private readonly onVisible: (visible: boolean) => void) { }

	layout(width: number, height: number, top: number, left: number): void {
		if (width && height) {
			this.onLayout({ width, height }, top, left);
		}
	}

	setVisible(visible: boolean): void {
		this.onVisible(visible);
	}

	toJSON(): object {
		return {};
	}
}

/**
 * Arranges the groups of an editor part as windows on a canvas, and beside it, those that are docked. A group shows once it
 * has an editor; the last one, when it is empty, fills the canvas.
 */
export class EditorCanvas extends Disposable implements IEditorGroupsArrangement {

	private readonly _onWillChangeViewMaximized = this._register(new Emitter<boolean>());
	readonly onWillChangeViewMaximized = this._onWillChangeViewMaximized.event;

	private readonly _onDidChangeViewMaximized = this._register(new Emitter<boolean>());
	readonly onDidChangeViewMaximized = this._onDidChangeViewMaximized.event;

	private readonly views = this._register(new DisposableMap<IEditorGroupView>());
	/** The windows of the groups that are not docked. */
	private readonly windowOf = new Map<IEditorGroupView, EditorGroupWindow>();
	private readonly placements = new Map<IEditorGroupView, IPlacement>();
	private maximized: { readonly view: IEditorGroupView; readonly rect: ICanvasRect } | undefined;

	/** The canvas, and the groups that are docked beside it. */
	private readonly docks: SerializableGrid<CanvasPlace | IEditorGroupView>;
	private readonly place: CanvasPlace;
	private offset = { top: 0, left: 0 };
	private laidOut = false;
	/** Where the windows of docked groups were. */
	private readonly undockRects = new Map<IEditorGroupView, ICanvasRect>();

	get groups(): IEditorGroupView[] { return Array.from(this.views.keys()); }

	/**
	 * Arranges the groups of a serialized grid or canvas.
	 *
	 * @param element What the canvas is in. Both stay as another arrangement takes over, with the other windows of the canvas.
	 */
	constructor(
		state: ISerializedGrid,
		createView: (data: unknown) => IEditorGroupView,
		readonly element: HTMLElement,
		private readonly canvas: Canvas,
		private readonly delegate: IEditorCanvasDelegate,
		styles: IGridStyles,
		@IInstantiationService private readonly instantiationService: IInstantiationService
	) {
		super();

		const { camera } = state as ISerializedCanvas;
		if (camera) {
			canvas.showCamera(camera);
		}

		this.place = new CanvasPlace((size, top, left) => {
			canvas.element.style.top = `${top - this.offset.top}px`;
			canvas.element.style.left = `${left - this.offset.left}px`;
			canvas.layout(size.width, size.height, top, left);
		}, visible => canvas.element.classList.toggle('hidden', !visible));

		const windows = this.findCanvasNode(state.root);
		this.docks = this._register(SerializableGrid.deserialize<CanvasPlace | IEditorGroupView>(
			{ ...state, root: windows ? this.replaceCanvasNode(state.root) : { type: 'branch', data: [{ type: 'leaf', data: this.place, size: state.width }], size: state.height } },
			{ fromJSON: data => (data as unknown) === this.place ? this.place : this.registerView(createView(data)) },
			{ styles, proportionalLayout: false }
		));
		element.prepend(this.docks.element);
		this._register(this.docks.onWillChangeViewMaximized(maximized => this._onWillChangeViewMaximized.fire(maximized)));
		this._register(this.docks.onDidChangeViewMaximized(maximized => this._onDidChangeViewMaximized.fire(maximized)));

		// Groups that were in a grid become windows where the grid had them
		const tile = (node: ISerializedNode, orientation: Orientation, rect: ICanvasRect): void => {
			if (node.type === 'leaf') {
				const { window, data } = node as ISerializedCanvasLeaf;
				const view = this.registerView(createView(data));
				this.addWindow(view);
				if (!view.isEmpty) {
					const { rect: at, order, icon } = window ?? { rect, order: 0 };
					this.canvas.place(this.getWindow(view), at, order || undefined, icon);
				}
				return;
			}

			const total = node.data.reduce((sum, child) => sum + Math.max(1, child.size), 0);
			let offset = 0;
			for (const child of node.data) {
				const share = Math.max(1, child.size) / total;
				tile(child, orthogonal(orientation), orientation === Orientation.HORIZONTAL
					? { ...rect, x: rect.x + rect.width * offset, width: rect.width * share - CANVAS_GRID }
					: { ...rect, y: rect.y + rect.height * offset, height: rect.height * share - CANVAS_GRID });
				offset += share;
			}
		};
		tile(windows ?? state.root, state.orientation, { x: CANVAS_GRID, y: CANVAS_GRID, width: state.width || CANVAS_DEFAULT_WINDOW_SIZE.width * 2, height: state.height || CANVAS_DEFAULT_WINDOW_SIZE.height });

		for (const view of this.dockedViews) {
			this.setDockedContext(view, true);
			if (view.isEmpty) {
				this.undock(view); // its editors could not be restored
			}
		}
		this.updateBackdrop();

		// The title of a window is for moving it: a click on the name does not open the list of files
		this._register(addDisposableListener(canvas.element, EventType.CLICK, e => {
			if (isHTMLElement(e.target) && e.target.closest('.editor-group-container > .title .label-container > .monaco-icon-label')) {
				EventHelper.stop(e, true);
			}
		}, true));
	}

	private findCanvasNode(node: ISerializedNode): ISerializedCanvasBranch | undefined {
		if (node.type === 'leaf') {
			return undefined;
		}
		if ((node as ISerializedCanvasBranch).canvas) {
			return node;
		}

		for (const child of node.data) {
			const found = this.findCanvasNode(child);
			if (found) {
				return found;
			}
		}

		return undefined;
	}

	/** The state of the grid with the docked groups: the canvas is one view of it. */
	private replaceCanvasNode(root: ISerializedNode): ISerializedNode {
		const replace = (node: ISerializedNode): ISerializedNode => {
			if (node.type === 'leaf') {
				return node;
			}

			return (node as ISerializedCanvasBranch).canvas
				? { type: 'leaf', data: this.place, size: node.size, visible: node.visible }
				: { ...node, data: node.data.map(replace) };
		};
		const replaced = replace(root);
		return replaced.type === 'branch' ? replaced : { type: 'branch', data: [replaced], size: root.size };
	}

	//#region Views

	private registerView(view: IEditorGroupView): IEditorGroupView {
		this.views.set(view, combinedDisposable(
			view.onDidModelChange(e => {
				if (e.kind === GroupModelChangeKind.EDITOR_OPEN || e.kind === GroupModelChangeKind.EDITOR_CLOSE) {
					this.updateVisibility(view);
				}
			}),
			toDisposable(() => this.removeWindow(view))
		));

		return view;
	}

	private addWindow(view: IEditorGroupView): void {
		const window = this.instantiationService.createInstance(EditorGroupWindow, view, this, this.delegate);
		this.windowOf.set(view, window);
		this.canvas.add(window);
	}

	private removeWindow(view: IEditorGroupView): void {
		const window = this.windowOf.get(view);
		if (window) {
			this.windowOf.delete(view);
			this.canvas.remove(window);
		}
	}

	private getWindow(view: IEditorGroupView): EditorGroupWindow {
		const window = this.windowOf.get(view);
		if (!window) {
			throw new Error('The group is not on the canvas.');
		}

		return window;
	}

	isPlaced(view: IEditorGroupView): boolean {
		const window = this.windowOf.get(view);
		return !!window && this.canvas.isPlaced(window);
	}

	isMinimized(view: IEditorGroupView): boolean {
		const window = this.windowOf.get(view);
		return !!window && this.canvas.isMinimized(window);
	}

	minimize(view: IEditorGroupView): void {
		if (this.maximized?.view === view) {
			this.exitMaximizedView();
		}
		this.canvas.minimize(this.getWindow(view));
	}

	addView(view: IEditorGroupView, _size: number | Sizing, source: IEditorGroupView, direction: Direction): void {
		this.registerView(view);
		this.addWindow(view);
		this.placements.set(view, { source, direction });
		this.updateVisibility(view);
	}

	/**
	 * Has the group show in a window once it has an editor, also if it was added next to a docked group.
	 */
	placeInWindow(view: IEditorGroupView): void {
		const placement = this.placements.get(view);
		if (placement?.source && this.isDocked(placement.source)) {
			this.placements.set(view, { source: this.topGroup, direction: placement.direction });
		}
	}

	/** The group of the window that is on top, of those with editors. */
	private get topGroup(): IEditorGroupView | undefined {
		const top = this.canvas.topView;
		return top instanceof EditorGroupWindow ? top.group : undefined;
	}

	/**
	 * Has the group show at `at`, a position in the page, once it has an editor.
	 */
	placeAt(view: IEditorGroupView, at: IPagePosition): void {
		this.placements.set(view, { direction: Direction.Right, at });
	}

	/**
	 * Has the group show docked at a side of the canvas once it has an editor.
	 */
	placeDocked(view: IEditorGroupView, side: Direction): void {
		this.placements.set(view, { direction: side, docked: true });
	}

	/**
	 * Moves the window of a group to a position in the page.
	 */
	moveTo(view: IEditorGroupView, at: IPagePosition): void {
		this.canvas.place(this.getWindow(view), this.canvas.getDropRect(at, this.getViewSize(view)));
	}

	/**
	 * Shows where a window dropped at a position in the page goes.
	 */
	showDrop(at: IPagePosition | undefined): void {
		this.canvas.showDrop(at, CANVAS_DEFAULT_WINDOW_SIZE);
	}

	/** Whether an element is on the canvas, rather than in a docked group. */
	isOnCanvas(element: Element): boolean {
		return this.canvas.element.contains(element);
	}

	/**
	 * Shows the places at the sides of the canvas while editors are dragged over it.
	 */
	createDocks(from: IPagePosition, dock: (side: Direction) => void): CanvasDocks {
		return new CanvasDocks(this.canvas.element, side => side === Direction.Up ? undefined : this.getDock(side, undefined, () => dock(side)), from, true);
	}

	private updateVisibility(view: IEditorGroupView): void {
		if (this.isDocked(view)) {
			if (view.isEmpty) {
				this.undock(view); // if it stays, it fills the canvas
				this.updateBackdrop();
			}
			return;
		}

		const window = this.getWindow(view);
		if (view.isEmpty) {
			if (this.canvas.isPlaced(window)) {
				this.canvas.hide(window);
			}
			this.updateBackdrop();
		} else if (!this.canvas.isPlaced(window)) {
			const { source, direction, at, docked }: IPlacement = this.placements.get(view) ?? { direction: Direction.Right };
			this.placements.delete(view);
			if (at) {
				this.canvas.place(window, this.canvas.getDropRect(at, CANVAS_DEFAULT_WINDOW_SIZE));
			} else if (docked) {
				this.canvas.withoutShift(() => this.dock(view, direction));
			} else if (source && this.isDocked(source)) {
				this.dock(view, direction, source);
			} else {
				const beside = source && this.isPlaced(source) && !this.isMinimized(source) ? this.windowOf.get(source) : undefined;
				this.canvas.placeBeside(window, beside, direction, beside ? undefined : CANVAS_DEFAULT_WINDOW_SIZE);
			}
		}
	}

	private updateBackdrop(): void {
		const empty = this.groups.find(view => view.isEmpty);
		this.canvas.setBackdrop(empty && this.windowOf.get(empty));
	}

	moveView(view: IEditorGroupView, size: number | Sizing, source: IEditorGroupView, direction: Direction): void {
		if (view.isEmpty) {
			this.placements.set(view, { source, direction });
		} else if (this.isDocked(source)) {
			this.dock(view, direction, source, size);
		} else {
			if (this.isDocked(view)) {
				this.undock(view);
			}
			this.canvas.placeBeside(this.getWindow(view), this.windowOf.get(source), direction);
		}
	}

	removeView(view: IEditorGroupView): void {
		if (this.maximized?.view === view) {
			this.exitMaximizedView();
		}
		if (this.isDocked(view)) {
			this.keepDockSizes(() => this.docks.removeView(view), view);
		}
		this.views.deleteAndDispose(view);
		this.placements.delete(view);
		this.undockRects.delete(view);
		this.updateBackdrop();
	}

	/**
	 * Brings the window of a group to the front and into view.
	 */
	reveal(view: IEditorGroupView): void {
		const window = this.windowOf.get(view);
		if (window) {
			this.canvas.reveal(window);
		} else if (this.docks.hasMaximizedView() && !this.docks.isViewMaximized(view)) {
			this.docks.exitMaximizedView();
		}
	}

	/**
	 * Has the canvas show again if a docked group is maximized.
	 */
	ensureCanvasVisible(): void {
		if (this.docks.hasMaximizedView()) {
			this.docks.exitMaximizedView();
		}
	}

	private get windows(): (ICanvasRect & { readonly view: IEditorGroupView })[] {
		const windows = Array.from(this.windowOf).flatMap(([view, window]) => {
			const rect = this.canvas.getRect(window);
			return rect ? [{ ...rect, view }] : [];
		});

		// As they are read: by column, then from the top
		return windows.sort((a, b) => a.x - b.x || a.y - b.y);
	}

	/** The groups that are not docked. */
	private get orderedViews(): IEditorGroupView[] {
		return [...this.windows.map(({ view }) => view), ...Array.from(this.windowOf.keys()).filter(view => !this.isPlaced(view))];
	}

	getViews(): GridBranchNode<IEditorGroupView> {
		const getNode = (node: GridNode<CanvasPlace | IEditorGroupView>): GridNode<IEditorGroupView> => {
			if (isGridBranchNode(node)) {
				return { box: node.box, children: node.children.map(getNode) };
			}
			if (!(node.view instanceof CanvasPlace)) {
				return { ...node, view: node.view };
			}

			const { box } = node;
			return {
				box,
				children: this.orderedViews.map(view => {
					const { x, y } = this.canvas.getRect(this.getWindow(view)) ?? { x: 0, y: 0 };
					return { view, box: { top: box.top + y, left: box.left + x, ...this.getViewSize(view) }, cachedVisibleSize: undefined, maximized: this.maximized?.view === view };
				})
			};
		};
		const { box, children } = getNode(this.docks.getViews()) as GridBranchNode<IEditorGroupView>;

		return children.length === 1 && isGridBranchNode(children[0]) ? children[0] : { box, children };
	}

	getNeighborViews(view: IEditorGroupView, direction: Direction, wrap?: boolean): IEditorGroupView[] {
		if (!this.isDocked(view)) {
			const windows = this.windows.filter(window => window.view === view || !this.isMinimized(window.view));
			const source = windows.find(window => window.view === view);
			const neighbor = source && findCanvasNeighbor(source, windows, direction, false);
			if (neighbor) {
				return [neighbor.view];
			}

			const docked = this.getNeighborsInDocks(this.place, direction, wrap);
			const wrapped = !docked.length && wrap && source ? findCanvasNeighbor(source, windows, direction, true) : undefined;
			return wrapped ? [wrapped.view] : docked;
		}

		return this.getNeighborsInDocks(view, direction, wrap);
	}

	private getNeighborsInDocks(view: CanvasPlace | IEditorGroupView, direction: Direction, wrap?: boolean): IEditorGroupView[] {
		if (!this.laidOut) {
			return [];
		}

		return this.docks.getNeighborViews(view, direction, wrap).flatMap(neighbor => {
			if (neighbor === view) {
				return [];
			}
			return neighbor instanceof CanvasPlace ? this.topGroup ?? [] : neighbor;
		});
	}

	getViewSize(view: IEditorGroupView): IViewSize {
		if (this.isDocked(view)) {
			return this.docks.getViewSize(view);
		}

		const { width, height } = this.canvas.getSize(this.getWindow(view));
		return { width, height };
	}

	resizeView(view: IEditorGroupView, size: IViewSize): void {
		if (this.isDocked(view)) {
			this.docks.resizeView(view, size);
			return;
		}

		const window = this.getWindow(view);
		const rect = this.canvas.getRect(window);
		if (rect) {
			this.canvas.place(window, { ...rect, width: size.width, height: size.height });
		}
	}

	resizeViewInDirection(view: IEditorGroupView, direction: Direction, amount: number): void {
		if (this.isDocked(view)) {
			this.docks.resizeViewInDirection(view, direction, amount);
			return;
		}

		const window = this.getWindow(view);
		const rect = this.canvas.getRect(window);
		if (!rect) {
			return;
		}

		// The edges of a window are on the grid: it moves by a step at least
		const { width: minimumWidth, height: minimumHeight } = this.canvas.getMinimumSize(window);
		const step = Math.sign(amount) * Math.max(CANVAS_GRID, Math.abs(amount));
		const width = direction === Direction.Left || direction === Direction.Right ? Math.max(minimumWidth, rect.width + step) : rect.width;
		const height = direction === Direction.Up || direction === Direction.Down ? Math.max(minimumHeight, rect.height + step) : rect.height;
		this.canvas.place(window, {
			x: direction === Direction.Left ? rect.x + rect.width - width : rect.x,
			y: direction === Direction.Up ? rect.y + rect.height - height : rect.y,
			width,
			height
		});
	}

	distributeViewSizes(): void { /* windows keep the sizes the user gave them */ }

	expandView(view: IEditorGroupView): void {
		if (this.isDocked(view)) {
			this.docks.expandView(view);
		}
	}

	isViewExpanded(view: IEditorGroupView): boolean {
		return this.isDocked(view) && this.docks.isViewExpanded(view);
	}

	maximizeView(view: IEditorGroupView): void {
		if (this.isDocked(view)) {
			this.docks.maximizeView(view);
			return;
		}

		const window = this.getWindow(view);
		const rect = this.canvas.getRect(window);
		if (!rect || this.maximized || this.isMinimized(view)) {
			return;
		}

		this._onWillChangeViewMaximized.fire(true);
		const { width, height } = this.canvas.area;
		const { scale } = this.canvas.camera;
		this.maximized = { view, rect };
		this.canvas.place(window, this.canvas.centerInViewport({ width: width / scale - CANVAS_GRID * 2, height: height / scale - CANVAS_GRID * 2 }));
		this._onDidChangeViewMaximized.fire(true);
	}

	exitMaximizedView(): void {
		if (this.docks.hasMaximizedView()) {
			this.docks.exitMaximizedView();
		} else if (this.maximized) {
			this._onWillChangeViewMaximized.fire(false);
			const { view, rect } = this.maximized;
			this.maximized = undefined;
			this.canvas.place(this.getWindow(view), rect);
			this._onDidChangeViewMaximized.fire(false);
		}
	}

	hasMaximizedView(): boolean { return !!this.maximized || this.docks.hasMaximizedView(); }

	isViewMaximized(view: IEditorGroupView): boolean {
		return this.isDocked(view) ? this.docks.isViewMaximized(view) : this.maximized?.view === view;
	}

	//#endregion

	//#region Docks

	isDocked(view: IEditorGroupView): boolean {
		return this.views.has(view) && !this.windowOf.has(view);
	}

	private get dockedViews(): IEditorGroupView[] {
		return this.groups.filter(view => this.isDocked(view));
	}

	private setDockedContext(view: IEditorGroupView, docked: boolean): void {
		EditorGroupDockedContext.bindTo(view.scopedContextKeyService).set(docked);
	}

	/**
	 * Moves a group out of its window to a side of the canvas, or of a group that is docked.
	 */
	dock(view: IEditorGroupView, side: Direction, beside?: IEditorGroupView, sizing?: number | Sizing): void {
		const reference = beside && beside !== view && this.isDocked(beside) ? beside : this.place;
		const size = reference === this.place ? this.getDockSize(side, view) : sizing ?? Sizing.Split;
		if (this.isDocked(view)) {
			this.keepDockSizes(() => this.docks.moveView(view, size, reference, side), view, reference);
			return;
		}

		this.exitMaximizedView();
		const rect = this.canvas.getRect(this.getWindow(view));
		if (rect) {
			this.undockRects.set(view, rect);
		}
		this.removeWindow(view);
		this.keepDockSizes(() => this.docks.addView(view, size, reference, side), view, reference);
		this.setDockedContext(view, true);
	}

	/**
	 * Changes what is docked, with the canvas giving and taking the space. By itself, the grid takes it from its last view.
	 *
	 * @param except The view that comes or goes, and the one that shares its space with it.
	 */
	private keepDockSizes(run: () => void, ...except: readonly (CanvasPlace | IEditorGroupView)[]): void {
		const sizes = this.laidOut && !this.docks.hasMaximizedView() ? this.dockedViews.filter(view => !except.includes(view)).map(view => ({ view, size: this.docks.getViewSize(view) })) : [];
		run();
		for (const { view, size } of sizes) {
			const { width, height } = this.docks.getViewSize(view);
			if (width !== size.width || height !== size.height) {
				this.docks.resizeView(view, size);
			}
		}
	}

	/**
	 * Moves a docked group into a window, where that was before.
	 */
	undock(view: IEditorGroupView): void {
		if (this.docks.isViewMaximized(view)) {
			this.docks.exitMaximizedView();
		}

		this.keepDockSizes(() => this.docks.removeView(view), view);
		this.setDockedContext(view, false);
		this.addWindow(view);
		const rect = this.undockRects.get(view);
		this.undockRects.delete(view);
		if (!view.isEmpty) {
			this.canvas.placeBack(this.getWindow(view), rect ?? this.canvas.centerInViewport(CANVAS_DEFAULT_WINDOW_SIZE));
		}
	}

	/** How deep a group that is docked at a side of the canvas gets: as large as its window, if that leaves enough of it. */
	private getDockSize(side: Direction, view?: IEditorGroupView): number {
		const { width, height } = this.canvas.area;
		const { width: windowWidth, height: windowHeight } = view && this.isPlaced(view) ? this.getViewSize(view) : CANVAS_DEFAULT_WINDOW_SIZE;
		return Math.round(side === Direction.Left || side === Direction.Right
			? Math.min(windowWidth, width * MAX_DOCK_SHARE)
			: Math.min(windowHeight, height * MAX_DOCK_SHARE));
	}

	/**
	 * The place at a side of the canvas for a group, or for editors that are dragged there.
	 */
	getDock(side: Direction, view: IEditorGroupView | undefined, dock: () => void): ICanvasDock {
		return { area: getSideOf(this.canvas.area, side, this.getDockSize(side, view)), label: getDockPreview(side), dock };
	}

	/**
	 * The place that a docked group has for a window which is dropped on it: beside it at its edges, else in it.
	 */
	getDockAt(target: Element, at: IPagePosition, view: IEditorGroupView, delegate: IEditorCanvasDelegate): ICanvasDock | undefined {
		const docked = this.dockedViews.find(candidate => candidate.element.contains(target));
		if (!docked) {
			return undefined;
		}

		const area: IPageRect = docked.element.getBoundingClientRect();
		const x = (at.clientX - area.left) / area.width;
		const y = (at.clientY - area.top) / area.height;
		const [side, share] = ([[Direction.Left, x], [Direction.Right, 1 - x], [Direction.Up, y], [Direction.Down, 1 - y]] as const).reduce((closest, candidate) => candidate[1] < closest[1] ? candidate : closest);
		if (share > SPLIT_SHARE || target.closest('.editor-group-container > .title')) {
			return { area, label: localize('canvas.addTab', "Add as Tab"), dock: () => delegate.join(view, docked) };
		}

		const size = side === Direction.Left || side === Direction.Right ? area.width / 2 : area.height / 2;
		return { area: getSideOf(area, side, size), label: getDockPreview(side), dock: () => delegate.dock(view, side, docked) };
	}

	//#endregion

	//#region Grid

	get minimumWidth(): number { return this.docks.minimumWidth; }
	get maximumWidth(): number { return this.docks.maximumWidth; }
	get minimumHeight(): number { return this.docks.minimumHeight; }
	get maximumHeight(): number { return this.docks.maximumHeight; }
	get onDidChange(): Event<{ width: number; height: number } | undefined> { return this.docks.onDidChange; }
	get onDidScroll(): Event<void> { return this.docks.onDidScroll; }

	get orientation(): Orientation { return this.docks.orientation; }
	set orientation(orientation: Orientation) { this.docks.orientation = orientation; }

	get boundarySashes(): IBoundarySashes { return this.docks.boundarySashes; }
	set boundarySashes(sashes: IBoundarySashes) { this.docks.boundarySashes = sashes; }

	style(styles: IGridStyles): void {
		this.docks.style(styles);
	}

	layout(width: number, height: number, top = 0, left = 0): void {
		this.offset = { top, left };
		this.docks.layout(width, height, top, left);
		this.laidOut = true;
	}

	serialize(): ISerializedCanvas {
		const { width } = this.canvas.area;
		const windows = this.orderedViews.map((view): ISerializedCanvasLeaf => {
			const state = this.canvas.getState(this.getWindow(view));
			return {
				type: 'leaf',
				data: view.toJSON(),
				size: Math.round(width / this.windowOf.size),
				window: state && this.maximized?.view === view ? { ...state, rect: this.maximized.rect } : state
			};
		});

		const grid = this.docks.serialize();
		const canvasNode = (node: ISerializedNode): ISerializedCanvasBranch => ({ type: 'branch', data: windows, size: node.size, visible: node.visible, canvas: true });
		const addWindows = (node: ISerializedNode, view: GridNode<CanvasPlace | IEditorGroupView>): ISerializedNode => {
			if (node.type === 'leaf' || !isGridBranchNode(view)) {
				return !isGridBranchNode(view) && view.view instanceof CanvasPlace ? canvasNode(node) : node;
			}
			return { ...node, data: node.data.map((child, index) => addWindows(child, view.children[index])) };
		};
		const root = addWindows(grid.root, this.docks.getViews());

		return {
			...grid,
			root: root.type === 'branch' && root.data.length === 1 && this.findCanvasNode(root) ? { ...canvasNode(root), size: root.size } : root,
			camera: this.canvas.camera
		};
	}

	//#endregion
}
