/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Direction } from '../../../../base/browser/ui/grid/grid.js';

/**
 * The geometry of the canvas: positions in the world the windows are in, the camera that shows a piece of it in the
 * viewport, and where windows go. Nothing here knows the DOM.
 */

export interface ICanvasPoint {
	readonly x: number;
	readonly y: number;
}

export interface ICanvasSize {
	readonly width: number;
	readonly height: number;
}

export interface ICanvasRect extends ICanvasPoint, ICanvasSize { }

/**
 * Where the origin of the world is in the viewport, and how large the world shows.
 */
export interface ICanvasCamera extends ICanvasPoint {
	readonly scale: number;
}

/** Windows start and end on multiples of this, in world pixels. */
export const CANVAS_GRID = 24;

export const CANVAS_MIN_SCALE = 0.2;
export const CANVAS_MAX_SCALE = 2;

/** Below this scale the canvas is an overview: windows can be moved and picked, but their content takes no pointer. */
export const CANVAS_OVERVIEW_SCALE = 0.5;

/** One notch of a mouse wheel zooms by this factor. */
export const CANVAS_WHEEL_STEP = 1.1;

export const CANVAS_DEFAULT_WINDOW_SIZE: ICanvasSize = { width: CANVAS_GRID * 30, height: CANVAS_GRID * 22 };
export const CANVAS_MIN_WINDOW_SIZE: ICanvasSize = { width: CANVAS_GRID * 10, height: CANVAS_GRID * 6 };

/** What the icon of a minimized window takes. */
export const CANVAS_ICON_SIZE: ICanvasSize = { width: CANVAS_GRID * 4, height: CANVAS_GRID * 4 };

/** Icons do not show smaller than this, however far the camera is, so that their names stay readable. */
export const CANVAS_MIN_ICON_SCALE = 0.85;

//#region Grid

export function snapToCanvasGrid(value: number): number {
	return Math.round(value / CANVAS_GRID) * CANVAS_GRID + 0; // never -0
}

/**
 * The rect a window lands at: on the grid, and not smaller than `minimum`, rounded up to the grid.
 */
export function snapCanvasRect(rect: ICanvasRect, minimum: ICanvasSize = CANVAS_MIN_WINDOW_SIZE): ICanvasRect {
	const least = (value: number) => Math.ceil(value / CANVAS_GRID) * CANVAS_GRID;
	return {
		x: snapToCanvasGrid(rect.x),
		y: snapToCanvasGrid(rect.y),
		width: Math.max(least(minimum.width), snapToCanvasGrid(rect.width)),
		height: Math.max(least(minimum.height), snapToCanvasGrid(rect.height))
	};
}

/**
 * The distance between two dots of the background, in world pixels: the grid, or a multiple of it while the world shows
 * so small that the dots would run together.
 */
export function getCanvasDotSpacing(scale: number): number {
	let spacing = CANVAS_GRID;
	while (spacing * scale < 14) {
		spacing *= 2;
	}

	return spacing;
}

//#endregion

//#region Camera

export function clampCanvasScale(scale: number): number {
	return Math.min(CANVAS_MAX_SCALE, Math.max(CANVAS_MIN_SCALE, scale));
}

export function toCanvasWorld(camera: ICanvasCamera, point: ICanvasPoint): ICanvasPoint {
	return { x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale };
}

/**
 * The camera of `scale` that shows the world position `world` at `point` of the viewport.
 */
export function anchorCanvasCamera(world: ICanvasPoint, point: ICanvasPoint, scale: number): ICanvasCamera {
	return { x: point.x - world.x * scale, y: point.y - world.y * scale, scale };
}

/**
 * The scale after `steps` notches of the wheel from `scale`, on the levels that notches from 100% reach, so that zooming
 * back always gets to exactly 100%.
 */
export function stepCanvasScale(scale: number, steps: number): number {
	const level = Math.log(scale) / Math.log(CANVAS_WHEEL_STEP) + steps;
	// Parts of a notch, as wheels with a high resolution send them, add up between the levels
	const nearest = Math.round(level);
	return clampCanvasScale(Math.pow(CANVAS_WHEEL_STEP, Math.abs(level - nearest) < 0.02 || Number.isInteger(steps) ? nearest : level));
}

/**
 * The camera that shows `rect`, moved as little as needed. A rect larger than the viewport shows from its top left.
 */
export function revealInCanvas(camera: ICanvasCamera, viewport: ICanvasSize, rect: ICanvasRect, padding = CANVAS_GRID): ICanvasCamera {
	const move = (start: number, size: number, available: number) => {
		const least = padding;
		const most = available - padding - size;
		return most < least ? least - start : start < least ? least - start : start > most ? most - start : 0;
	};
	const left = rect.x * camera.scale + camera.x;
	const top = rect.y * camera.scale + camera.y;

	return {
		x: camera.x + move(left, rect.width * camera.scale, viewport.width),
		y: camera.y + move(top, rect.height * camera.scale, viewport.height),
		scale: camera.scale
	};
}

