/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { Direction } from '../../../../../base/browser/ui/grid/grid.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { anchorCanvasCamera, arrangeCanvas, CANVAS_GRID, CANVAS_ICON_SIZE, CANVAS_MAX_SCALE, CANVAS_MIN_SCALE, findCanvasNeighbor, fitInCanvas, getCanvasDotSpacing, ICanvasCamera, ICanvasRect, isMouseWheelInput, placeCanvasIcon, placeInCanvas, revealInCanvas, snapCanvasRect, stepCanvasScale, toCanvasWorld } from '../../../../browser/parts/canvas/canvasModel.js';

suite('CanvasModel', () => {

	ensureNoDisposablesAreLeakedInTestSuite();

	const viewport = { width: 1000, height: 800 };
	const cells = (x: number, y: number, width: number, height: number): ICanvasRect => ({ x: x * CANVAS_GRID, y: y * CANVAS_GRID, width: width * CANVAS_GRID, height: height * CANVAS_GRID });

	test('zooming keeps what is under the pointer there', () => {
		let camera: ICanvasCamera = { x: 37, y: -112, scale: 1 };
		const point = { x: 613, y: 287 };
		const before = toCanvasWorld(camera, point);
		for (const steps of [1, 1, 1, -5, 2, 7, -3]) {
			camera = anchorCanvasCamera(toCanvasWorld(camera, point), point, stepCanvasScale(camera.scale, steps));
		}
		const after = toCanvasWorld(camera, point);

		assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 1e-9, `moved to ${after.x}, ${after.y}`);
	});

	test('notches of the wheel lead back to exactly 100%', () => {
		const walk = (scale: number, steps: number[]) => steps.reduce((scale, step) => stepCanvasScale(scale, step), scale);

		assert.deepStrictEqual({
			inAndOut: walk(1, [1, 1, 1, -1, -1, -1]),
			fromBetweenLevels: walk(1.03, [1, -1]),
			partsOfNotches: walk(1, [0.25, 0.25, 0.25, 0.25, -1]),
			pastTheLimits: [walk(1, new Array(40).fill(1)), walk(1, new Array(40).fill(-1))],
			backFromTheLimit: walk(CANVAS_MIN_SCALE, new Array(17).fill(1)),
		}, {
			inAndOut: 1,
			fromBetweenLevels: 1,
			partsOfNotches: 1,
			pastTheLimits: [CANVAS_MAX_SCALE, CANVAS_MIN_SCALE],
			backFromTheLimit: 1,
		});
	});

	test('windows land on the grid, not smaller than they can be', () => {
		assert.deepStrictEqual([
			snapCanvasRect({ x: 13, y: -11, width: 500, height: 301 }),
			snapCanvasRect({ x: 0, y: 0, width: 10, height: 10 }, { width: 250, height: 145 }),
		], [
			{ x: 24, y: 0, width: 504, height: 312 },
			{ x: 0, y: 0, width: 264, height: 168 },
		]);
	});

	test('a window opens beside its source, or in the closest free place', () => {
		const source = cells(0, 0, 20, 10);
		const size = cells(0, 0, 20, 10);
		const place = (direction: Direction, ...others: ICanvasRect[]) => {
			const { x, y } = placeInCanvas(size, source, direction, others);
			return [x / CANVAS_GRID, y / CANVAS_GRID];
		};

		assert.deepStrictEqual({
			right: place(Direction.Right),
			down: place(Direction.Down),
			left: place(Direction.Left),
			up: place(Direction.Up),
			rightIsTaken: place(Direction.Right, cells(21, 0, 20, 10)),
			rightAndBelowAreTaken: place(Direction.Right, cells(21, 0, 20, 10), cells(21, 11, 20, 10)),
		}, {
			right: [21, 0],
			down: [0, 11],
			left: [-21, 0],
			up: [0, -11],
			rightIsTaken: [21, 11],
			rightAndBelowAreTaken: [21, -11],
		});
	});

	test('windows never open on top of others', () => {
		const windows = [cells(0, 0, 30, 22)];
		for (let i = 0; i < 40; i++) {
			windows.push(placeInCanvas(cells(0, 0, 10 + i % 7 * 5, 6 + i % 5 * 4), windows[i % 4 === 0 ? 0 : i], [Direction.Right, Direction.Down, Direction.Left, Direction.Up][i % 3], windows));
		}

		const overlapping = windows.flatMap((a, i) => windows.slice(i + 1).filter(b => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height));
		assert.deepStrictEqual(overlapping, []);
	});

	test('an icon goes where its window was, or as close as nothing covers it', () => {
		const place = (...taken: ICanvasRect[]) => {
			const { x, y } = placeCanvasIcon({ x: 0, y: 0 }, taken);
			return [x / CANVAS_GRID, y / CANVAS_GRID];
		};

		assert.deepStrictEqual({
			free: place(),
			anotherIcon: place({ x: 0, y: 0, ...CANVAS_ICON_SIZE }),
			underWindow: place(cells(-2, -10, 30, 22)),
			crowded: place(cells(-2, -10, 30, 22), cells(-10, -10, 8, 22)),
		}, {
			free: [0, 0],
			anotherIcon: [4, 0],
			underWindow: [-6, 0],
			crowded: [0, 12],
		});
	});

	test('arranges windows in rows, in the order they are read', () => {
		const arrange = (...rects: ICanvasRect[]) => arrangeCanvas(rects, 2).map(({ x, y, width, height }) => [x, y, width, height].map(value => value / CANVAS_GRID));

		assert.deepStrictEqual({
			none: arrange(),
			overlapping: arrange(cells(5, 5, 20, 10), cells(0, 0, 20, 10), cells(3, 1, 20, 10), cells(1, 30, 30, 10)),
		}, {
			none: [],
			overlapping: [[0, 11, 20, 10], [0, 0, 20, 10], [21, 0, 20, 10], [0, 22, 30, 10]],
		});
	});

	test('revealing moves the camera as little as needed', () => {
		const camera = { x: 0, y: 0, scale: 1 };
		const reveal = (rect: ICanvasRect, from: ICanvasCamera = camera) => {
			const { x, y } = revealInCanvas(from, viewport, rect);
			return [x, y];
		};

		assert.deepStrictEqual({
			inView: reveal({ x: 100, y: 100, width: 300, height: 200 }),
			offRight: reveal({ x: 900, y: 100, width: 300, height: 200 }),
			offTopLeft: reveal({ x: -500, y: -90, width: 300, height: 200 }),
			tooLarge: reveal({ x: 100, y: 0, width: 3000, height: 200 }),
			scaled: reveal({ x: 2000, y: 100, width: 400, height: 200 }, { x: 0, y: 0, scale: 0.5 }),
		}, {
			inView: [0, 0],
			offRight: [-224, 0],
			offTopLeft: [524, 114],
			tooLarge: [-76, 24],
			scaled: [-224, 0],
		});
	});

	test('fits everything in the viewport, without enlarging it', () => {
		assert.deepStrictEqual([
			fitInCanvas(viewport, { x: 0, y: 0, width: 100, height: 100 }),
			fitInCanvas(viewport, { x: 0, y: 0, width: 1808, height: 100 }),
		], [
			{ x: 450, y: 350, scale: 1 },
			{ x: 48, y: 375, scale: 0.5 },
		]);
	});

	test('finds the neighbors of a window', () => {
		const names = new Map<ICanvasRect, string>([
			[cells(0, 0, 20, 10), 'source'],
			[cells(21, 0, 20, 10), 'right'],
			[cells(42, 0, 20, 10), 'further right'],
			[cells(2, 11, 20, 10), 'below'],
		]);
		const windows = Array.from(names.keys());
		const find = (direction: Direction, wrap = false) => names.get(findCanvasNeighbor(windows[0], windows, direction, wrap)!);

		assert.deepStrictEqual({
			right: find(Direction.Right), down: find(Direction.Down), left: find(Direction.Left), up: find(Direction.Up), wrappedLeft: find(Direction.Left, true)
		}, {
			right: 'right', down: 'below', left: undefined, up: undefined, wrappedLeft: 'further right'
		});
	});

	test('tells a mouse wheel from a trackpad', () => {
		const wheel = (deltaY: number, options: { deltaX?: number; deltaMode?: number; zoom?: number } = {}) => {
			const zoom = options.zoom ?? 1;
			return isMouseWheelInput({ deltaX: (options.deltaX ?? 0) / zoom, deltaY: deltaY / zoom, deltaMode: options.deltaMode ?? 0, wheelDeltaY: -Math.round(deltaY * 3) / zoom }, zoom);
		};

		assert.deepStrictEqual({
			macSlowNotch: wheel(4.000244140625),
			macFastNotch: wheel(-52.0001220703125),
			macNotchInZoomedWindow: wheel(4.000244140625, { zoom: 1.2 }),
			windowsNotch: isMouseWheelInput({ deltaX: 0, deltaY: 100, deltaMode: 0, wheelDeltaY: -120 }, 1),
			lines: wheel(3, { deltaMode: 1 }),
			trackpad: [1, -2, 7, 31].map(delta => wheel(delta)),
			trackpadInZoomedWindow: [1, -2, 7, 31].map(delta => wheel(delta, { zoom: 1.2 })),
			trackpadDiagonal: wheel(4, { deltaX: 3 }),
		}, {
			macSlowNotch: true,
			macFastNotch: true,
			macNotchInZoomedWindow: true,
			windowsNotch: true,
			lines: true,
			trackpad: [false, false, false, false],
			trackpadInZoomedWindow: [false, false, false, false],
			trackpadDiagonal: false,
		});
	});

	test('the dots of the background never run together', () => {
		assert.deepStrictEqual([2, 1, 0.6, 0.5, 0.2].map(scale => getCanvasDotSpacing(scale) * scale), [48, 24, 24 * 0.6, 24, 19.200000000000003]);
	});
});
