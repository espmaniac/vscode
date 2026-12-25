/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/canvasDocks.css';
import { $, append } from '../../../../base/browser/dom.js';
import { Direction } from '../../../../base/browser/ui/grid/grid.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../base/common/themables.js';

/** A position in the page, such as the one of a mouse event. */
export interface IPagePosition {
	readonly clientX: number;
	readonly clientY: number;
}

export interface IPageRect {
	readonly left: number;
	readonly top: number;
	readonly width: number;
	readonly height: number;
}

/**
 * A place beside the canvas that takes a window: a part of the workbench, or one next to the canvas in the editor area.
 */
export interface ICanvasDock {
	/** What the window takes there, to show it before the window is dropped. */
	readonly area: IPageRect;
	readonly label: string;
	dock(): void;
}

const SIDES: readonly { readonly side: Direction; readonly name: string; readonly icon: ThemeIcon }[] = [
	{ side: Direction.Left, name: 'left', icon: Codicon.layoutSidebarLeftDock },
	{ side: Direction.Right, name: 'right', icon: Codicon.layoutSidebarRightDock },
	{ side: Direction.Up, name: 'top', icon: Codicon.layoutPanelDock },
	{ side: Direction.Down, name: 'bottom', icon: Codicon.layoutPanelDock }
];

/** How large a guide is, and how far from the edge of the canvas, in pixels. The style sheet has the same. */
const GUIDE_SIZE = 40;
const GUIDE_MARGIN = 12;

/** How far beside a guide it still takes the pointer, in pixels. */
const GUIDE_REACH = 8;

export function containsPosition({ left, top, width, height }: IPageRect, { clientX, clientY }: IPagePosition): boolean {
	return clientX >= left && clientX <= left + width && clientY >= top && clientY <= top + height;
}

/**
 * The part of a rect at one of its sides, `size` pixels deep.
 */
export function getSideOf({ left, top, width, height }: IPageRect, side: Direction, size: number): IPageRect {
	switch (side) {
		case Direction.Left: return { left, top, width: size, height };
		case Direction.Right: return { left: left + width - size, top, width: size, height };
		case Direction.Up: return { left, top, width, height: size };
		case Direction.Down: return { left, top: top + height - size, width, height: size };
	}
}

/**
 * While a window is dragged, shows a guide at each side of the canvas that has a place for it, and what the window takes
 * where the pointer is.
 */
export class CanvasDocks extends Disposable {

	private readonly guides: { readonly side: Direction; readonly element: HTMLElement; readonly reach: IPageRect; entered: boolean }[] = [];
	private readonly preview: HTMLElement;
	private readonly label: HTMLElement;
	private shown: ICanvasDock | undefined;

	constructor(
		canvas: HTMLElement,
		private readonly getDock: (side: Direction) => ICanvasDock | undefined,
		from: IPagePosition,
		/** Whether the guides are what a native drag is over, rather than what is below them. */
		takesDrags = false
	) {
		super();

		const { left, top, width, height } = canvas.getBoundingClientRect();
		const guides = append(canvas, $('.canvas-dock-guides', { 'aria-hidden': 'true' }));
		guides.classList.toggle('takes-drags', takesDrags);
		this._register(toDisposable(() => guides.remove()));
		for (const { side, name, icon } of SIDES) {
			if (!getDock(side)) {
				continue;
			}

			const element = append(guides, $(`.canvas-dock-guide.${name}`));
			append(element, $('span')).classList.add(...ThemeIcon.asClassNameArray(icon));
			const x = side === Direction.Left ? GUIDE_MARGIN : side === Direction.Right ? width - GUIDE_MARGIN - GUIDE_SIZE : (width - GUIDE_SIZE) / 2;
			const y = side === Direction.Up ? GUIDE_MARGIN : side === Direction.Down ? height - GUIDE_MARGIN - GUIDE_SIZE : (height - GUIDE_SIZE) / 2;
			const reach = { left: left + x - GUIDE_REACH, top: top + y - GUIDE_REACH, width: GUIDE_SIZE + GUIDE_REACH * 2, height: GUIDE_SIZE + GUIDE_REACH * 2 };

			// One that shows up under the pointer was not aimed at
			this.guides.push({ side, element, reach, entered: !containsPosition(reach, from) });
		}

		// Not in the canvas, as the place may be beside it
		this.preview = append(canvas.closest<HTMLElement>('.monaco-workbench') ?? canvas, $('.canvas-dock-preview', { 'aria-hidden': 'true' }));
		this.label = append(this.preview, $('span.canvas-dock-preview-label'));
		this._register(toDisposable(() => this.preview.remove()));
	}

	/**
	 * The place of the guide at a position.
	 */
	find(at: IPagePosition): ICanvasDock | undefined {
		let found: ICanvasDock | undefined;
		for (const guide of this.guides) {
			const contains = containsPosition(guide.reach, at);
			if (!contains) {
				guide.entered = true;
			}
			const active = contains && guide.entered;
			guide.element.classList.toggle('active', active);
			if (active) {
				found = this.getDock(guide.side);
			}
		}

		return found;
	}

	/**
	 * Shows what a window takes in a place, or nothing.
	 */
	show(dock: ICanvasDock | undefined): void {
		if (dock) {
			// It appears where it is, and only then goes from one place to the next
			this.preview.classList.toggle('moves', !!this.shown);
			const { left, top, width, height } = dock.area;
			Object.assign(this.preview.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
			this.label.textContent = dock.label;
		}
		this.preview.classList.toggle('visible', !!dock);
		this.shown = dock;
	}
}
