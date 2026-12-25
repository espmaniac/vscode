/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { Direction, ISerializedNode, IView, SerializableGrid } from '../../../../../base/browser/ui/grid/grid.js';
import { Event } from '../../../../../base/common/event.js';
import { DisposableStore } from '../../../../../base/common/lifecycle.js';
import { basename } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { SyncDescriptor } from '../../../../../platform/instantiation/common/descriptors.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { IEditorGroupView } from '../../../../browser/parts/editor/editor.js';
import { EditorExtensions, IEditorFactoryRegistry } from '../../../../common/editor.js';
import { createEditorParts, ITestInstantiationService, registerTestEditor, TestEditorParts, TestFileEditorInput, workbenchInstantiationService, workbenchTeardown } from '../../../../test/browser/workbenchTestServices.js';
import { LayoutSettings } from '../../../layout/browser/layoutService.js';
import { EditorService } from '../../browser/editorService.js';
import { GroupDirection, GroupsOrder, IEditorGroupsService } from '../../common/editorGroupsService.js';
import { IEditorService, SIDE_GROUP } from '../../common/editorService.js';

class TestGridView implements IView {
	readonly element = document.createElement('div');
	readonly minimumWidth = 0;
	readonly maximumWidth = Number.POSITIVE_INFINITY;
	readonly minimumHeight = 0;
	readonly maximumHeight = Number.POSITIVE_INFINITY;
	readonly onDidChange = Event.None;
	readonly layout = () => { };
}

