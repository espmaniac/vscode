/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Moving, resizing, raising and dropping windows.

import { cmd, done, drag, fieldPoint, near, notch, ok, open, page, reset, row, shot, state, wait, win, world } from './harness.ts';

await open('files');
for (const f of ['f1.ts', 'f2.ts']) {
	await row(f).dblclick();
	await wait(1300);
}
await reset();
await row('f1.ts').click();
await wait(700);
const title = w => [w.screen[0] + 200, w.screen[1] + 16];
let w = await win('f1.ts'),
	s = await state(),
	t;

// a window follows the pointer exactly in every frame, and lands on the grid
const at = title(w);
await page.mouse.move(...at);
await page.mouse.down();
let worst = 0;
for (let i = 1; i <= 25; i++) {
	await page.mouse.move(at[0] + i * 5, at[1] - i * 3);
	await wait(18);
	if (i > 1) {
		const n = await win('f1.ts');
		worst = Math.max(worst, Math.abs(n.screen[0] - w.screen[0] - i * 5), Math.abs(n.screen[1] - w.screen[1] + i * 3));
	}
}
await shot('t-drag');
await page.mouse.up();
await wait(400);
ok('a dragged window follows the pointer in every frame', worst < 0.6, 'off by ' + worst);
t = await win('f1.ts');
ok('it lands on the grid, where shown', near(t.pos, [w.pos[0] + 120, w.pos[1] - 72, 720, 528]) && !t.live, t.pos + ' from ' + w.pos);
ok('it is on top and has the focus', t.focus && (await state()).windows.every(o => o.z <= t.z), JSON.stringify(t));

w = t;
await page.mouse.move(...title(w));
await page.mouse.down();
await page.mouse.move(title(w)[0] + 90, title(w)[1] + 90, { steps: 8 });
await page.keyboard.press('Escape');
await wait(300);
await page.mouse.up();
await wait(300);
t = await win('f1.ts');
ok('Escape puts it back', near(t.pos, w.pos) && !t.live, t.pos + ' from ' + w.pos);
await page.mouse.click(...title(w));
await wait(500);
t = await win('f1.ts');
ok('a click on the title only selects', near(t.pos, w.pos) && !(await page.locator('.quick-input-widget').isVisible()), t.pos);

// resizing by the corner only
w = t;
const corner = [w.screen[0] + w.screen[2] - 6, w.screen[1] + w.screen[3] - 6];
await page.mouse.move(...corner);
await page.mouse.down();
worst = 0;
for (let i = 1; i <= 20; i++) {
	await page.mouse.move(corner[0] - i * 6, corner[1] - i * 4);
	await wait(18);
	const n = await win('f1.ts');
	worst = Math.max(worst, Math.abs(n.screen[2] - w.screen[2] + i * 6), Math.abs(n.screen[3] - w.screen[3] + i * 4));
}
await page.mouse.up();
await wait(400);
t = await win('f1.ts');
ok('the corner follows the pointer in every frame', worst < 0.6, 'off by ' + worst);
ok('the size lands on the grid', near(t.pos, [w.pos[0], w.pos[1], 600, 456]), t.pos);
const inner = await page.evaluate(() => {
	const f = [...document.querySelectorAll('.canvas-window')].find(e => e.querySelector('.tab.active .label-name')?.textContent === 'f1.ts');
	return [f.clientWidth, f.querySelector('.monaco-editor').clientWidth];
});
ok('the editor fills the window', Math.abs(inner[0] - inner[1]) <= 1, inner);
await page.mouse.move(t.screen[0] + t.screen[2] - 6, t.screen[1] + t.screen[3] - 6);
await page.mouse.down();
await page.mouse.move(t.screen[0] - 100, t.screen[1] - 100, { steps: 10 });
await page.mouse.up();
await wait(400);
t = await win('f1.ts');
ok('not smaller than 10 x 6 cells', near(t.pos.slice(2), [240, 144]), t.pos);

