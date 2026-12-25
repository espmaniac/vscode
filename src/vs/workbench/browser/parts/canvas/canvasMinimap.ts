/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, EventType, getWindow } from '../../../../base/browser/dom.js';
import { getDefaultHoverDelegate } from '../../../../base/browser/ui/hover/hoverDelegateFactory.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { localize } from '../../../../nls.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { focusBorder, foreground } from '../../../../platform/theme/common/colorRegistry.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { getCanvasBounds, ICanvasCamera, ICanvasPoint, ICanvasRect, ICanvasSize, toCanvasWorld } from './canvasModel.js';

export interface ICanvasMinimapDelegate {
	zoomIn(): void;
	zoomOut(): void;
	resetZoom(): void;
	showAll(): void;

	/**
	 * Follows the pointer from a press on the map, moving the camera to what `pick` returns for its position in the page.
	 */
	startPick(e: PointerEvent, pick: (point: ICanvasPoint) => ICanvasPoint): void;
}

const MAP_WIDTH = 180;
const MAP_HEIGHT = 112;
const MAP_PADDING = 8;
/** How far the map is from the edges of the canvas. The style sheet has the same. */
const MAP_MARGIN = 12;

interface IMapping {
	readonly left: number;
	readonly top: number;
	readonly scale: number;
}

/**
 * A small map of all windows and of what the camera shows, with the controls of the zoom.
 */
export class CanvasMinimap extends Disposable {

	readonly element: HTMLElement;

	private readonly map: HTMLCanvasElement;
	private readonly zoomLabel: HTMLButtonElement;

	private mapping: IMapping = { left: 0, top: 0, scale: 1 };
	private picking = false;
	private last: { readonly windows: readonly ICanvasRect[]; readonly icons: readonly ICanvasRect[]; readonly camera: ICanvasCamera; readonly size: ICanvasSize } | undefined;

	constructor(
		parent: HTMLElement,
		private readonly delegate: ICanvasMinimapDelegate,
		@IHoverService private readonly hoverService: IHoverService,
		@IThemeService private readonly themeService: IThemeService
	) {
		super();

		this.element = append(parent, $('.canvas-minimap'));
		this.map = append(this.element, $<HTMLCanvasElement>('canvas.canvas-minimap-map', { 'aria-hidden': 'true' }));

		const controls = append(this.element, $('.canvas-minimap-controls'));
		this.addButton(controls, localize('canvas.showAll', "Show All Windows"), () => delegate.showAll(), Codicon.screenFull);
		append(controls, $('.canvas-minimap-gap'));
		this.addButton(controls, localize('canvas.zoomOut', "Zoom Out"), () => delegate.zoomOut(), Codicon.remove);
		this.zoomLabel = this.addButton(controls, localize('canvas.resetZoom', "Zoom to 100%"), () => delegate.resetZoom());
		this.zoomLabel.classList.add('canvas-minimap-zoom');
		this.addButton(controls, localize('canvas.zoomIn', "Zoom In"), () => delegate.zoomIn(), Codicon.add);

		this._register(addDisposableListener(this.map, EventType.POINTER_DOWN, (e: PointerEvent) => this.onPointerDown(e)));
		this._register(themeService.onDidColorThemeChange(() => this.last && this.render(this.last.windows, this.last.icons, this.last.camera, this.last.size)));
	}

	/** What the map takes in the corner of the canvas, with the gap beside it. */
	getSize(): ICanvasSize {
		return { width: this.element.offsetWidth + MAP_MARGIN, height: this.element.offsetHeight + MAP_MARGIN };
	}

	private addButton(parent: HTMLElement, label: string, run: () => void, icon?: ThemeIcon): HTMLButtonElement {
		const button = append(parent, $<HTMLButtonElement>('button.canvas-minimap-button', { type: 'button', 'aria-label': label }));
		if (icon) {
			button.classList.add(...ThemeIcon.asClassNameArray(icon));
		}
		this._register(this.hoverService.setupManagedHover(getDefaultHoverDelegate('element'), button, label));
		this._register(addDisposableListener(button, EventType.CLICK, run));
		// Keeps the focus in the editor
		this._register(addDisposableListener(button, EventType.MOUSE_DOWN, e => e.preventDefault()));
		return button;
	}

	private onPointerDown(e: PointerEvent): void {
		if (e.button !== 0) {
			return;
		}

		// The map would shrink away under the pointer as the camera leaves the windows: it stays while the pointer is down
		const { left, top } = this.map.getBoundingClientRect();
		const mapping = this.mapping;
		this.picking = true;
		const end = () => {
			this.picking = false;
			release.dispose();
		};
		const release = addDisposableListener(getWindow(this.map), EventType.POINTER_UP, end, true);
		this.delegate.startPick(e, point => ({ x: (point.x - left) / mapping.scale + mapping.left, y: (point.y - top) / mapping.scale + mapping.top }));
	}

	render(windows: readonly ICanvasRect[], icons: readonly ICanvasRect[], camera: ICanvasCamera, size: ICanvasSize): void {
		this.last = { windows, icons, camera, size };
		const context = this.map.getContext('2d');
		if (!context || !size.width) {
			return;
		}

		const ratio = getWindow(this.element).devicePixelRatio;
		if (this.map.width !== MAP_WIDTH * ratio) {
			this.map.width = MAP_WIDTH * ratio;
			this.map.height = MAP_HEIGHT * ratio;
		}

		const view: ICanvasRect = { ...toCanvasWorld(camera, { x: 0, y: 0 }), width: size.width / camera.scale, height: size.height / camera.scale };
		if (!this.picking) {
			const bounds = getCanvasBounds([...windows, ...icons, view])!;
			const scale = Math.min((MAP_WIDTH - MAP_PADDING * 2) / bounds.width, (MAP_HEIGHT - MAP_PADDING * 2) / bounds.height);
			this.mapping = {
				scale,
				left: bounds.x + bounds.width / 2 - MAP_WIDTH / 2 / scale,
				top: bounds.y + bounds.height / 2 - MAP_HEIGHT / 2 / scale
			};
		}

		const { left, top, scale } = this.mapping;
		const theme = this.themeService.getColorTheme();
		const color = theme.getColor(foreground)?.toString() ?? '';
		context.setTransform(ratio, 0, 0, ratio, 0, 0);
		context.clearRect(0, 0, MAP_WIDTH, MAP_HEIGHT);
		context.fillStyle = color;
		context.strokeStyle = color;
		context.lineWidth = 1;
		for (const window of windows) {
			const rect = [(window.x - left) * scale, (window.y - top) * scale, Math.max(2, window.width * scale), Math.max(2, window.height * scale)] as const;
			context.globalAlpha = 0.18;
			context.fillRect(...rect);
			context.globalAlpha = 0.45;
			context.strokeRect(...rect);
		}

		context.globalAlpha = 0.6;
		for (const icon of icons) {
			const radius = Math.max(1.5, icon.width * scale / 3);
			context.beginPath();
			context.arc((icon.x + icon.width / 2 - left) * scale, (icon.y + icon.height / 2 - top) * scale, radius, 0, Math.PI * 2);
			context.fill();
		}

		context.globalAlpha = 1;
		context.strokeStyle = theme.getColor(focusBorder)?.toString() ?? color;
		context.lineWidth = 1.5;
		context.strokeRect((view.x - left) * scale, (view.y - top) * scale, view.width * scale, view.height * scale);

		const zoom = `${Math.round(camera.scale * 100)}%`;
		if (this.zoomLabel.textContent !== zoom) {
			this.zoomLabel.textContent = zoom;
		}
	}
}
