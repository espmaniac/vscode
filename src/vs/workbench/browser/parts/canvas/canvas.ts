/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/canvas.css';
import { getZoomFactor } from '../../../../base/browser/browser.js';
import { $, addDisposableListener, append, EventHelper, EventType, getWindow, isHTMLElement, scheduleAtNextAnimationFrame } from '../../../../base/browser/dom.js';
import { OVERLAY_HOST_CLASS, updateOverlayHosts } from '../../../../base/browser/overlayLayoutElement.js';
import { Direction } from '../../../../base/browser/ui/grid/grid.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Disposable, DisposableStore, IDisposable, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { clamp } from '../../../../base/common/numbers.js';
import { isMacintosh } from '../../../../base/common/platform.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { LayoutSettings } from '../../../services/layout/browser/layoutService.js';
import { CanvasDocks, ICanvasDock, IPagePosition, IPageRect } from './canvasDocks.js';
import { CanvasMinimap } from './canvasMinimap.js';
import { anchorCanvasCamera, arrangeCanvas, CANVAS_GRID, CANVAS_ICON_SIZE, CANVAS_MIN_ICON_SCALE, CANVAS_MIN_WINDOW_SIZE, CANVAS_OVERVIEW_SCALE, clampCanvasScale, fitInCanvas, getCanvasBounds, getCanvasDotSpacing, ICanvasCamera, ICanvasPoint, ICanvasRect, ICanvasSize, isMouseWheelInput, placeCanvasIcon, placeCanvasWindow, placeInCanvas, revealInCanvas, snapCanvasRect, snapToCanvasGrid, stepCanvasScale, toCanvasWorld } from './canvasModel.js';

/**
 * What a window of the canvas shows.
 */
export interface ICanvasView {
	readonly element: HTMLElement;
	readonly minimumWidth: number;
	readonly minimumHeight: number;
	layout(width: number, height: number, top: number, left: number): void;

	focus(): void;

	/** What a press on an element of the view does as the pointer moves on. */
	getDrag(target: Element): CanvasDrag;

	/** Whether what this view shows can go into the window of another. */
	canJoin(into: ICanvasView): boolean;
	join(into: ICanvasView): void;

	/**
	 * Renders the icon of the view while its window is minimized, and keeps it up to date.
	 */
	renderIcon(container: HTMLElement): IDisposable;

	/** Tells the view whether it shows, or its icon does instead. */
	setMinimized?(minimized: boolean): void;

	/** The place that takes the window at a side of the canvas, if it has one there. */
	getDock?(side: Direction): ICanvasDock | undefined;

	/** The place that takes the window at a position beside the canvas, where `target` is. */
	getDockAt?(target: Element, at: IPagePosition): ICanvasDock | undefined;

	/** Shows the menu for the window, such as by a click on its grip or on its icon. */
	showContextMenu(event: MouseEvent): void;
}

/** What a press on an element of a view does as the pointer moves on. */
export const enum CanvasDrag {
	/** It is for the view. */
	None,
	/** Moves the window. */
	Move,
	/** Moves the window, which joins another one when it is dropped on its title. */
	Join
}

export interface ICanvasOptions {
	readonly camera?: ICanvasCamera;

	/** Shows the menu for the canvas beside the windows. */
	showContextMenu(event: MouseEvent): void;

	/** Has the canvas show, before it brings a window into view: something else may be maximized over it. */
	ensureVisible(): void;
}

/** Where a window is, to have it there again. */
export interface ICanvasWindowState {
	readonly rect: ICanvasRect;
	readonly order: number;
	/** Where its icon is, while it is minimized. */
	readonly icon?: ICanvasPoint;
}

/** What wheel events without a modifier do over the canvas. */
export const enum CanvasWheelMode {
	/** A mouse wheel zooms, a trackpad pans. */
	Auto = 'auto',
	Zoom = 'zoom',
	Pan = 'pan'
}

interface ICanvasIcon {
	readonly element: HTMLElement;
	readonly disposable: IDisposable;
	at: ICanvasPoint;
	/** Where the icon shows while it moves. */
	live: ICanvasPoint | undefined;
}

interface ICanvasWindow {
	readonly view: ICanvasView;
	readonly frame: HTMLElement;
	readonly resizeHandle: HTMLElement;
	/** Where the window is: always on the grid. */
	rect: ICanvasRect;
	/** Where the window shows while it moves, resizes or lands. */
	live: ICanvasRect | undefined;
	/** Whether the view has a window, also when that is minimized. */
	placed: boolean;
	order: number;
	laidOut: ICanvasSize | undefined;
	/** Set while the window is minimized. */
	icon: ICanvasIcon | undefined;
	animation: Animation | undefined;
}

interface ICanvasGesture {
	/** Follows the pointer. Returns whether to go on while the pointer rests. */
	update(elapsed: number): boolean;
	end(commit: boolean): void;
}

interface ICameraMotion {
	/** Moves the camera. Returns whether to go on. */
	advance(elapsed: number): boolean;
}

/** How far the pointer moves, in pixels, before a press that may also be a click becomes a drag. */
const DRAG_THRESHOLD = 4;

/** Wheel events closer than this, in milliseconds, belong together: what the first one acts on, the others do too. */
const WHEEL_SEQUENCE_GAP = 200;

/** How close to the edge of the canvas a dragged window pans it, in pixels, and how fast, in pixels per second. */
const EDGE_PAN_SIZE = 36;
const EDGE_PAN_SPEED = 1100;

/** How long a window takes to land on the grid, and the camera to fly to a window, in milliseconds. */
const LANDING_DURATION = 120;
const FLIGHT_DURATION = 220;

/** How long a window takes to shrink into its icon, or to grow out of it, in milliseconds. */
const MINIMIZE_DURATION = 140;

/** The time in which a zoom by wheel gets about two thirds closer to its scale, in milliseconds. */
const ZOOM_TIME_CONSTANT = 45;

/** The height of the title of a window, in world pixels, where others can be dropped to join it. */
const TITLE_HEIGHT = 36;

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * An endless surface with windows, which the user pans, zooms and arranges.
 *
 * While something moves, the world with the windows is one layer that only gets a transform, so that a frame costs the
 * same for one window or fifty. At rest at 100% it has no transform: a transform would make what the windows position
 * relative to the viewport (`position: fixed`), such as their widgets, relative to the world.
 */
export class Canvas extends Disposable {

	readonly element = $('.canvas');

	private readonly dots = append(this.element, $('.canvas-dots'));
	private readonly world = append(this.element, $('.canvas-world'));
	private readonly landing = append(this.world, $('.canvas-landing'));
	/**
	 * Covers everything while a gesture runs, to show its cursor and to keep what the pointer passes from reacting. A style
	 * on the canvas that the windows inherit would do too, but would have the browser go over all their elements.
	 */
	private readonly shield = append(this.element, $('.canvas-shield'));
	private readonly minimap: CanvasMinimap;