// at 68%
const f = await fieldPoint();
for (let i = 0; i < 4; i++) {
	await notch(...f, true);
	await wait(40);
}
await wait(500);
w = await win('f2.ts');
await drag(...[w.screen[0] + 150, w.screen[1] + 10], 0, 164);
t = await win('f2.ts');
ok('at 68% it moves by the same distance on screen', Math.abs(t.pos[1] - w.pos[1] - 240) < 0.1, t.pos + ' from ' + w.pos);
// zoom while dragging
s = await state();
w = await win('f2.ts');
await page.mouse.move(w.screen[0] + 150, w.screen[1] + 10);
await page.mouse.down();
await page.mouse.move(w.screen[0] + 180, w.screen[1] + 40, { steps: 5 });
await notch(w.screen[0] + 180, w.screen[1] + 40, true);
await wait(400);
t = await win('f2.ts');
s = await state();
ok(
	'zooming while dragging keeps the window under the pointer',
	Math.abs((w.screen[0] + 180 - t.screen[0]) / s.cam[2] - 150 * 1.1 ** 4) < 1.5,
	(w.screen[0] + 180 - t.screen[0]) / s.cam[2] + ' vs ' + 150 * 1.1 ** 4
);
await page.keyboard.press('Escape');
await page.mouse.up();
await wait(400);
await reset();
await row('f2.ts').click();
await wait(600);
// dragging at the edge pans
w = await win('f2.ts');
s = await state();
await page.mouse.move(w.screen[0] + 150, w.screen[1] + 16);
await page.mouse.down();
await page.mouse.move(s.canvas[0] + s.canvas[2] - 5, w.screen[1] + 60, { steps: 10 });
await wait(700);
t = await state();
const moved = s.cam[0] - t.cam[0];
const n = await win('f2.ts');
ok('dragging at the edge pans, the window stays under the pointer', moved > 300 && Math.abs(s.canvas[0] + s.canvas[2] - 5 - n.screen[0] - 150) < 1.5, moved + ' ' + n.screen);
await page.keyboard.press('Escape');
await page.mouse.up();
await wait(500);

// dropping a file on the empty field
await page.locator('.canvas-minimap-button').first().click();
await wait(500);
const count = (await state()).windows.length;
const to = await fieldPoint();
const from = await row('f5.ts').boundingBox();
await page.mouse.move(from.x + 60, from.y + 10);
await page.mouse.down();
await page.mouse.move(to[0] - 30, to[1] - 10, { steps: 12 });
await page.mouse.move(...to, { steps: 4 });
await wait(200);
const shown = await page.evaluate(() => {
	const l = document.querySelector('.canvas-landing');
	return l.classList.contains('visible') && l.style.transform;
});
await shot('t-drop');
await page.mouse.up();
await wait(1500);
t = await win('f5.ts');
s = await state();
ok('a file dropped on the field gets a window there', t && s.windows.length === count + 1 && shown === `translate(${t.pos[0]}px, ${t.pos[1]}px)`, shown + ' ' + JSON.stringify(t));
await shot('t-dropped');
if (t) {
	const p = world(s, ...to);
	ok('under the pointer', p[0] > t.pos[0] - 24 && p[0] < t.pos[0] + 720 && p[1] > t.pos[1] - 24 && p[1] < t.pos[1] + 48, p + ' ' + t.pos);
}
// closing
await row('f6.ts').dblclick();
await wait(1200);
await page.keyboard.press('Meta+w');
const byKey = (await wait(600), await win('f6.ts'));
if (byKey) {
	await cmd('View: Close Editor');
}
ok('closing the file closes the window', !(await win('f6.ts')), '');
await cmd('View: Split Editor Right');
s = await state();
console.log('     split:', s.windows.map(w => w.name + ' ' + w.pos).join(' | '));
await cmd('View: Close All Editors');
await wait(500);
s = await state();
ok('the last one leaves the empty canvas', s.windows.length === 1 && s.cam.join() === '0,0,1', JSON.stringify(s));
await shot('t-empty');
await row('f1.ts').click();
await wait(900);
s = await state();
ok('and the next file opens in the middle', s.windows.length === 1 && s.windows[0].name === 'f1.ts', JSON.stringify(s.windows));
await shot('t-first');
await done();