/**
 * The camera that shows `rect` in the middle of the viewport, as large as it fits, up to `maximumScale`.
 */
export function fitInCanvas(viewport: ICanvasSize, rect: ICanvasRect, maximumScale = 1, padding = CANVAS_GRID * 2): ICanvasCamera {
	const scale = Math.min(maximumScale, clampCanvasScale(Math.min(
		Math.max(1, viewport.width - padding * 2) / Math.max(1, rect.width),
		Math.max(1, viewport.height - padding * 2) / Math.max(1, rect.height)
	)));

	return anchorCanvasCamera(
		{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
		{ x: viewport.width / 2, y: viewport.height / 2 },
		scale
	);
}

//#endregion

//#region Placement

export function getCanvasBounds(rects: readonly ICanvasRect[]): ICanvasRect | undefined {
	if (!rects.length) {
		return undefined;
	}

	const x = Math.min(...rects.map(rect => rect.x));
	const y = Math.min(...rects.map(rect => rect.y));
	return {
		x,
		y,
		width: Math.max(...rects.map(rect => rect.x + rect.width)) - x,
		height: Math.max(...rects.map(rect => rect.y + rect.height)) - y
	};
}

function overlaps(a: ICanvasRect, b: ICanvasRect, gap: number): boolean {
	return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
}

/**
 * The free place for a window of `size` closest to the side `direction` of `source`: right there if it is free, else
 * along the edges of the other windows. It never covers a window.
 */
export function placeInCanvas(size: ICanvasSize, source: ICanvasRect, direction: Direction, others: readonly ICanvasRect[]): ICanvasRect {
	const gap = CANVAS_GRID;
	const beside = (rect: ICanvasRect, side: Direction): ICanvasRect => {
		switch (side) {
			case Direction.Up: return { ...size, x: rect.x, y: rect.y - gap - size.height };
			case Direction.Down: return { ...size, x: rect.x, y: rect.y + rect.height + gap };
			case Direction.Left: return { ...size, x: rect.x - gap - size.width, y: rect.y };
			case Direction.Right: return { ...size, x: rect.x + rect.width + gap, y: rect.y };
		}
	};

	const wanted = beside(source, direction);
	const distance = (rect: ICanvasRect) => Math.hypot(rect.x - wanted.x, rect.y - wanted.y);
	const sides = [Direction.Right, Direction.Down, Direction.Left, Direction.Up];
	const candidates = [wanted, ...[source, ...others].flatMap(rect => sides.map(side => beside(rect, side)))]
		.map(rect => ({ ...rect, x: snapToCanvasGrid(rect.x), y: snapToCanvasGrid(rect.y) }))
		.filter(rect => ![source, ...others].some(other => overlaps(rect, other, 0)))
		.sort((a, b) => distance(a) - distance(b));

	// Beside the outermost window there always is a free place
	return candidates[0] ?? wanted;
}

/**
 * The place for a window closest to `rect` where it covers nothing.
 */
export function placeCanvasWindow(rect: ICanvasRect, taken: readonly ICanvasRect[]): ICanvasRect {
	const covered = taken.find(other => overlaps(rect, other, 0));
	return covered ? placeInCanvas(rect, covered, Direction.Right, taken.filter(other => other !== covered)) : rect;
}

/**
 * The place for an icon closest to `at` that nothing covers.
 */
export function placeCanvasIcon(at: ICanvasPoint, taken: readonly ICanvasRect[]): ICanvasPoint {
	const free = (x: number, y: number) => !taken.some(rect => overlaps({ x, y, ...CANVAS_ICON_SIZE }, rect, 0));
	const start = { x: snapToCanvasGrid(at.x), y: snapToCanvasGrid(at.y) };
	if (free(start.x, start.y)) {
		return start;
	}

	// Where it touches the edges of what is there, which is where the closest free places are
	const xs = [start.x, ...taken.flatMap(rect => [rect.x - CANVAS_ICON_SIZE.width, rect.x + rect.width])].map(snapToCanvasGrid);
	const ys = [start.y, ...taken.flatMap(rect => [rect.y - CANVAS_ICON_SIZE.height, rect.y + rect.height])].map(snapToCanvasGrid);
	let closest: ICanvasPoint | undefined;
	let distance = Infinity;
	for (const x of xs) {
		for (const y of ys) {
			// Of two as close, rather beside than below, and rather after than before
			const candidate = Math.hypot(x - start.x, y - start.y) + (y !== start.y ? 0.5 : 0) + (x < start.x || y < start.y ? 1 : 0);
			if (candidate < distance && free(x, y)) {
				closest = { x, y };
				distance = candidate;
			}
		}
	}

	return closest ?? start;
}

/**
 * Arranges windows in rows from the top left of what they take now, in the order they are read, about as wide as `aspect`
 * asks for. They keep their sizes.
 */
export function arrangeCanvas(rects: readonly ICanvasRect[], aspect: number): ICanvasRect[] {
	const bounds = getCanvasBounds(rects);
	if (!bounds) {
		return [];
	}

	const gap = CANVAS_GRID;
	const area = rects.reduce((sum, rect) => sum + (rect.width + gap) * (rect.height + gap), 0);
	const rowWidth = Math.max(Math.sqrt(area * aspect), ...rects.map(rect => rect.width));

	// Read by rows: what starts within the upper half of a window is beside it
	const byRow = rects.map((rect, index) => ({ rect, index })).sort((a, b) => a.rect.y - b.rect.y);
	const order: typeof byRow = [];
	while (byRow.length) {
		const limit = byRow[0].rect.y + byRow[0].rect.height / 2;
		const row = byRow.filter(({ rect }) => rect.y < limit);
		order.push(...row.sort((a, b) => a.rect.x - b.rect.x));
		byRow.splice(0, row.length);
	}

	const arranged = new Array<ICanvasRect>(rects.length);
	const left = snapToCanvasGrid(bounds.x);
	let x = left;
	let y = snapToCanvasGrid(bounds.y);
	let rowHeight = 0;
	for (const { rect, index } of order) {
		if (x > left && x + rect.width - left > rowWidth) {
			x = left;
			y += rowHeight + gap;
			rowHeight = 0;
		}
		arranged[index] = { ...rect, x, y };
		x += rect.width + gap;
		rowHeight = Math.max(rowHeight, rect.height);
	}

	return arranged;
}

/**
 * The window next to `source` in `direction`, or, when wrapping, the one furthest in the opposite direction.
 */
export function findCanvasNeighbor<T extends ICanvasRect>(source: T, others: readonly T[], direction: Direction, wrap = false): T | undefined {
	const horizontal = direction === Direction.Left || direction === Direction.Right;
	const sign = direction === Direction.Right || direction === Direction.Down ? 1 : -1;
	const center = (rect: ICanvasRect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
	const from = center(source);
	const measured = others.filter(other => other !== source).map(other => {
		const to = center(other);
		const along = (horizontal ? to.x - from.x : to.y - from.y) * sign;
		const across = Math.abs(horizontal ? to.y - from.y : to.x - from.x);
		return { other, along, across };
	});

	// What is more beside than ahead of the window is a neighbor in the other axis
	const ahead = measured.filter(({ along, across }) => along > 0 && along >= across / 2).sort((a, b) => (a.along + a.across * 2) - (b.along + b.across * 2));
	if (ahead.length || !wrap) {
		return ahead[0]?.other;
	}

	return measured.filter(({ along }) => along < 0).sort((a, b) => (a.along + a.across * 2) - (b.along + b.across * 2))[0]?.other;
}

//#endregion

//#region Wheel

/**
 * What of a wheel event tells a mouse wheel from a trackpad.
 */
export interface ICanvasWheelInput {
	readonly deltaX: number;
	readonly deltaY: number;
	readonly deltaMode: number;
	/** The legacy delta of Chromium: 120 for a notch of a mouse wheel. */
	readonly wheelDeltaY?: number;
}

/**
 * Whether a wheel event comes from the notches of a mouse wheel, rather than from a trackpad or another device that
 * scrolls by pixels.
 *
 * @param zoomFactor the zoom of the window, which divides the deltas of its events.
 */
export function isMouseWheelInput(event: ICanvasWheelInput, zoomFactor: number): boolean {
	if (event.deltaMode !== 0) {
		return true; // by lines or pages: only wheels do
	}

	if (event.deltaX !== 0) {
		return false; // a wheel turns in one axis; its horizontal scrolling is not for zooming either
	}

	// A whole number of notches
	const legacy = Math.abs((event.wheelDeltaY ?? 0) * zoomFactor);
	if (legacy >= 119 && Math.abs(legacy / 120 - Math.round(legacy / 120)) < 0.01) {
		return true;
	}

	// macOS accelerates wheels: a notch is a multiple of 0.1 lines in 16.16 fixed point, such as 4.000244140625 pixels,
	// while trackpads send whole pixels
	const pixels = Math.abs(event.deltaY * zoomFactor);
	return Math.abs(pixels - Math.round(pixels)) > 1e-4;
}

//#endregion
