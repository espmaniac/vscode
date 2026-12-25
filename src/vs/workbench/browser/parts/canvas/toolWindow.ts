/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/toolWindow.css';
import { asCSSUrl } from '../../../../base/browser/cssValue.js';
import { $, append, Dimension, getWindow, isAncestorOfActiveElement } from '../../../../base/browser/dom.js';
import { StandardMouseEvent } from '../../../../base/browser/mouseEvent.js';
import { ActionsOrientation, prepareActions } from '../../../../base/browser/ui/actionbar/actionbar.js';
import { Direction } from '../../../../base/browser/ui/grid/grid.js';
import { ProgressBar } from '../../../../base/browser/ui/progressbar/progressbar.js';
import { IAction, Separator, SubmenuAction, toAction } from '../../../../base/common/actions.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Emitter } from '../../../../base/common/event.js';
import { Disposable, DisposableStore, IDisposable } from '../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { URI } from '../../../../base/common/uri.js';
import { localize } from '../../../../nls.js';
import { createActionViewItem } from '../../../../platform/actions/browser/menuEntryActionViewItem.js';
import { WorkbenchToolBar } from '../../../../platform/actions/browser/toolbar.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { ServiceCollection } from '../../../../platform/instantiation/common/serviceCollection.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { IEditorProgressService, IProgressIndicator } from '../../../../platform/progress/common/progress.js';
import { defaultProgressBarStyles } from '../../../../platform/theme/browser/defaultStyles.js';
import { IViewDescriptorService, ViewContainer, ViewContainerLocation } from '../../../common/views.js';
import { IActivityService, NumberBadge } from '../../../services/activity/common/activity.js';
import { AbstractProgressScope, ScopedProgressIndicator } from '../../../services/progress/browser/progressIndicator.js';
import { PaneComposite, PaneCompositeDescriptor } from '../../panecomposite.js';
import { CanvasDrag, ICanvasView } from './canvas.js';
import { ICanvasDock } from './canvasDocks.js';

export interface IToolWindowDelegate {
	readonly container: ViewContainer;
	hide(): void;
	minimize(): void;
	restore(): void;
	isMinimized(): boolean;
	/** Moves the view container out of the canvas, into a part of the workbench. */
	dock(location: ViewContainerLocation): void;
	/** The part of the workbench that takes the view container at a side of the canvas, if one is there. */
	getDock(side: Direction): ICanvasDock | undefined;
	getDockIn(location: ViewContainerLocation): ICanvasDock;
}

const TITLE_HEIGHT = 35;

/**
 * Renders the icon of a view container, which is one of the product or an image of an extension.
 */
function renderContainerIcon(element: HTMLElement, icon: ThemeIcon | URI | undefined): void {
	if (ThemeIcon.isThemeIcon(icon)) {
		element.classList.add(...ThemeIcon.asClassNameArray(icon));
	} else if (icon) {
		const url = asCSSUrl(icon);
		element.classList.add('image');
		element.style.maskImage = url;
	} else {
		element.classList.add(...ThemeIcon.asClassNameArray(Codicon.window));
	}
}

/**
 * The window of a view container, such as of the terminal or of the chat, on a canvas.
 */
export class ToolWindow extends Disposable implements ICanvasView {

	readonly element = $('.part.tool-window');
	readonly composite: PaneComposite;
	readonly progress: IProgressIndicator;

	private readonly name: HTMLElement;
	private readonly toolBar: WorkbenchToolBar;
	private readonly scope: AbstractProgressScope;
	private visible = false;
	private size: Dimension | undefined;

	private readonly _onDidChangeVisibility = this._register(new Emitter<boolean>());
	readonly onDidChangeVisibility = this._onDidChangeVisibility.event;

	readonly minimumWidth = 200;
	readonly minimumHeight = 120;