	private readonly windows = new Map<ICanvasView, ICanvasWindow>();
	private backdrop: ICanvasWindow | undefined;
	private lastOrder = 0;

	private _camera: ICanvasCamera;
	get camera(): ICanvasCamera { return this._camera; }

	private size: ICanvasSize = { width: 0, height: 0 };
	private position = { top: 0, left: 0 };

	constructor(
		private readonly options: ICanvasOptions,
		@IInstantiationService instantiationService: IInstantiationService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@IAccessibilityService private readonly accessibilityService: IAccessibilityService
	) {
		super();

		this._camera = options.camera ?? { x: 0, y: 0, scale: 1 };

		this.minimap = this._register(instantiationService.createInstance(CanvasMinimap, this.element, {
			zoomIn: () => this.zoomBySteps(2),
			zoomOut: () => this.zoomBySteps(-2),
			resetZoom: () => this.resetZoom(),
			showAll: () => this.showAll(),
			startPick: (e: PointerEvent, pick: (e: ICanvasPoint) => ICanvasPoint) => this.startPick(e, pick)
		}));

		this._register(addDisposableListener(this.element, EventType.WHEEL, (e: WheelEvent) => this.onWheel(e), { capture: true, passive: false }));
		this._register(addDisposableListener(this.element, EventType.POINTER_DOWN, (e: PointerEvent) => this.onPointerDown(e), true));
		this._register(addDisposableListener(this.element, EventType.CONTEXT_MENU, (e: MouseEvent) => this.onContextMenu(e), true));
		this._register(addDisposableListener(this.element, EventType.KEY_DOWN, (e: KeyboardEvent) => this.onKeyDown(e), true));
		this._register(addDisposableListener(this.element, EventType.DRAG_START, (e: DragEvent) => this.onNativeDragStart(e), true));
		this._register(toDisposable(() => {
			for (const window of this.windows.values()) {
				this.removeIcon(window);
				this.removeFrame(window);
			}
			this.element.remove();
		}));
	}

	//#region Windows

	/**
	 * Adds a view, which shows once it has a place ({@link place}).
	 */
	add(view: ICanvasView): void {
		const frame = $(`.canvas-window.${OVERLAY_HOST_CLASS}`);
		frame.style.display = 'none';
		frame.appendChild(view.element);
		append(frame, $('.canvas-window-grip', { 'aria-hidden': 'true' })).classList.add(...ThemeIcon.asClassNameArray(Codicon.gripper));
		append(frame, $('.canvas-window-shield'));
		const resizeHandle = append(frame, $('.canvas-window-resize-handle', { 'aria-hidden': 'true' }));
		resizeHandle.style.setProperty('--canvas-scale', String(this._camera.scale));
		this.world.insertBefore(frame, this.landing);
		this.windows.set(view, { view, frame, resizeHandle, rect: { x: 0, y: 0, width: 0, height: 0 }, live: undefined, placed: false, order: 0, laidOut: undefined, icon: undefined, animation: undefined });
	}

	remove(view: ICanvasView): void {
		const window = this.windows.get(view);
		if (!window) {
			return;
		}

		this.windows.delete(view);
		this.landings.delete(window);
		if (this.backdropView === view) {
			this.backdropView = undefined;
		}
		if (this.backdrop === window) {
			this.backdrop = undefined;
		}
		this.removeIcon(window);
		this.removeFrame(window);
		this.updateBackdrop();
		this.requestTick();
	}

	private removeFrame(window: ICanvasWindow): void {
		window.animation?.cancel();
		window.frame.classList.remove(OVERLAY_HOST_CLASS);
		updateOverlayHosts(window.frame); // what draws over the view, such as a webview, may show elsewhere again
		window.frame.remove();
	}

	/**
	 * Shows a view in a window at `rect`, or as an icon at `icon`.
	 */
	place(view: ICanvasView, rect: ICanvasRect, order?: number, icon?: ICanvasPoint): void {
		const window = this.getWindow(view);
		window.placed = true;
		this.updateBackdrop();

		window.rect = snapCanvasRect(rect, this.getMinimumSize(window.view));
		window.live = undefined;
		if (icon) {
			this.addIcon(window, icon);
			view.setMinimized?.(true);
		} else if (!window.icon) {
			window.frame.style.display = '';
		}
		if (order !== undefined) {
			window.order = order;
			window.frame.style.zIndex = String(order);
			this.lastOrder = Math.max(this.lastOrder, order);
		} else {
			this.raise(view);
		}
		this.renderWindow(window);
		this.requestTick();
	}

	/**
	 * Moves the window of a view next to the one of another, or to where the user asked for the next window
	 * ({@link placeNextAt}).
	 */
	placeBeside(view: ICanvasView, source: ICanvasView | undefined, direction: Direction, size?: ICanvasSize): void {
		const sourceWindow = source && this.windows.get(source);
		const from = sourceWindow && this.shows(sourceWindow) ? sourceWindow.rect : undefined;
		const window = this.getWindow(view);
		const wanted = size ?? (window.placed ? window.rect : from) ?? { width: 0, height: 0 };

		const next = this.nextPlace && performance.now() - this.nextPlace.time < 5000 ? this.nextPlace.at : undefined;
		this.nextPlace = undefined;
		this.place(view, next ? { ...wanted, ...next } : from ? placeInCanvas(wanted, from, direction, this.getTaken(window, sourceWindow)) : this.centerInViewport(wanted));
	}

	/**
	 * Shows a view in a window where it was before, unless something else is there by now: then as close to that as is free.
	 */
	placeBack(view: ICanvasView, rect: ICanvasRect): void {
		this.place(view, placeCanvasWindow(rect, this.getTaken(this.getWindow(view))));
	}

	private nextPlace: { readonly at: ICanvasPoint; readonly time: number } | undefined;

	/**
	 * Has the window that opens next show at a position in the page, such as one the user asks for there by a menu.
	 */
	placeNextAt(at: IPagePosition): void {
		const { x, y } = this.toWorld(at);
		this.nextPlace = { at: { x: x - CANVAS_GRID, y: y - CANVAS_GRID / 2 }, time: performance.now() };
	}

	/**
	 * What windows and icons take, but for some windows.
	 */
	private getTaken(...except: (ICanvasWindow | undefined)[]): ICanvasRect[] {
		return Array.from(this.windows.values())
			.filter(window => window.placed && !except.includes(window))
			.map(window => window.icon ? { ...window.icon.at, ...CANVAS_ICON_SIZE } : window.rect);
	}

	/**
	 * A rect of `size` in the middle of what the camera shows.
	 */
	centerInViewport(size: ICanvasSize): ICanvasRect {
		const center = toCanvasWorld(this._camera, { x: this.size.width / 2, y: this.size.height / 2 });
		return { ...size, x: center.x - size.width / 2, y: center.y - size.height / 2 };
	}

	hide(view: ICanvasView): void {
		const window = this.getWindow(view);
		window.placed = false;
		window.live = undefined;
		window.animation?.cancel();
		this.landings.delete(window);
		this.removeIcon(window);
		window.frame.style.display = 'none';
		this.updateBackdrop();
		this.requestTick();
	}

