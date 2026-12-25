/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Panning, zooming and the minimap.

import { done, drag, fieldPoint, near, notch, ok, open, page, row, shot, state, trackpad, wait, win, world } from './harness.ts';

await open('files');
for (const f of ['f1.ts', 'f2.ts', 'f3.ts']) {
	await row(f).dblclick();
	await wait(1300);
}
console.log((await state()).windows.map(w => w.name + ' ' + w.pos).join(' | '));

await page.locator('.canvas-minimap-zoom').click();
await wait(600);
await row('f2.ts').click();
await wait(700);
let s = await state();
ok('at rest at 100% there is no transform', s.native && s.cam[2] === 1, JSON.stringify(s.cam));
const c = s.canvas,
	field = [c[0] + 40, c[1] + 40];

// pan with the left button on the field, 1:1
await page.mouse.move(...field);
await page.mouse.down();
let worst = 0;
for (let i = 1; i <= 20; i++) {
	await page.mouse.move(field[0] + i * 7, field[1] + i * 5);
	await wait(20);
	const n = await state();
	worst = Math.max(worst, Math.abs(n.cam[0] - s.cam[0] - i * 7), Math.abs(n.cam[1] - s.cam[1] - i * 5));
}
await page.mouse.up();
await wait(300);
ok('left button pans the field 1:1, in every frame', worst < 0.6, 'off by ' + worst);
let t = await state();
ok('and stays there', near(t.cam, [s.cam[0] + 140, s.cam[1] + 100, 1]), t.cam + ' from ' + s.cam);

// middle button over a window
let w = await win('f2.ts');
s = t;
await drag(w.screen[0] + 200, w.screen[1] + 200, -90, 60, { button: 'middle' });
t = await state();
ok('middle button pans over a window', near(t.cam, [s.cam[0] - 90, s.cam[1] + 60, 1]) && t.windows.length === s.windows.length, t.cam + ' from ' + s.cam);
s = t;
w = await win('f2.ts');
await drag(w.screen[0] + 300, w.screen[1] + 16, 50, 40, { button: 'middle' });
t = await state();
ok('middle button over a title pans and does not close', near(t.cam, [s.cam[0] + 50, s.cam[1] + 40, 1]) && t.windows.length === s.windows.length, JSON.stringify(t.windows.map(w => w.name)));

// wheel on the field zooms at the pointer
const p = await fieldPoint();
s = await state();
const under = world(s, ...p);
await page.mouse.move(...p);
for (let i = 0; i < 4; i++) {
	await notch(...p, true);
	await wait(60);
}
await wait(500);
t = await state();
const after = world(t, ...p);
ok('4 notches out: 100% -> 68%', Math.abs(t.cam[2] - 1 / 1.1 ** 4) < 1e-6, t.cam);
ok('what was under the pointer stays there', near(after, under, 1), after + ' vs ' + under);
await shot('e2-68');
for (let i = 0; i < 4; i++) {
	await notch(...p, false);
	await wait(60);
}
await wait(600);
t = await state();
ok('4 notches in: exactly 100%, no transform', t.cam[2] === 1 && t.native && near(world(t, ...p), under, 1.1), JSON.stringify(t.cam) + world(t, ...p) + ' vs ' + under);

// trackpad on the field pans, pinch zooms anywhere
await wait(1200);
s = t;
for (let i = 0; i < 10; i++) {
	await trackpad(...p, i % 2 ? 3 : 0, 7);
	await wait(16);
}
await wait(300);
t = await state();
ok('trackpad pans', near(t.cam, [s.cam[0] - 15, s.cam[1] - 70, 1], 1), t.cam + ' from ' + s.cam);
w = await win('f2.ts');
const q = [w.screen[0] + 250, w.screen[1] + 260];
const u2 = world(t, ...q);
for (let i = 0; i < 12; i++) {
	await trackpad(...q, 0, 4, { ctrl: true });
	await wait(16);
}
await wait(300);
t = await state();
ok('pinch over a window zooms at the pointer', t.cam[2] < 0.66 && t.cam[2] > 0.58 && near(world(t, ...q), u2, 1), t.cam + ' ' + world(t, ...q) + ' vs ' + u2);
await page.locator('.canvas-minimap-zoom').click();
await wait(600);

// the wheel over a window scrolls the file, also when the pointer gets on the field meanwhile
await row('f2.ts').click();
await wait(700);
w = await win('f2.ts');
s = await state();
for (let i = 0; i < 5; i++) {
	await notch(w.screen[0] + 200, w.screen[1] + 200, true);
	await wait(40);
}
const field2 = await fieldPoint();
await notch(...field2, true);
await wait(400);
t = await state();
ok('the wheel over a window scrolls it, and goes on there', near(t.cam, s.cam), t.cam + ' from ' + s.cam);
// and zooming goes on over a window that gets under the pointer
await wait(400);
s = await state();
w = await win('f2.ts');
const f3 = await fieldPoint();
await notch(...f3, true);
await wait(50);
await notch(w.screen[0] + 100, w.screen[1] + 200, true);
await wait(500);
t = await state();
ok('zooming goes on over a window', Math.abs(t.cam[2] - 1 / 1.21) < 1e-6, t.cam);
await notch(...f3, false, {});
await notch(...f3, false, {});
await wait(600);
t = await state();
ok('and back to 100%', t.cam[2] === 1 && t.native, t.cam);
// far out and back in, many notches at once
const f4 = await fieldPoint();
s = await state();
const u4 = world(s, ...f4);
for (let i = 0; i < 25; i++) {
	await notch(...f4, true);
}
await wait(900);
t = await state();
ok('zooms out to 20% and not further', Math.abs(t.cam[2] - 0.2) < 1e-9 && near(world(t, ...f4), u4, 3), t.cam);
await shot('t-overview');
await done();
