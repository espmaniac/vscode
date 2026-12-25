/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Files dropped on guides, the dock menus, and maximized docks.

import { cmd, done, fieldPoint, menu, ok, open, page, reset, row, shot, state, wait, win } from './harness.ts';

const docked = () =>
	page.evaluate(() =>
		[...document.querySelectorAll('.editor-canvas .monaco-grid-view .editor-group-container')].map(e => {
			const r = e.getBoundingClientRect();
			return { tabs: [...e.querySelectorAll('.tab .label-name')].map(l => l.textContent).join('+'), at: [r.left, r.top, r.width, r.height].map(Math.round) };
		})
	);
const hidden = () => page.evaluate(() => !document.querySelector('.canvas').getClientRects().length);
await open('small');
await row('f1.ts').dblclick();
await wait(1200);
await reset();
// a file of the explorer dropped on a guide
const s = await row('f2.ts').boundingBox();
const f = await fieldPoint();
await page.mouse.move(s.x + 40, s.y + 8);
await page.mouse.down();
await page.mouse.move(s.x + 80, s.y + 20, { steps: 4 });
await page.mouse.move(...f, { steps: 8 });
await wait(400);
const g = await page.evaluate(() => {
	const r = document.querySelector('.canvas-dock-guide.right')?.getBoundingClientRect();
	return r && [r.left + 20, r.top + 20];
});
ok('guides show while a file is dragged', !!g);
if (g) {
	await page.mouse.move(...g, { steps: 10 });
}
await wait(400);
const label = await page.evaluate(() => document.querySelector('.canvas-dock-preview.visible')?.textContent);
await shot('d-file');
await page.mouse.up();
await wait(1200);
let d = await docked();
ok('dropped there it docks', label === 'Dock Right' && d.length === 1 && d[0].tabs === 'f2.ts', JSON.stringify([label, d]));
ok('nothing of the drag is left', !(await page.evaluate(() => document.querySelector('.canvas-dock-guides, .canvas-dock-preview, .canvas.dropping'))));
// maximized, and the canvas is back once a file opens on it
await page.mouse.click(d[0].at[0] + 200, d[0].at[1] + 200);
await cmd('View: Toggle Maximize Editor Group');
await wait(700);
ok('a docked one can be maximized', await hidden(), JSON.stringify(await docked()));
await row('a.ts').dblclick();
await wait(1200);
ok('a file that opens on the canvas shows', !(await hidden()) && !!(await win('a.ts')), JSON.stringify((await state()).windows.map(w => w.name)));
// menu of a tab
const tab = async n => {
	const b = await page.locator('.tab', { hasText: n }).first().boundingBox();
	return [b.x + 30, b.y + 12];
};
await reset();
await row('a.ts').dblclick();
await wait(900);
let m = await menu(...(await tab('a.ts')));
ok('a tab has the dock menu', m.includes('Dock') && m.includes('Minimize Editor Window') && !m.includes('Move to Canvas'), m.join(' | '));
await page.locator('.monaco-menu .action-item', { hasText: /^Dock/ }).first().hover();
await wait(700);
await shot('d-menu');
const wide = (await docked()).find(e => e.tabs === 'f2.ts').at[2];
await page.locator('.monaco-menu .action-item', { hasText: /^Left/ }).last().click();
await wait(1000);
d = await docked();
ok('which docks', d.length === 2 && d.some(e => e.tabs === 'a.ts'), JSON.stringify(d));
ok('and leaves the other as wide', wide === d.find(e => e.tabs === 'f2.ts').at[2], JSON.stringify([wide, d]));
m = await menu(...(await tab('a.ts')));
ok('a docked one has the way back', m.includes('Move to Canvas') && !m.includes('Dock'), m.join(' | '));
await page.keyboard.press('Escape');
await wait(300);
await shot('d-both');
// split of a docked one stays docked; close all
await page.locator('.tab', { hasText: 'a.ts' }).first().click();
await wait(600);
await cmd('View: Split Editor Down');
await wait(900);
d = await docked();
ok('a split of a docked one is docked', d.filter(e => e.tabs === 'a.ts').length === 2, JSON.stringify(d));
await shot('d-split');
await cmd('View: Close All Editors');
await wait(900);
ok('closing all leaves the canvas', !(await docked()).length && !(await hidden()));
await page.keyboard.press('Meta+b');
await wait(600);
await page.keyboard.press('Meta+b');
await wait(600);
await done();