	private backdropView: ICanvasView | undefined;

	/**
	 * Sets the view that fills the canvas, such as an empty editor group, while there are no windows.
	 */
	setBackdrop(view: ICanvasView | undefined): void {
		this.backdropView = view;
		this.updateBackdrop();
	}

	private updateBackdrop(): void {
		const empty = !Array.from(this.windows.values()).some(window => window.placed);
		const window = empty && this.backdropView ? this.windows.get(this.backdropView) : undefined;
		if (this.backdrop === window) {
			return;
		}

		if (this.backdrop) {
			this.backdrop.frame.classList.remove('backdrop');
			this.backdrop.frame.style.display = 'none';
			this.backdrop.laidOut = undefined;
		}

		this.backdrop = window;
		if (window) {
			window.live = undefined;
			window.frame.classList.add('backdrop');
			window.frame.style.display = '';
			this.motion = undefined;
			this.setCamera({ x: 0, y: 0, scale: 1 });
			this.renderWindow(window);
		}
		this.element.classList.toggle('empty', !!window);
	}

	private getWindow(view: ICanvasView): ICanvasWindow {
		const window = this.windows.get(view);
		if (!window) {
			throw new Error('The view is not on the canvas.');
		}

		return window;
	}

	/** Whether a window shows, rather than its icon. */
	private shows(window: ICanvasWindow): boolean {
		return window.placed && !window.icon;
	}

	private get visibleWindows(): ICanvasWindow[] {
		return Array.from(this.windows.values()).filter(window => this.shows(window));
	}

	/** The views that have a window or an icon. */
	get views(): ICanvasView[] {
		return Array.from(this.windows.values()).filter(window => window.placed).map(window => window.view);
	}

	/** The view of the window that is on top. */
	get topView(): ICanvasView | undefined {
		return this.visibleWindows.sort((a, b) => b.order - a.order)[0]?.view;
	}

	/** Whether a view has a window, also when that is minimized. */
	isPlaced(view: ICanvasView): boolean {
		return !!this.windows.get(view)?.placed;
	}

	isMinimized(view: ICanvasView): boolean {
		return !!this.windows.get(view)?.icon;
	}

	getRect(view: ICanvasView): ICanvasRect | undefined {
		const window = this.windows.get(view);
		return window?.placed ? window.rect : undefined;
	}

	getState(view: ICanvasView): ICanvasWindowState | undefined {
		const window = this.windows.get(view);
		if (!window?.placed) {
			return undefined;
		}

		const { rect: { x, y, width, height }, order, icon } = window;
		return { rect: { x, y, width, height }, order, ...(icon ? { icon: icon.at } : undefined) };
	}

	getSize(view: ICanvasView): ICanvasSize {
		return this.getRect(view) ?? this.size;
	}

	/** Whether a window shows, with no other one above it. */
	isInFront(view: ICanvasView): boolean {
		const window = this.windows.get(view);
		return !!window && this.topView === view && this.isInView(window);
	}

	/**
	 * Puts a window above the others.
	 */
	raise(view: ICanvasView): void {
		const window = this.getWindow(view);
		if (window.order !== this.lastOrder || window.order === 0) {
			window.order = ++this.lastOrder;
			window.frame.style.zIndex = String(window.order);
		}
	}

	private keepsCamera = false;

	/**
	 * Runs what activates a window without the user asking for it, such as closing or minimizing another one: the camera
	 * stays, and a minimized window stays an icon.
	 */
	withoutReveal<R>(run: () => R): R {
		const keepsCamera = this.keepsCamera;
		this.keepsCamera = true;
		try {
			return run();
		} finally {
			this.keepsCamera = keepsCamera;
		}
	}

	/**
	 * Raises a window, which shows again if it was minimized, and moves the camera there, unless the user just pressed on the
	 * window, which then stays where it is.
	 */
	reveal(view: ICanvasView): void {
		const window = this.windows.get(view);
		if (!window?.placed) {
			return;
		}

		this.raise(view);
		if (this.keepsCamera) {
			return;
		}

		this.options.ensureVisible();
		this.restore(view);
		if (this.pressed?.window === window && performance.now() - this.pressed.time < 500) {
			return;
		}
		if (this.gesture || !this.size.width) {
			return;
		}

		this.flyTo(revealInCanvas(this.motionTarget ?? this._camera, this.size, window.rect));
	}

	getMinimumSize(view: ICanvasView): ICanvasSize {
		return {
			width: Math.max(CANVAS_MIN_WINDOW_SIZE.width, view.minimumWidth),
			height: Math.max(CANVAS_MIN_WINDOW_SIZE.height, view.minimumHeight)
		};
	}

	private findWindow(target: Element): ICanvasWindow | undefined {
		const frame = target.closest('.canvas-window');
		return frame ? this.visibleWindows.find(window => window.frame === frame) : undefined;
	}

	/**
	 * Arranges the windows in rows, and shows all of them.
	 */
	arrange(): void {
		const windows = this.visibleWindows;
		const rects = arrangeCanvas(windows.map(window => window.rect), this.size.width / Math.max(1, this.size.height));
		windows.forEach((window, index) => {
			window.live = window.rect;
			this.land(window, rects[index]);
		});

		this.flyToAll([...rects, ...this.getTaken(...windows)]);
	}

	//#endregion

	//#region Icons

	/**
	 * Shrinks a window into an icon where it is, or as close to that as nothing covers it.
	 */
	minimize(view: ICanvasView): void {
		const window = this.getWindow(view);
		if (this.shows(window)) {
			this.doMinimize(window, placeCanvasIcon(window.rect, this.getTaken(window)));
		}
	}

	minimizeAll(): void {
		const windows = this.visibleWindows;
		for (const window of windows) {
			this.doMinimize(window, placeCanvasIcon(window.rect, this.getTaken(...windows.filter(other => !other.icon))));
		}
	}

	private doMinimize(window: ICanvasWindow, at: ICanvasPoint): void {
		this.landings.delete(window);
		window.live = undefined;
		this.renderWindow(window);
		this.addIcon(window, at);
		this.animate(window, at, true, () => window.frame.style.display = 'none');
		window.view.setMinimized?.(true);
		this.requestTick();
	}

	/**
	 * Shows a minimized window again, where it was and as large.
	 */
	restore(view: ICanvasView): void {
		const window = this.getWindow(view);
		if (!window.icon) {
			return;
		}

		const { at } = window.icon;
		this.removeIcon(window);
		window.frame.style.display = '';
		this.raise(view);
		this.renderWindow(window);
		this.animate(window, at, false);
		view.setMinimized?.(false);
		this.requestTick();
	}

	restoreAll(): void {
		for (const window of Array.from(this.windows.values()).sort((a, b) => a.order - b.order)) {
			this.restore(window.view);
		}
	}

