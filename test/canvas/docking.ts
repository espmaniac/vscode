/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Editors docked beside the canvas.

import { cmd, done, fieldPoint, ok, open, page, reload, reset, row, shot, state, tools, wait, win } from './harness.ts';

const rect = s =>
	page.evaluate(s => {
		const e = document.querySelector(s);
		if (!e || !e.getClientRects().length) {
			return;
		}
		const r = e.getBoundingClientRect();
		return r.width > 5 && r.height > 5 ? [r.left, r.top, r.width, r.height].map(Math.round) : undefined;
	}, s);
const docked = () =>
	page.evaluate(() =>
		[...document.querySelectorAll('.editor-canvas .monaco-grid-view .editor-group-container')].map(e => {
			const r = e.getBoundingClientRect();
			return { tabs: [...e.querySelectorAll('.tab .label-name')].map(l => l.textContent).join('+'), at: [r.left, r.top, r.width, r.height].map(Math.round) };
		})
	);
const guide = async n => {
	const r = await rect('.canvas-dock-guide.' + n);
	return r && [r[0] + 20, r[1] + 20];
};
const preview = () =>
	page.evaluate(() => {
		const e = document.querySelector('.canvas-dock-preview.visible');
		const r = e?.getBoundingClientRect();
		return r && { label: e.textContent, at: [r.left, r.top, r.width, r.height].map(Math.round) };
	});
const grip = async n => {
	const w = (await win(n)) ?? (await tools()).find(t => t.name.toLowerCase().includes(n.toLowerCase()));
	const c = (await state()).cam[2];
	return w && [w.screen[0] + 10 * c, w.screen[1] + 16 * c];
};
/** Drags a window by its grip onto the guide of a side; returns the preview. */
const toGuide = async (n, side, name) => {
	const g = await grip(n);
	await page.mouse.move(...g);
	await page.mouse.down();
	await page.mouse.move(g[0] + 30, g[1] + 20, { steps: 4 });
	await wait(300);
	if (name) {
		await shot(name + '-guides');
	}
	const to = await guide(side);
	if (!to) {
		await page.mouse.up();
		return;
	}
	await page.mouse.move(...to, { steps: 12 });
	await wait(300);
	const p = await preview();
	if (name) {
		await shot(name);
	}
	await page.mouse.up();
	await wait(1200);
	return p;
};
await open('small');
for (const f of ['f1.ts', 'f2.ts', 'a.ts']) {
	await row(f).dblclick();
	await wait(1000);
}
await reset();
await page.locator('.canvas-minimap-button').first().click();
await wait(800);
// a file docks beside the canvas
const before = await state();
let p = await toGuide('a.ts', 'right', 'k-right');
let d = await docked();
const c = await rect('.canvas');
ok('a file docks at the right', d.length === 1 && d[0].tabs === 'a.ts' && Math.abs(d[0].at[0] - c[0] - c[2]) < 4, JSON.stringify([p, d, c]));
ok('where the preview showed it', p && Math.abs(p.at[0] - d[0].at[0]) < 4 && Math.abs(p.at[2] - d[0].at[2]) < 6, JSON.stringify([p, d]));
const after = await state();
ok(
	'the other windows stay where they were',
	JSON.stringify(after.windows.map(w => w.screen)) === JSON.stringify(before.windows.filter(w => w.name !== 'a.ts').map(w => w.screen)),
	JSON.stringify([before.windows, after.windows])
);
await shot('k-docked');
// typing works, and panning leaves it
await page.mouse.click(d[0].at[0] + 200, d[0].at[1] + 120);
await page.keyboard.type('zz');
await wait(400);
ok('typing goes into it', await page.evaluate(() => [...document.querySelectorAll('.editor-canvas .monaco-grid-view .view-line')].some(e => e.textContent.includes('zz'))));
await page.keyboard.press('Meta+z');
await wait(300);
const f = await fieldPoint();
if (f) {
	await page.mouse.move(...f);
	await page.mouse.down();
	await page.mouse.move(f[0] - 120, f[1] - 60, { steps: 6 });
	await page.mouse.up();
	await wait(400);
}
ok('it stays as the canvas moves', JSON.stringify((await docked())[0].at) === JSON.stringify(d[0].at));
// its edge resizes it
const x = d[0].at[0];
await page.mouse.move(x, 400);
await wait(400);
await page.mouse.down();
await page.mouse.move(x - 80, 400, { steps: 6 });
await page.mouse.up();
await wait(500);
ok('its edge resizes it', Math.abs((await docked())[0].at[0] - x + 80) < 4, JSON.stringify([x, await docked()]));
// a new file opens on the canvas, not beside it
await row('f2.ts').click();
await wait(500);
await cmd('File: New Untitled Text File');
await wait(900);
ok('a new file opens on the canvas', (await docked()).length === 1 && (await state()).windows.some(w => /Untitled/.test(w.name)), JSON.stringify((await state()).windows.map(w => w.name)));
await page.keyboard.press('Meta+w');
await wait(700);
// a second one at the bottom, a third as a tab of the first
await page.locator('.canvas-minimap-button').first().click();
await wait(800);
p = await toGuide('f2.ts', 'bottom', 'k-bottom');
d = await docked();
ok('another docks at the bottom', d.length === 2, JSON.stringify([p, d]));
await shot('k-two');
const right = d.find(e => e.tabs === 'a.ts').at;
const g = await grip('f1.ts');
await page.mouse.move(...g);
await page.mouse.down();
await page.mouse.move(g[0] + 30, g[1] + 10, { steps: 4 });
await page.mouse.move(right[0] + right[2] / 2, right[1] + right[3] / 2, { steps: 12 });
await wait(300);
p = await preview();
await page.mouse.up();
await wait(1000);
d = await docked();
ok(
	'dropped on a docked one it is a tab there',
	d.some(e => e.tabs === 'a.ts+f1.ts'),
	JSON.stringify([p, d])
);
await shot('k-tab');
// reload
const old = JSON.stringify(await docked());
await reload('.editor-canvas .tab');
ok('a reload brings it back', JSON.stringify(await docked()) === old, old + ' ' + JSON.stringify(await docked()));
await shot('k-reload');
// back by the button in the title, and by dragging the title
const b = page.locator('.editor-canvas .monaco-grid-view .editor-actions .action-label.codicon-chrome-restore').first();
ok('a button brings it back to the canvas', (await b.count()) === 1 || (await b.count()) === 2);
const n = (await docked()).length;
await b.click();
await wait(900);
ok('as a window', (await docked()).length === n - 1 && (await state()).windows.length === 1, JSON.stringify([await docked(), (await state()).windows.map(w => w.name)]));
const last = (await docked())[0];
const fp = await fieldPoint();
const src = page.locator('.editor-canvas .monaco-grid-view .tab').first();
await src.hover();
await page.mouse.down();
const tb = await src.boundingBox();
await page.mouse.move(tb.x + 60, tb.y + 30, { steps: 5 });
await page.mouse.move(...fp, { steps: 10 });
await wait(300);
await shot('k-drag-out');
await page.mouse.up();
await wait(1000);
ok(
	'dragged out by its tab too',
	!(await docked()).length || (await docked()).every(e => !e.tabs.startsWith(last.tabs.split('+')[0])),
	JSON.stringify([last, await docked(), fp, (await state()).windows.map(w => w.name)])
);
await done();