suite('EditorCanvas', () => {

	const disposables = new DisposableStore();
	let instantiationService: ITestInstantiationService;
	let parts: TestEditorParts;
	let editorService: IEditorService;

	setup(async () => {
		disposables.add(registerTestEditor('testEditorForCanvas', [new SyncDescriptor(TestFileEditorInput)], 'testEditorInputForCanvas'));

		const configurationService = new TestConfigurationService({ workbench: { experimental: { infiniteCanvas: true }, editor: { enablePreview: true } } });
		instantiationService = workbenchInstantiationService({ configurationService: () => configurationService }, disposables);
		instantiationService.stub(IConfigurationService, configurationService);
		instantiationService.invokeFunction(accessor => Registry.as<IEditorFactoryRegistry>(EditorExtensions.EditorFactory).start(accessor));
		parts = await createEditorParts(instantiationService, disposables);
		instantiationService.stub(IEditorGroupsService, parts);
		editorService = disposables.add(instantiationService.createInstance(EditorService, undefined));
		instantiationService.stub(IEditorService, editorService);
		assert.strictEqual(configurationService.getValue(LayoutSettings.INFINITE_CANVAS), true);
	});

	teardown(async () => {
		await workbenchTeardown(instantiationService);
		disposables.clear();
	});

	const input = (name: string) => disposables.add(new TestFileEditorInput(URI.parse(`my://resource/${name}`), 'testEditorInputForCanvas'));

	/** The windows as they are read, each with its editors; previews in parentheses. */
	const windows = () => parts.testMainPart.getGroups(GroupsOrder.GRID_APPEARANCE).map(group => group.editors.map(editor => {
		const name = basename(editor.resource!);
		return group.isPinned(editor) ? name : `(${name})`;
	}).join('+'));

	test('an editor opens in a window of its own, a preview is replaced', async () => {
		const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(input);
		const steps: string[][] = [windows()];
		for (const [editor, pinned] of [[a, true], [b, false], [c, false], [c, true], [d, false], [a, false]] as const) {
			await editorService.openEditor(editor, { pinned });
			steps.push(windows());
		}

		assert.deepStrictEqual(steps, [
			[''],
			['a'],
			['a', '(b)'],
			['a', '(c)'],
			['a', 'c'],
			['a', 'c', '(d)'],
			['a', 'c', '(d)'],
		]);
		assert.strictEqual(editorService.activeEditor, a);
	});

	test('a window can have several tabs: of editors that open in it, or of windows that join it', async () => {
		const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(input);
		await editorService.openEditor(a, { pinned: true });
		const group = parts.activeGroup;
		await editorService.openEditor(b, { pinned: true }, group);
		const opened = windows();
		await editorService.openEditor(c, { pinned: true });
		const openedNext = windows();
		parts.mergeGroup(parts.activeGroup, group);
		const joined = windows();

		// A preview replaces the preview, also when that is a tab beside others
		await editorService.openEditor(d, { pinned: false }, group);
		await editorService.openEditor(input('e'), { pinned: false });
		const previewed = windows();

		// And what is open already shows where it is
		await editorService.openEditor(b, { pinned: true });

		assert.deepStrictEqual({ opened, openedNext, joined, previewed, reopened: windows(), active: group.activeEditor === b }, {
			opened: ['a+b'],
			openedNext: ['a+b', 'c'],
			joined: ['a+b+c'],
			previewed: ['a+b+c+(e)'],
			reopened: ['a+b+c+(e)'],
			active: true
		});
	});

	test('editors opened at once are tabs of one window', async () => {
		await editorService.openEditor(input('x'), { pinned: true });
		await editorService.openEditors(['a', 'b', 'c'].map(name => ({ editor: input(name), options: { pinned: true } })));

		assert.deepStrictEqual(windows(), ['x', 'a+b+c']);
	});

	test('opens to the side in a new window, also the same editor', async () => {
		const a = input('a');
		await editorService.openEditor(a, { pinned: true });
		await editorService.openEditor(a, { pinned: true }, SIDE_GROUP);

		assert.deepStrictEqual(windows(), ['a', 'a']);
	});

	test('closing the editor closes the window, the last one leaves an empty group', async () => {
		const [a, b] = ['a', 'b'].map(input);
		await editorService.openEditor(a, { pinned: true });
		await editorService.openEditor(b, { pinned: true });
		await parts.activeGroup.closeEditor(b);
		const one = windows();
		await parts.activeGroup.closeEditor(a);

		assert.deepStrictEqual([one, windows()], [['a'], ['']]);
	});

	test('the state has the place of each window', async () => {
		await editorService.openEditor(input('a'), { pinned: true });
		await editorService.openEditor(input('b'), { pinned: true });
		const { root } = parts.testMainPart.createState().serializedGrid;
		const rects = root.type === 'branch' ? root.data.map(node => (node as { window?: { rect: object } }).window?.rect) : [];

		assert.deepStrictEqual(rects, [
			{ x: 192, y: 144, width: 720, height: 528 },
			{ x: 936, y: 144, width: 720, height: 528 },
		]);
	});

	/** What the part shows: the windows of the canvas in braces, and what is docked around it. */
	const arrangement = (part = parts.testMainPart) => {
		const describe = (node: ISerializedNode): string => {
			if (node.type === 'leaf') {
				const { id } = node.data as { id: number };
				return part.getGroup(id)!.editors.map(editor => basename(editor.resource!)).join('+');
			}
			const children = node.data.map(describe).join(' ');
			return (node as { canvas?: boolean }).canvas ? `{${children}}` : `[${children}]`;
		};
		return describe(part.createState().serializedGrid.root);
	};

	test('a window docks beside the canvas, where it stays until it is closed or undocked', async () => {
		const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map(input);
		const part = parts.testMainPart;
		const open = async (editor: TestFileEditorInput) => {
			await editorService.openEditor(editor, { pinned: true });
			return part.activeGroup;
		};
		const steps: string[] = [];
		const step = () => steps.push(arrangement());

		await open(a);
		const groupB = await open(b);
		const groupC = await open(c);
		step();
		part.dockGroup(groupB, Direction.Right);
		step();
		part.dockGroup(groupC, Direction.Down, groupB);
		step();
		await open(d); // opens on the canvas, also from a docked group
		step();
		await editorService.openEditor(e, { pinned: true }, part.addGroup(groupC, GroupDirection.RIGHT)); // splits the docked group
		step();
		part.moveGroupToWindow(groupB);
		step();
		await groupC.closeEditor(c);
		step();

		assert.deepStrictEqual(steps, [
			'{a b c}',
			'[{a c} b]',
			'[{a} [b c]]',
			'[{a d} [b c]]',
			'[{a d} [b [c e]]]',
			'[{a d b} c e]',
			'[{a d b} e]',
		]);
	});

	test('a window is resized at the edge that is asked for', async () => {
		const part = parts.testMainPart;
		await editorService.openEditor(input('a'), { pinned: true });
		const group = part.activeGroup;
		const rect = () => {
			const { root } = part.createState().serializedGrid;
			const { x, y, width, height } = ((root as { data: { window: { rect: { x: number; y: number; width: number; height: number } } }[] }).data[0]).window.rect;
			return [x, y, width, height];
		};
		const rects = [rect()];
		for (const [direction, amount] of [[GroupDirection.RIGHT, 48], [GroupDirection.LEFT, 48], [GroupDirection.UP, -5], [GroupDirection.DOWN, -10000]] as const) {
			part.resizeGroup(group, direction, amount);
			rects.push(rect());
		}

		assert.deepStrictEqual(rects, [
			[192, 144, 720, 528],
			[192, 144, 768, 528],
			[144, 144, 816, 528],
			[144, 168, 816, 504],
			[144, 168, 816, 144],
		]);
	});

	test('the last docked editor leaves an empty canvas', async () => {
		const a = input('a');
		await editorService.openEditor(a, { pinned: true });
		parts.testMainPart.dockGroup(parts.activeGroup as IEditorGroupView, Direction.Left);
		const docked = arrangement();
		await parts.activeGroup.closeEditor(a);

		assert.deepStrictEqual([docked, arrangement()], ['[a {}]', '{}']);
	});

	test('docked groups restore where they were, and without a canvas, all groups do', async () => {
		const part = parts.testMainPart;
		for (const name of ['a', 'b', 'c']) {
			await editorService.openEditor(input(name), { pinned: true });
		}
		part.dockGroup(part.activeGroup, Direction.Right);
		const state = part.createState();
		await part.applyState('empty');
		const emptied = arrangement();
		await part.applyState(state);

		const grid = SerializableGrid.deserialize(state.serializedGrid, { fromJSON: data => ({ ...new TestGridView(), toJSON: () => data ?? {} }) });
		const { root } = grid.serialize();
		grid.dispose();
		const count = (node: ISerializedNode): number => node.type === 'leaf' ? 1 : node.data.reduce((sum, child) => sum + count(child), 0);

		assert.deepStrictEqual({ emptied, restored: arrangement(), inGrid: count(root) }, { emptied: '{}', restored: '[{a b} c]', inGrid: 3 });
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