	private addIcon(window: ICanvasWindow, at: ICanvasPoint): void {
		this.removeIcon(window);

		const store = new DisposableStore();
		const element = append(this.world, $('.canvas-icon', { tabindex: '0', role: 'button' }));
		store.add(toDisposable(() => element.remove()));
		store.add(addDisposableListener(element, EventType.DBLCLICK, e => {
			EventHelper.stop(e, true);
			this.open(window);
		}));
		window.frame.style.display = 'none';
		window.frame.inert = true; // also while it still shows as it shrinks: a menu that closes would focus it again
		window.icon = { element, disposable: store, at, live: undefined };
		store.add(window.view.renderIcon(element));
		this.placeIcon(window.icon);
	}

	private removeIcon(window: ICanvasWindow): void {
		window.icon?.disposable.dispose();
		window.icon = undefined;
		window.frame.inert = false;
	}

	/** Opens an icon as the user asks for it, where it is. */
	private open(window: ICanvasWindow): void {
		this.restore(window.view);
		this.reveal(window.view);
		window.view.focus();
	}

	private findIcon(target: Element): ICanvasWindow | undefined {
		const element = target.closest('.canvas-icon');
		return element ? Array.from(this.windows.values()).find(window => window.icon?.element === element) : undefined;
	}

	private placeIcon({ element, at, live }: ICanvasIcon): void {
		const scale = Math.max(1, CANVAS_MIN_ICON_SCALE / this._camera.scale);
		const { x, y } = live ?? at;
		element.style.width = `${CANVAS_ICON_SIZE.width}px`;
		element.style.height = `${CANVAS_ICON_SIZE.height}px`;
		element.style.transform = `translate(${x}px, ${y}px)${scale === 1 ? '' : ` scale(${scale})`}`;
	}

	/**
	 * Has a window shrink into its icon, or grow out of it. Runs on the compositor: nothing is laid out meanwhile.
	 */
	private animate(window: ICanvasWindow, icon: ICanvasPoint, shrinks: boolean, done?: () => void): void {
		window.animation?.cancel();
		window.animation = undefined;
		if (this.accessibilityService.isMotionReduced() || !this.size.width) {
			done?.();
			return;
		}

		const { rect, frame } = window;
		frame.style.display = '';
		const x = icon.x + CANVAS_ICON_SIZE.width / 2 - rect.x - rect.width / 2;
		const y = icon.y + CANVAS_ICON_SIZE.height / 2 - rect.y - rect.height / 2;
		const small = { transform: `translate(${x}px, ${y}px) scale(${CANVAS_ICON_SIZE.width / rect.width}, ${CANVAS_ICON_SIZE.height / rect.height})`, opacity: 0 };
		const large = { transform: 'none', opacity: 1 };
		const animation = window.animation = frame.animate(shrinks ? [large, small] : [small, large], { duration: MINIMIZE_DURATION, easing: 'ease-out' });
		animation.onfinish = () => {
			window.animation = undefined;
			done?.();
		};
	}

	//#endregion

	//#region Wheel

	private lastWheel = -Infinity;
	private lastMouseWheel = -Infinity;
	private wheelAction: 'zoom' | 'pan' | 'content' = 'content';
	private wheelModifier = false;

	private onWheel(e: WheelEvent): void {
		if (!this.windows.size || this.backdrop || !e.deltaX && !e.deltaY) {
			return;
		}

		const mouseWheel = this.isMouseWheel(e);
		const modifier = e.ctrlKey || e.metaKey; // pinching a trackpad sends the control key
		const continues = e.timeStamp - this.lastWheel < WHEEL_SEQUENCE_GAP && modifier === this.wheelModifier;
		this.lastWheel = e.timeStamp;
		this.wheelModifier = modifier;

		// What a scroll starts on it stays with: scrolling a file to its end does not go on zooming the canvas, and zooming
		// does not go on scrolling the file that gets under the pointer
		if (!continues) {
			if (modifier) {
				this.wheelAction = 'zoom';
			} else if (this._camera.scale >= CANVAS_OVERVIEW_SCALE && this.findWindow(e.target as Element)) {
				this.wheelAction = 'content';
			} else {
				const mode = this.configurationService.getValue<CanvasWheelMode>(LayoutSettings.INFINITE_CANVAS_WHEEL);
				this.wheelAction = mode === CanvasWheelMode.Zoom || (mode !== CanvasWheelMode.Pan && mouseWheel) ? 'zoom' : 'pan';
			}
		}

		if (this.wheelAction === 'content') {
			return;
		}

		EventHelper.stop(e, true);
		const point = this.toViewport(e);

		if (this.wheelAction === 'pan') {
			this.motion = undefined;
			this.setCamera({ ...this._camera, x: this._camera.x - e.deltaX, y: this._camera.y - e.deltaY });
		} else if (mouseWheel) {
			const notches = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY! * getZoomFactor(getWindow(this.element)) / 120;
			// macOS sends less than a notch, or more as the wheel speeds up, for each notch
			const steps = isMacintosh || !Number.isFinite(notches) ? -Math.sign(e.deltaY) * Math.max(1, Math.round(Math.abs(notches || 0))) : notches;
			this.zoomTo(stepCanvasScale(this.zoomTarget ?? this._camera.scale, clamp(steps, -3, 3)), point);
		} else {
			this.motion = undefined;
			const speed = e.ctrlKey ? 0.01 : 0.002;
			this.setCamera(this.zoomedCamera(this._camera.scale * Math.exp(-clamp(e.deltaY, -60, 60) * speed), point));
			this.lastZoomPoint = point;
		}
	}

	private isMouseWheel(e: WheelEvent): boolean {
		const mouseWheel = isMouseWheelInput(e, getZoomFactor(getWindow(this.element)));
		if (mouseWheel) {
			this.lastMouseWheel = e.timeStamp;
			return true;
		}

		// Now and then a notch looks like a trackpad: right after others it still is one
		return !e.deltaX && !e.ctrlKey && e.timeStamp - this.lastMouseWheel < 1000;
	}

	//#endregion

	//#region Pointer

	/** Where the pointer of the running gesture is in the viewport. */
	private pointer: ICanvasPoint = { x: 0, y: 0 };
	private pressed: { readonly window: ICanvasWindow; readonly time: number } | undefined;
	private gesture: ICanvasGesture | undefined;
	private readonly tracking = this._register(new MutableDisposable<DisposableStore>());

	/** Where the viewport is in the page, measured once after each layout: measuring in each event would lay out the page. */
	private origin: ICanvasPoint | undefined;

	private getOrigin(): ICanvasPoint {
		if (!this.origin) {
			const { left, top } = this.element.getBoundingClientRect();
			this.origin = { x: left, y: top };
		}

		return this.origin;
	}

	private toViewport(e: IPagePosition): ICanvasPoint {
		const { x, y } = this.getOrigin();
		return { x: e.clientX - x, y: e.clientY - y };
	}

	private toPage(point: ICanvasPoint): IPagePosition {
		const { x, y } = this.getOrigin();
		return { clientX: point.x + x, clientY: point.y + y };
	}