	constructor(
		descriptor: PaneCompositeDescriptor,
		private readonly delegate: IToolWindowDelegate,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@IKeybindingService private readonly keybindingService: IKeybindingService,
		@IContextMenuService private readonly contextMenuService: IContextMenuService
	) {
		super();

		const title = append(this.element, $('.composite.title'));
		const label = append(title, $('.title-label'));
		renderContainerIcon(append(label, $('.tool-window-icon')), delegate.container.icon);
		this.name = append(label, $('h2'));

		this.toolBar = this._register(instantiationService.createInstance(WorkbenchToolBar, append(title, $('.title-actions')), {
			actionViewItemProvider: (action, options) => this.composite.getActionViewItem(action, options) ?? createActionViewItem(this.instantiationService, action, options),
			orientation: ActionsOrientation.HORIZONTAL,
			getKeyBinding: action => this.keybindingService.lookupKeybinding(action.id),
			toggleMenuTitle: localize('toolWindow.moreActions', "Views and More Actions..."),
			telemetrySource: 'toolWindow'
		}));

		const content = append(this.element, $('.content'));
		const progressBar = this._register(new ProgressBar(content, defaultProgressBarStyles));
		progressBar.hide();
		this.scope = this._register(new class extends AbstractProgressScope {
			constructor() { super(descriptor.id, true); }
		}());
		this.progress = this._register(new ScopedProgressIndicator(progressBar, this.scope));

		const compositeInstantiationService = this._register(instantiationService.createChild(new ServiceCollection([IEditorProgressService, this.progress])));
		this.composite = this._register(descriptor.instantiate(compositeInstantiationService));
		const container = append(content, $('.composite.viewlet'));
		container.id = descriptor.id;
		this.composite.create(container);
		this.composite.updateStyles();
		this._register(this.composite.onTitleAreaUpdate(() => this.updateTitle()));
		this.updateTitle();
	}

	private updateTitle(): void {
		const title = this.composite.getTitle() || this.containerName;
		if (this.name.textContent !== title) {
			this.name.textContent = title;
			this.element.setAttribute('aria-label', title);
		}

		this.toolBar.context = this.composite.getActionsContext();
		this.toolBar.actionRunner = this.composite.getActionRunner();
		this.toolBar.setActions([
			...prepareActions([...this.composite.getActions()]),
			toAction({ id: 'toolWindow.minimize', label: localize('toolWindow.minimize', "Minimize"), class: ThemeIcon.asClassName(Codicon.chromeMinimize), run: () => this.delegate.minimize() }),
			toAction({ id: 'toolWindow.close', label: localize('toolWindow.close', "Close"), class: ThemeIcon.asClassName(Codicon.close), run: () => this.delegate.hide() })
		], prepareActions([...this.composite.getSecondaryActions()]), this.composite.getMenuIds());
	}

	private get containerName(): string {
		const { title } = this.delegate.container;
		return typeof title === 'string' ? title : title.value;
	}

	setVisible(visible: boolean): void {
		if (this.visible !== visible) {
			this.visible = visible;
			this.composite.setVisible(visible);
			if (visible && this.size) {
				this.composite.layout(this.size); // it may not have laid itself out while it was hidden
			}
			this._onDidChangeVisibility.fire(visible);
		}
	}

	get isVisible(): boolean { return this.visible; }

	get hasFocus(): boolean { return isAncestorOfActiveElement(this.element); }

	//#region Canvas

	layout(width: number, height: number): void {
		this.size = new Dimension(width, Math.max(0, height - TITLE_HEIGHT));
		this.composite.layout(this.size);
	}

	focus(): void {
		this.composite.focus();
	}

	getDrag(target: Element): CanvasDrag {
		return target.closest('.tool-window > .title') && !target.closest('.title-actions') ? CanvasDrag.Move : CanvasDrag.None;
	}

	canJoin(): boolean { return false; }
	join(): void { }

	setMinimized(minimized: boolean): void {
		this.setVisible(!minimized);
	}

