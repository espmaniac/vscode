/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Codicon } from '../../../../base/common/codicons.js';
import { localize, localize2 } from '../../../../nls.js';
import { Categories } from '../../../../platform/action/common/actionCommonCategories.js';
import { ILocalizedString } from '../../../../platform/action/common/action.js';
import { Action2, IAction2Options, MenuId, MenuRegistry, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { CommandsRegistry, ICommandService } from '../../../../platform/commands/common/commands.js';
import { ContextKeyExpr, ContextKeyExpression } from '../../../../platform/contextkey/common/contextkey.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { EditorGroupDockedContext, IsAuxiliaryWindowContext } from '../../../common/contextkeys.js';
import { isEditorCommandsContext } from '../../../common/editor.js';
import { IEditorGroupsService } from '../../../services/editor/common/editorGroupsService.js';
import { Canvas } from '../canvas/canvas.js';
import { CanvasEnabledContext, isCanvasMenuContext } from '../canvas/canvasMenu.js';
import { IEditorGroupView } from './editor.js';
import { DOCK_SIDES } from './editorCanvas.js';
import { MainEditorPart } from './editorPart.js';

function getMainPart(accessor: ServicesAccessor): MainEditorPart | undefined {
	const { mainPart } = accessor.get(IEditorGroupsService);
	return mainPart instanceof MainEditorPart && mainPart.surface ? mainPart : undefined;
}

/** Runs on the group that a menu is of, or else on the active one. */
function runOnGroup(accessor: ServicesAccessor, args: readonly unknown[], run: (part: MainEditorPart, group: IEditorGroupView) => void): void {
	const part = getMainPart(accessor);
	const context = args.find(isEditorCommandsContext);
	const group = context ? part?.getGroup(context.groupId) : part?.activeGroup;
	if (part && group) {
		run(part, group as IEditorGroupView);
	}
}

const InMainPartContext = ContextKeyExpr.and(CanvasEnabledContext, IsAuxiliaryWindowContext.toNegated());
const InWindowContext = ContextKeyExpr.and(InMainPartContext, EditorGroupDockedContext.toNegated());
const DockedContext = ContextKeyExpr.and(InMainPartContext, EditorGroupDockedContext);

abstract class CanvasAction extends Action2 {
	constructor(id: string, title: ILocalizedString, options: Pick<IAction2Options, 'icon' | 'menu'>) {
		super({ id, title, ...options, f1: true, category: Categories.View, precondition: CanvasEnabledContext });
	}
}

//#region Windows

registerAction2(class extends CanvasAction {
	constructor() {
		super('workbench.action.canvas.minimizeWindow', localize2('canvas.minimizeWindow', "Minimize Editor Window"), {
			icon: Codicon.chromeMinimize,
			menu: [
				{ id: MenuId.EditorTitle, group: 'navigation', order: 999999, when: InWindowContext },
				{ id: MenuId.EditorTitleContext, group: '0_canvas', order: 1, when: InWindowContext }
			]
		});
	}

	run(accessor: ServicesAccessor, ...args: unknown[]): void {
		runOnGroup(accessor, args, (part, group) => part.minimizeGroup(group));
	}
});

for (const { side, id, label } of DOCK_SIDES) {
	registerAction2(class extends CanvasAction {
		constructor() {
			super(`workbench.action.canvas.dock.${id}`, localize2('canvas.dockWindow', "Dock Editor Window: {0}", label), {});
		}

		run(accessor: ServicesAccessor, ...args: unknown[]): void {
			runOnGroup(accessor, args, (part, group) => part.dockGroup(group, side));
		}
	});
	MenuRegistry.appendMenuItem(MenuId.EditorCanvasDock, { command: { id: `workbench.action.canvas.dock.${id}`, title: label }, order: DOCK_SIDES.findIndex(candidate => candidate.side === side) });
}

MenuRegistry.appendMenuItem(MenuId.EditorTitleContext, {
	submenu: MenuId.EditorCanvasDock,
	title: localize('canvas.dock', "Dock"),
	group: '0_canvas',
	order: 2,
	when: InWindowContext
});

registerAction2(class extends CanvasAction {
	constructor() {
		super('workbench.action.canvas.undock', localize2('canvas.undock', "Move to Canvas"), {
			icon: Codicon.chromeRestore,
			menu: [
				{ id: MenuId.EditorTitle, group: 'navigation', order: 999999, when: DockedContext },
				{ id: MenuId.EditorTitleContext, group: '0_canvas', order: 1, when: DockedContext }
			]
		});
	}

	run(accessor: ServicesAccessor, ...args: unknown[]): void {
		runOnGroup(accessor, args, (part, group) => part.moveGroupToWindow(group));
	}
});

function registerCanvasAction(id: string, title: ILocalizedString, order: number, run: (canvas: Canvas) => void): void {
	registerAction2(class extends CanvasAction {
		constructor() {
			super(id, title, { menu: { id: MenuId.CanvasContext, group: '3_windows', order } });
		}

		run(accessor: ServicesAccessor): void {
			const surface = getMainPart(accessor)?.surface;
			if (surface) {
				run(surface);
			}
		}
	});
}

registerCanvasAction('workbench.action.canvas.showAll', localize2('canvas.showAllWindows', "Show All Windows"), 1, canvas => canvas.showAll());
registerCanvasAction('workbench.action.canvas.arrange', localize2('canvas.arrange', "Arrange Windows"), 2, canvas => canvas.arrange());
registerCanvasAction('workbench.action.canvas.minimizeAll', localize2('canvas.minimizeAll', "Minimize All Windows"), 3, canvas => canvas.minimizeAll());
registerCanvasAction('workbench.action.canvas.restoreAll', localize2('canvas.restoreAll', "Restore All Windows"), 4, canvas => canvas.restoreAll());
registerCanvasAction('workbench.action.canvas.resetZoom', localize2('canvas.resetZoom', "Zoom Canvas to 100%"), 5, canvas => canvas.resetZoom());

//#endregion

//#region New

/**
 * Offers a command in the menu of the canvas, whose window then shows where the menu was opened.
 */
function registerNewAction(id: string, title: ILocalizedString, order: number, command: string, when?: ContextKeyExpression): void {
	registerAction2(class extends Action2 {
		constructor() {
			super({ id, title, menu: { id: MenuId.CanvasContext, group: '1_new', order, when } });
		}

		async run(accessor: ServicesAccessor, context?: unknown): Promise<void> {
			if (isCanvasMenuContext(context)) {
				getMainPart(accessor)?.surface?.placeNextAt(context);
			}
			await accessor.get(ICommandService).executeCommand(command);
		}
	});
}

registerNewAction('workbench.action.canvas.newFile', localize2('canvas.newFile', "New File"), 1, 'workbench.action.files.newUntitledFile');
registerNewAction('workbench.action.canvas.newTerminal', localize2('canvas.newTerminal', "New Terminal"), 2, 'workbench.action.createTerminalEditor', ContextKeyExpr.has('terminalProcessSupported'));
registerNewAction('workbench.action.canvas.newChat', localize2('canvas.newChat', "New Chat"), 3, 'workbench.action.openChat', ContextKeyExpr.has('chatIsEnabled'));

CommandsRegistry.registerCommand('_workbench.canvas.placeNextAt', (accessor, context?: unknown) => {
	if (isCanvasMenuContext(context)) {
		getMainPart(accessor)?.surface?.placeNextAt(context);
	}
});

MenuRegistry.appendMenuItem(MenuId.CanvasContext, {
	submenu: MenuId.CanvasOpenTool,
	title: localize('canvas.openTool', "Open"),
	group: '2_open'
});

//#endregion