	/** What the canvas takes in the page. */
	get area(): IPageRect {
		const { x, y } = this.getOrigin();
		return { left: x, top: y, ...this.size };
	}

	/**
	 * The position in the world of a position in the page.
	 */
	toWorld(e: IPagePosition): ICanvasPoint {
		return toCanvasWorld(this._camera, this.toViewport(e));
	}

	private onPointerDown(e: PointerEvent): void {
		const target = e.target as Element;
		if (this.tracking.value || this.backdrop || this.minimap.element.contains(target)) {
			return;
		}

		if (isMacintosh && e.ctrlKey && e.button === 0) {
			return; // opens the menu
		}

		const window = this.findWindow(target);
		const iconWindow = this.findIcon(target);

		// The middle button pans from anywhere, also over a window. Without moving it stays a click.
		if (e.button === 1) {
			EventHelper.stop(e, true);
			this.track(e, DRAG_THRESHOLD, start => this.startPan(start));
			return;
		}

		if (window) {
			this.pressed = { window, time: performance.now() };
			this.raise(window.view);
		}

		if (e.button !== 0) {
			return;
		}

		if (iconWindow) {
			EventHelper.stop(e, true);
			iconWindow.icon?.element.focus({ preventScroll: true });
			this.track(e, DRAG_THRESHOLD, start => this.startMoveIcon(iconWindow, start));
		} else if (!window) {
			EventHelper.stop(e, true); // keeps the focus where it is
			this.track(e, 0, start => this.startPan(start));
		} else if (target.classList.contains('canvas-window-resize-handle')) {
			EventHelper.stop(e, true);
			this.track(e, 0, start => this.startResize(window, start));
		} else if (this._camera.scale < CANVAS_OVERVIEW_SCALE) {
			EventHelper.stop(e, true);
			this.track(e, DRAG_THRESHOLD, start => this.startMove(window, start), () => {
				this.flyTo(this.centeredCamera(window.rect));
				window.view.focus();
			});
		} else {
			const drag = this.getDrag(window, target);
			if (drag !== CanvasDrag.None) {
				this.track(e, DRAG_THRESHOLD, start => this.startMove(window, start, drag === CanvasDrag.Join));
			}
		}
	}

	private getDrag(window: ICanvasWindow, target: Element): CanvasDrag {
		return target.closest('.canvas-window-grip') ? CanvasDrag.Move : window.view.getDrag(target);
	}

	private onContextMenu(e: MouseEvent): void {
		const target = e.target as Element;
		if (this.minimap.element.contains(target)) {
			EventHelper.stop(e, true);
			return;
		}

		const window = this.findIcon(target) ?? this.findWindow(target);
		if (!window) {
			EventHelper.stop(e, true);
			this.options.showContextMenu(e);
		} else if (window.icon || this._camera.scale < CANVAS_OVERVIEW_SCALE || this.getDrag(window, target) === CanvasDrag.Move) {
			EventHelper.stop(e, true);
			window.view.showContextMenu(e);
		}
	}

	private onKeyDown(e: KeyboardEvent): void {
		const target = e.target as Element;
		const icon = this.findIcon(target);
		if (icon) {
			if (e.key === 'Enter' || e.key === ' ') {
				EventHelper.stop(e, true);
				this.open(icon);
			}
			return;
		}

		// The camera stays as another window closes, also if it does not show the one that has the focus then: it moves there
		// once the user types
		const window = this.findWindow(target);
		if (window && !e.ctrlKey && !e.metaKey && !e.altKey && !this.isInView(window)) {
			this.reveal(window.view);
		}
	}

	private isInView({ rect }: ICanvasWindow): boolean {
		const { x, y, scale } = this._camera;
		return rect.x * scale + x < this.size.width && (rect.x + rect.width) * scale + x > 0 && rect.y * scale + y < this.size.height && (rect.y + rect.height) * scale + y > 0;
	}

	/**
	 * A press on the title of a view would start a native drag there: the window moves instead.
	 */
	private onNativeDragStart(e: DragEvent): void {
		const window = isHTMLElement(e.target) && this.findWindow(e.target);
		if (window && this.getDrag(window, e.target as HTMLElement) !== CanvasDrag.None) {
			EventHelper.stop(e, true);
		}
	}

	/**
	 * Follows a pressed pointer until it is released, wherever it goes. The gesture starts once the pointer moved by
	 * `threshold`; until then the press can be a click.
	 */
	private track(e: PointerEvent, threshold: number, start: (from: ICanvasPoint) => ICanvasGesture, click?: () => void): void {
		const store = this.tracking.value = new DisposableStore();
		const targetWindow = getWindow(this.element);
		const from = this.pointer = this.toViewport(e);

		const begin = () => {
			this.gesture = start(from);
			this.element.setPointerCapture(e.pointerId);
			this.shield.classList.add('visible');
			store.add(toDisposable(() => {
				if (this.element.hasPointerCapture(e.pointerId)) {
					this.element.releasePointerCapture(e.pointerId);
				}
				this.shield.className = 'canvas-shield';
			}));
			this.requestTick();
		};

		const finish = (commit: boolean) => {
			const gesture = this.gesture;
			gesture?.update(0); // the last position may not have had a frame yet
			this.gesture = undefined;
			this.tracking.clear();
			gesture?.end(commit);
			this.requestTick();
		};

		store.add(addDisposableListener(targetWindow, EventType.POINTER_MOVE, (move: PointerEvent) => {
			if (move.pointerId !== e.pointerId) {
				return;
			}
			if (move.buttons === 0) {
				finish(true); // released where this window did not see it
				return;
			}

			this.pointer = this.toViewport(move);
			if (!this.gesture) {
				if (Math.hypot(this.pointer.x - from.x, this.pointer.y - from.y) < threshold) {
					return;
				}
				begin();
			}
			EventHelper.stop(move, true);
			this.requestTick();
		}, true));

		store.add(addDisposableListener(targetWindow, EventType.POINTER_UP, (up: PointerEvent) => {
			if (up.pointerId !== e.pointerId) {
				return;
			}
			if (this.gesture) {
				this.pointer = this.toViewport(up);
				EventHelper.stop(up, true);
				this.swallowClick(targetWindow);
				finish(true);
			} else {
				finish(false);
				click?.();
			}
		}, true));

		store.add(addDisposableListener(targetWindow, 'pointercancel', () => finish(false), true));
		store.add(addDisposableListener(targetWindow, EventType.BLUR, () => finish(true)));
		store.add(addDisposableListener(targetWindow, EventType.KEY_DOWN, (key: KeyboardEvent) => {
			if (key.key === 'Escape' && this.gesture) {
				EventHelper.stop(key, true);
				this.swallowClick(targetWindow);
				finish(false);
			}
		}, true));

		if (threshold === 0) {
			begin();
		}
	}

	/**
	 * The release of a drag also clicks what is under the pointer, such as closing an editor by the middle button.
	 */
	private swallowClick(targetWindow: Window): void {
		const store = new DisposableStore();
		for (const type of [EventType.CLICK, EventType.AUXCLICK]) {
			store.add(addDisposableListener(targetWindow, type, e => EventHelper.stop(e, true), true));
		}
		setTimeout(() => store.dispose(), 0);
	}