	renderIcon(container: HTMLElement): IDisposable {
		return this.instantiationService.createInstance(ToolWindowIcon, container, this.delegate.container, this.containerName);
	}

	getDock(side: Direction): ICanvasDock | undefined {
		return this.delegate.getDock(side);
	}

	getDockAt(target: Element): ICanvasDock | undefined {
		if (target.closest('.part.activitybar, .part.sidebar')) {
			return this.delegate.getDockIn(ViewContainerLocation.Sidebar);
		}
		if (target.closest('.part.panel')) {
			return this.delegate.getDockIn(ViewContainerLocation.Panel);
		}

		return target.closest('.part.auxiliarybar') ? this.delegate.getDockIn(ViewContainerLocation.AuxiliaryBar) : undefined;
	}

	showContextMenu(e: MouseEvent): void {
		const minimized = this.delegate.isMinimized();
		const dock = (id: string, label: string, location: ViewContainerLocation) => toAction({ id, label, run: () => this.delegate.dock(location) });
		const compositeActions = this.composite.getContextMenuActions();
		const actions: IAction[] = [
			minimized
				? toAction({ id: 'toolWindow.restore', label: localize('toolWindow.restore', "Restore"), run: () => this.delegate.restore() })
				: toAction({ id: 'toolWindow.minimize', label: localize('toolWindow.minimize', "Minimize"), run: () => this.delegate.minimize() }),
			new SubmenuAction('toolWindow.dock', localize('toolWindow.dock', "Dock"), [
				dock('toolWindow.dockSideBar', localize('toolWindow.dockSideBar', "Primary Side Bar"), ViewContainerLocation.Sidebar),
				dock('toolWindow.dockAuxiliaryBar', localize('toolWindow.dockAuxiliaryBar', "Secondary Side Bar"), ViewContainerLocation.AuxiliaryBar),
				dock('toolWindow.dockPanel', localize('toolWindow.dockPanel', "Panel"), ViewContainerLocation.Panel)
			]),
			toAction({ id: 'toolWindow.close', label: localize('toolWindow.close', "Close"), run: () => this.delegate.hide() }),
			...(compositeActions.length ? [new Separator(), ...compositeActions] : [])
		];

		this.contextMenuService.showContextMenu({
			getAnchor: () => new StandardMouseEvent(getWindow(this.element), e),
			getActions: () => actions
		});
	}

	//#endregion
}

/**
 * The icon of a minimized tool window, with the badge that its view container has in the activity bar.
 */
class ToolWindowIcon extends Disposable {

	constructor(
		container: HTMLElement,
		viewContainer: ViewContainer,
		name: string,
		@IActivityService activityService: IActivityService,
		@IViewDescriptorService viewDescriptorService: IViewDescriptorService
	) {
		super();

		const label = append(container, $('.canvas-icon-label'));
		renderContainerIcon(append(label, $('.canvas-icon-tool')), viewContainer.icon);
		append(label, $('.canvas-icon-name')).textContent = name;
		const count = append(container, $('.canvas-icon-count'));

		const store = this._register(new DisposableStore());
		const render = () => {
			const badges = activityService.getViewContainerActivities(viewContainer.id).map(({ badge }) => badge);
			const total = badges.reduce((sum, badge) => sum + (badge instanceof NumberBadge ? badge.number : 0), 0);
			count.textContent = total > 99 ? '99+' : total > 0 ? String(total) : '';
			container.classList.toggle('active-badge', !total && badges.length > 0);
			container.setAttribute('aria-label', [localize('toolWindowIcon', "{0}, minimized", name), ...badges.map(badge => badge.getDescription())].join(', '));
		};
		store.add(activityService.onDidChangeActivity(changed => {
			if (typeof changed === 'string' || viewDescriptorService.getViewContainerById(changed.id) === viewContainer) {
				render();
			}
		}));
		render();
	}
}