	private startPan(from: ICanvasPoint): ICanvasGesture {
		this.motion = undefined;
		this.shield.classList.add('panning');
		const world = toCanvasWorld(this._camera, from);
		return {
			update: () => {
				// What was pressed on stays under the pointer, also while a wheel zooms meanwhile
				this.setCamera(anchorCanvasCamera(world, this.pointer, this._camera.scale));
				return false;
			},
			end: () => { }
		};
	}

	/**
	 * The window whose title is at a position, unless another one covers it there.
	 */
	private findTitleAt(at: ICanvasPoint, except: ICanvasWindow): ICanvasWindow | undefined {
		const top = this.visibleWindows
			.filter(({ rect }) => at.x >= rect.x && at.x <= rect.x + rect.width && at.y >= rect.y && at.y <= rect.y + rect.height)
			.filter(window => window !== except)
			.sort((a, b) => b.order - a.order)[0];
		return top && at.y <= top.rect.y + TITLE_HEIGHT && except.view.canJoin(top.view) ? top : undefined;
	}

	private startMove(window: ICanvasWindow, from: ICanvasPoint, joins = false): ICanvasGesture {
		this.motion = undefined;
		this.landings.delete(window);
		const start = window.live ?? window.rect;
		const grab = toCanvasWorld(this._camera, from);
		let into: ICanvasWindow | undefined;
		const setInto = (target: ICanvasWindow | undefined) => {
			if (into !== target) {
				into?.frame.classList.remove('join-target');
				target?.frame.classList.add('join-target');
				window.frame.classList.toggle('joining', !!target);
				into = target;
			}
		};
		const docks = new CanvasDocks(this.element, side => window.view.getDock?.(side), this.toPage(from));
		let dock: ICanvasDock | undefined;
		const setDock = (target: ICanvasDock | undefined) => {
			docks.show(target);
			window.frame.classList.toggle('docking', !!target);
			dock = target;
		};
		return {
			update: elapsed => {
				setDock(docks.find(this.toPage(this.pointer)) ?? this.findDockBeside(window));
				const pans = !dock && this.panAtEdge(elapsed);
				const at = toCanvasWorld(this._camera, this.pointer);
				window.live = { ...start, x: start.x + at.x - grab.x, y: start.y + at.y - grab.y };
				setInto(joins ? this.findTitleAt(at, window) : undefined);
				this.showLanding(into || dock ? undefined : snapCanvasRect(window.live, this.getMinimumSize(window.view)));
				return pans;
			},
			end: commit => {
				const target = into;
				const targetDock = dock;
				setInto(undefined);
				setDock(undefined);
				docks.dispose();
				if (commit && (target || targetDock)) {
					this.settle(window, window.rect); // where it stays if it cannot go there
					if (targetDock) {
						targetDock.dock();
					} else if (target) {
						window.view.join(target.view);
					}
				} else {
					this.land(window, commit ? snapCanvasRect(window.live ?? start, this.getMinimumSize(window.view)) : window.rect);
				}
			}
		};
	}

	/**
	 * What takes a window that the pointer has beside the canvas, such as a side bar.
	 */
	private findDockBeside(window: ICanvasWindow): ICanvasDock | undefined {
		const { x, y } = this.pointer;
		if (!window.view.getDockAt || x >= 0 && y >= 0 && x <= this.size.width && y <= this.size.height) {
			return undefined;
		}

		const at = this.toPage(this.pointer);
		const target = this.element.ownerDocument.elementFromPoint(at.clientX, at.clientY);
		return target ? window.view.getDockAt(target, at) : undefined;
	}

	private startMoveIcon(window: ICanvasWindow, from: ICanvasPoint): ICanvasGesture {
		this.motion = undefined;
		const icon = window.icon!;
		const start = icon.at;
		const grab = toCanvasWorld(this._camera, from);
		const snapped = () => ({ x: snapToCanvasGrid((icon.live ?? start).x), y: snapToCanvasGrid((icon.live ?? start).y) });
		icon.element.classList.add('lifted');
		return {
			update: elapsed => {
				const pans = this.panAtEdge(elapsed);
				const at = toCanvasWorld(this._camera, this.pointer);
				icon.live = { x: start.x + at.x - grab.x, y: start.y + at.y - grab.y };
				this.placeIcon(icon);
				this.showLanding({ ...snapped(), ...CANVAS_ICON_SIZE });
				return pans;
			},
			end: commit => {
				if (commit) {
					// The window opens where its icon went
					icon.at = snapped();
					window.rect = { ...window.rect, x: window.rect.x + icon.at.x - start.x, y: window.rect.y + icon.at.y - start.y };
					this.renderWindow(window);
				}
				icon.live = undefined;
				icon.element.classList.remove('lifted');
				this.placeIcon(icon);
				this.showLanding(undefined);
			}
		};
	}

	private startResize(window: ICanvasWindow, from: ICanvasPoint): ICanvasGesture {
		this.motion = undefined;
		this.landings.delete(window);
		this.shield.classList.add('resizing');
		const start = window.live ?? window.rect;
		const grab = toCanvasWorld(this._camera, from);
		const minimum = this.getMinimumSize(window.view);
		return {
			update: elapsed => {
				const pans = this.panAtEdge(elapsed);
				const at = toCanvasWorld(this._camera, this.pointer);
				window.live = { ...start, width: Math.max(minimum.width, start.width + at.x - grab.x), height: Math.max(minimum.height, start.height + at.y - grab.y) };
				this.showLanding(snapCanvasRect(window.live, minimum));
				return pans;
			},
			end: commit => this.land(window, commit ? snapCanvasRect(window.live ?? start, minimum) : window.rect)
		};
	}

	private startPick(e: PointerEvent, pick: (e: ICanvasPoint) => ICanvasPoint): void {
		EventHelper.stop(e, true);
		if (this.tracking.value) {
			return;
		}

		this.track(e, 0, () => {
			this.motion = undefined;
			return {
				update: () => {
					const { clientX, clientY } = this.toPage(this.pointer);
					const world = pick({ x: clientX, y: clientY });
					this.setCamera(anchorCanvasCamera(world, { x: this.size.width / 2, y: this.size.height / 2 }, this._camera.scale));
					return false;
				},
				end: () => { }
			};
		});
	}

	/**
	 * Pans while the pointer drags a window at an edge, faster the further out. Returns whether it does.
	 */
	private panAtEdge(elapsed: number): boolean {
		const speed = (position: number, size: number) => {
			const depth = position < EDGE_PAN_SIZE ? position - EDGE_PAN_SIZE : position > size - EDGE_PAN_SIZE ? position - size + EDGE_PAN_SIZE : 0;
			return clamp(depth / EDGE_PAN_SIZE, -1, 1) * EDGE_PAN_SPEED;
		};
		const x = speed(this.pointer.x, this.size.width);
		const y = speed(this.pointer.y, this.size.height);
		if (!x && !y) {
			return false;
		}

		this.setCamera({ ...this._camera, x: this._camera.x - x * elapsed / 1000, y: this._camera.y - y * elapsed / 1000 });
		return true;
	}

	/**
	 * Shows where a window lands, or hides it.
	 */
	private showLanding(rect: ICanvasRect | undefined): void {
		this.landing.classList.toggle('visible', !!rect);
		if (rect) {
			this.landing.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
			this.landing.style.width = `${rect.width}px`;
			this.landing.style.height = `${rect.height}px`;
		}
	}

	/**
	 * The rect that a window gets which is dropped at a position in the page: with its title under the pointer.
	 */
	getDropRect(at: IPagePosition, size: ICanvasSize): ICanvasRect {
		const { x, y } = this.toWorld(at);
		return snapCanvasRect({ ...size, x: x - CANVAS_GRID * 3, y: y - CANVAS_GRID / 2 });
	}

	/**
	 * While something is dragged from elsewhere, shows where its window goes, or hides that.
	 */
	showDrop(at: IPagePosition | undefined, size: ICanvasSize): void {
		this.element.classList.toggle('dropping', !!at);
		this.showLanding(at && this.getDropRect(at, size));
	}

	//#endregion

	//#region Camera

	private motion: ICameraMotion | undefined;
	/** Where the motion ends, for what happens meanwhile to go on from there. */
	private motionTarget: ICanvasCamera | undefined;
	private zoomTarget: number | undefined;
	private lastZoomPoint: ICanvasPoint | undefined;

	/** Shows what another camera shows, right away. */
	showCamera(camera: ICanvasCamera): void {
		this.motion = undefined;
		this.setCamera(camera);
	}

	private setCamera(camera: ICanvasCamera): void {
		this._camera = camera;
		this.cameraChanged = true;
		this.requestTick();
	}

	private zoomedCamera(scale: number, point: ICanvasPoint): ICanvasCamera {
		return anchorCanvasCamera(toCanvasWorld(this._camera, point), point, clampCanvasScale(scale));
	}

	private centeredCamera(rect: ICanvasRect): ICanvasCamera {
		const fits = rect.width <= this.size.width && rect.height <= this.size.height;
		return fits ? fitInCanvas(this.size, rect, 1, 0) : revealInCanvas({ x: 0, y: 0, scale: 1 }, this.size, rect);
	}

	/**
	 * Zooms smoothly to a scale, with what is at `point` staying there.
	 */
	private zoomTo(scale: number, point: ICanvasPoint): void {
		if (this.accessibilityService.isMotionReduced()) {
			this.setCamera(this.zoomedCamera(scale, point));
			return;
		}

		this.motion = {
			advance: elapsed => {
				const distance = Math.log(scale / this._camera.scale);
				const arrived = Math.abs(distance) < 0.002;
				this._camera = this.zoomedCamera(arrived ? scale : this._camera.scale * Math.exp(distance * (1 - Math.exp(-elapsed / ZOOM_TIME_CONSTANT))), point);
				return !arrived;
			}
		};
		this.zoomTarget = scale;
		this.motionTarget = this.zoomedCamera(scale, point);
		this.requestTick();
	}

	private flyTo(target: ICanvasCamera): void {
		const from = this._camera;
		if (Math.abs(target.x - from.x) < 1 && Math.abs(target.y - from.y) < 1 && target.scale === from.scale) {
			return;
		}
		if (this.accessibilityService.isMotionReduced()) {
			this.setCamera(target);
			return;
		}

		// Between the centers of what both cameras show, so that it goes straight there while the scale changes too
		const middle = { x: this.size.width / 2, y: this.size.height / 2 };
		const start = toCanvasWorld(from, middle);
		const end = toCanvasWorld(target, middle);
		let time = 0;
		this.motion = {
			advance: elapsed => {
				time = Math.min(1, time + elapsed / FLIGHT_DURATION);
				const t = easeOut(time);
				this._camera = time === 1 ? target : anchorCanvasCamera(
					{ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t },
					middle,
					from.scale * Math.pow(target.scale / from.scale, t)
				);
				return time < 1;
			}
		};
		this.zoomTarget = undefined;
		this.motionTarget = target;
		this.requestTick();
	}

	zoomBySteps(steps: number): void {
		this.zoomTo(stepCanvasScale(this.zoomTarget ?? this._camera.scale, steps), { x: this.size.width / 2, y: this.size.height / 2 });
	}

	resetZoom(): void {
		this.zoomTo(1, { x: this.size.width / 2, y: this.size.height / 2 });
	}

	showAll(): void {
		this.flyToAll(this.getTaken());
	}

	/**
	 * Shows all of some rects, none of them under the map.
	 */
	private flyToAll(rects: readonly ICanvasRect[]): void {
		const bounds = getCanvasBounds(rects);
		if (!bounds) {
			return;
		}

		const { width, height } = this.size;
		const map = this.minimap.getSize();
		const isCovered = (camera: ICanvasCamera) => {
			const { x, y } = toCanvasWorld(camera, { x: width - map.width, y: height - map.height });
			return rects.some(rect => rect.x + rect.width > x && rect.y + rect.height > y);
		};
		const whole = fitInCanvas(this.size, bounds);
		const beside = [fitInCanvas({ width: width - map.width, height }, bounds), fitInCanvas({ width, height: height - map.height }, bounds)];
		this.flyTo(isCovered(whole) ? beside.sort((a, b) => b.scale - a.scale)[0] : whole);
	}

	/**
	 * Runs what changes where the canvas is in the page, such as showing a side bar for a window that is dropped there, with
	 * the windows staying where the user sees them.
	 */
	withoutShift(run: () => void): void {
		const before = this.getOrigin();
		run();
		this.origin = undefined;
		const after = this.getOrigin();
		if (!this.backdrop && (before.x !== after.x || before.y !== after.y)) {
			this.motion = undefined;
			this.setCamera({ ...this._camera, x: this._camera.x + before.x - after.x, y: this._camera.y + before.y - after.y });
		}
	}

	//#endregion

	//#region Rendering

	private readonly landings = new Map<ICanvasWindow, { readonly from: ICanvasRect; readonly to: ICanvasRect; time: number }>();
	private readonly frame = this._register(new MutableDisposable());
	private readonly restScheduler = this._register(new RunOnceScheduler(() => this.rest(), 120));
	private lastTick: number | undefined;
	private cameraChanged = true;
	private resting = true;
	private handledWindows = 0;

	private requestTick(): void {
		if (!this.frame.value) {
			this.frame.value = scheduleAtNextAnimationFrame(getWindow(this.element), () => {
				this.frame.clear();
				this.tick();
			});
		}
	}

	/**
	 * One frame: everything that events asked for since the last one happens here, once.
	 */
	private tick(): void {
		const now = performance.now();
		const elapsed = this.lastTick === undefined ? 16 : Math.min(50, now - this.lastTick);
		let goesOn = false;

		if (this.motion) {
			this.cameraChanged = true;
			if (this.motion.advance(elapsed)) {
				goesOn = true;
			} else {
				this.motion = undefined;
			}
		}
		if (!this.motion) {
			this.motionTarget = undefined;
			this.zoomTarget = undefined;
		}

		if (this.gesture?.update(elapsed)) {
			goesOn = true;
		}

		for (const [window, landing] of this.landings) {
			landing.time = Math.min(1, landing.time + elapsed / LANDING_DURATION);
			const t = easeOut(landing.time);
			const between = (from: number, to: number) => from + (to - from) * t;
			window.live = {
				x: between(landing.from.x, landing.to.x),
				y: between(landing.from.y, landing.to.y),
				width: between(landing.from.width, landing.to.width),
				height: between(landing.from.height, landing.to.height)
			};
			if (landing.time === 1) {
				this.landings.delete(window);
				this.settle(window, landing.to);
			} else {
				goesOn = true;
			}
		}

		for (const window of this.windows.values()) {
			if (window.live) {
				this.renderWindow(window);
			}
		}

		if (this.cameraChanged) {
			this.cameraChanged = false;
			if (this.resting) {
				this.resting = false;
				this.element.classList.add('moving');
			}
			this.renderCamera();
		}
		if (!this.resting) {
			this.restScheduler.schedule();
		}

		this.minimap.render(
			this.visibleWindows.map(window => window.live ?? window.rect),
			Array.from(this.windows.values()).flatMap(({ icon }) => icon ? [{ ...(icon.live ?? icon.at), ...CANVAS_ICON_SIZE }] : []),
			this._camera,
			this.size
		);

		if (goesOn) {
			this.lastTick = now;
			this.requestTick();
		} else {
			this.lastTick = undefined;
		}
	}

	/**
	 * Once nothing moves anymore, the text of the windows gets sharp at the scale they show at.
	 */
	private rest(): void {
		if (this.gesture || this.motion || this.landings.size) {
			this.restScheduler.schedule();
			return;
		}

		// Pinching hardly ever ends at exactly 100%, where everything is sharpest
		if (this._camera.scale !== 1 && Math.abs(this._camera.scale - 1) < 0.04) {
			this.zoomTo(1, this.lastZoomPoint ?? { x: this.size.width / 2, y: this.size.height / 2 });
			return;
		}

		const ratio = getWindow(this.element).devicePixelRatio;
		this._camera = { ...this._camera, x: Math.round(this._camera.x * ratio) / ratio, y: Math.round(this._camera.y * ratio) / ratio };
		this.resting = true;
		this.element.classList.remove('moving');
		this.renderCamera();
	}

	private renderCamera(): void {
		const { x, y, scale } = this._camera;
		const native = this.resting && scale === 1;
		this.world.style.left = native ? `${x}px` : '0';
		this.world.style.top = native ? `${y}px` : '0';
		this.world.style.transform = native ? '' : `translate(${x}px, ${y}px) scale(${scale})`;
		this.element.classList.toggle('overview', scale < CANVAS_OVERVIEW_SCALE);
		for (const { icon } of this.windows.values()) {
			if (icon) {
				this.placeIcon(icon);
			}
		}
		if (this.resting) {
			this.renderHandles();
		}

		const spacing = getCanvasDotSpacing(scale) * scale;
		this.dots.style.backgroundSize = `${spacing}px ${spacing}px`;
		this.dots.style.backgroundPosition = `${x % spacing - spacing / 2}px ${y % spacing - spacing / 2}px`;
	}

	/**
	 * Keeps what the pointer takes hold of as large as at 100%. Set on each element and only at rest: a custom property that
	 * the windows inherit costs a style update of all their elements.
	 */
	private renderHandles(): void {
		const scale = String(this._camera.scale);
		if (this.landing.style.getPropertyValue('--canvas-scale') === scale && this.handledWindows === this.windows.size) {
			return;
		}

		this.handledWindows = this.windows.size;
		this.landing.style.setProperty('--canvas-scale', scale);
		for (const { resizeHandle } of this.windows.values()) {
			resizeHandle.style.setProperty('--canvas-scale', scale);
		}
	}

	private renderWindow(window: ICanvasWindow): void {
		const { frame, rect, live } = window;
		if (window === this.backdrop) {
			Object.assign(frame.style, { left: '0', top: '0', width: `${this.size.width}px`, height: `${this.size.height}px`, transform: '' });
			this.layoutView(window, this.size, { x: 0, y: 0 }, 0);
			return;
		}

		const shown = live ?? rect;
		frame.style.left = `${rect.x}px`;
		frame.style.top = `${rect.y}px`;
		frame.style.width = `${shown.width}px`;
		frame.style.height = `${shown.height}px`;
		frame.style.transform = live ? `translate(${live.x - rect.x}px, ${live.y - rect.y}px)` : '';
		frame.classList.toggle('lifted', !!live);
		this.layoutView(window, shown, shown, 1);
	}

	private layoutView(window: ICanvasWindow, size: ICanvasSize, at: ICanvasPoint, border: number): void {
		if (!this.size.width || window.laidOut?.width === size.width && window.laidOut.height === size.height) {
			return;
		}

		window.laidOut = { width: size.width, height: size.height };
		window.view.layout(
			Math.max(0, size.width - border * 2),
			Math.max(0, size.height - border * 2),
			this.position.top + this._camera.y + at.y * this._camera.scale + border,
			this.position.left + this._camera.x + at.x * this._camera.scale + border
		);
	}

	private land(window: ICanvasWindow, to: ICanvasRect): void {
		if (!window.live || this.accessibilityService.isMotionReduced()) {
			this.settle(window, to);
			return;
		}

		this.landings.set(window, { from: window.live, to, time: 0 });
		this.requestTick();
	}

	private settle(window: ICanvasWindow, rect: ICanvasRect): void {
		window.rect = rect;
		window.live = undefined;
		this.showLanding(undefined);
		this.renderWindow(window);
	}

	/**
	 * Keeps focus from scrolling what the canvas is in, which changes as the parts of the workbench are arranged.
	 */
	private clipAncestors(): void {
		for (let ancestor = this.element.parentElement; ancestor && !ancestor.classList.contains('monaco-workbench'); ancestor = ancestor.parentElement) {
			ancestor.classList.add('canvas-ancestor');
		}
	}

	layout(width: number, height: number, top: number, left: number): void {
		const first = !this.size.width;
		this.size = { width, height };
		this.position = { top, left };
		this.origin = undefined;
		this.element.style.width = `${width}px`;
		this.element.style.height = `${height}px`;
		this.clipAncestors();

		if (first) {
			for (const window of this.windows.values()) {
				if (window.placed) {
					this.renderWindow(window);
				}
			}
			this.renderCamera();
			updateOverlayHosts(this.element);
		}
		if (this.backdrop) {
			this.renderWindow(this.backdrop);
		}
		this.requestTick();
	}

	//#endregion
}
