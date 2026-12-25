/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Context menus, and windows that are minimized to icons.

import { cmd, done, drag, fieldPoint, icons, menu, near, notch, ok, open, page, pick, reload, reset, row, shot, state, wait, win } from './harness.ts';

await open('files');
for (const f of ['f1.ts', 'f2.ts']) {
	await row(f).dblclick();
	await wait(1200);
}
await reset();
await row('f1.ts').click();
await wait(700);
const w = await win('f1.ts');
let i;
const m = await menu(w.screen[0] + 10, w.screen[1] + 16);
ok(
	'the grip has a menu',
	['Minimize', 'Maximize', 'Close Window', 'Close Other Editor Windows'].every(n => m.includes(n)),
	m.join(' | ')
);
await pick('Minimize');
await wait(500);
i = await icons();
ok('a minimized window is an icon with its name', i.length === 1 && i[0].name === 'f1.ts' && !(await win('f1.ts')), JSON.stringify(i));
await shot('i-1');
ok('where the window was', near(i[0].screen.slice(0, 2), w.screen.slice(0, 2), 1.5), i[0].screen + ' ' + w.screen);
let s = await state();
await page.mouse.dblclick(i[0].screen[0] + 40, i[0].screen[1] + 40);
await wait(700);
let t = await win('f1.ts');
ok('a double click opens it, where it was and as large', t && near(t.pos, w.pos) && !(await icons()).length && t.focus, JSON.stringify(t) + JSON.stringify(await icons()));
// closing another window leaves icons alone, and the camera
await page.keyboard.type('x');
await wait(300);
await cmd('View: Minimize Editor Window');
i = await icons();
ok('unsaved changes show on the icon', i[0]?.dirty, JSON.stringify(i));
s = await state();
await row('f3.ts').dblclick();
await wait(1200);
const before = (await state()).cam;
await page.keyboard.press('Meta+w');
await wait(800);
t = await state();
ok('closing a window leaves the camera and the icons', near(before, t.cam, 1) && (await icons()).length === 1, before + ' ' + t.cam + JSON.stringify(await icons()));
// moving the icon moves the window with it
await page.locator('.canvas-minimap-button').first().click();
await wait(800);
const c = (await state()).cam[2];
i = (await icons())[0];
const a = [i.screen[0] + 40 * c, i.screen[1] + 40 * c];
await drag(...a, 96 * c, 72 * c);
const j = (await icons())[0];
ok('an icon moves, on the grid', near(j.screen.slice(0, 2), [i.screen[0] + 96 * c, i.screen[1] + 72 * c], 1.5), j.screen + ' from ' + i.screen);
await page.mouse.dblclick(j.screen[0] + 40 * c, j.screen[1] + 40 * c);
await wait(700);
t = await win('f1.ts');
ok('its window opens there', near(t.pos, [w.pos[0] + 96, w.pos[1] + 72, ...w.pos.slice(2)]), t.pos + ' from ' + w.pos);
await page.keyboard.press('Meta+z');
await wait(300);
// opening the file opens the icon
await cmd('View: Minimize Editor Window');
await row('f1.ts').click();
await wait(800);
ok('opening the file opens its window', !!(await win('f1.ts')) && !(await icons()).length);
// the menu of the field
const f = await fieldPoint();
const mm = await menu(...f);
console.log('      menu:', mm.join(' | '));
await shot('i-menu');
ok(
	'the field has a menu',
	['New File', 'Open', 'Show All Windows', 'Arrange Windows', 'Minimize All Windows'].every(n => mm.includes(n)),
	mm.join(' | ')
);
await pick('New File');
await wait(900);
s = await state();
const n = s.windows.find(w => /Untitled/.test(w.name));
ok('a new file opens where the menu was', n && n.screen[0] <= f[0] + 24 && n.screen[0] > f[0] - 60 && Math.abs(n.screen[1] - f[1]) < 60, JSON.stringify(n) + ' at ' + f);
await cmd('View: Minimize All Windows');
await wait(500);
i = await icons();
ok(
	'all windows minimize, no icon on another',
	i.length === 3 && i.every((a, x) => i.every((b, y) => x === y || Math.abs(a.screen[0] - b.screen[0]) >= a.screen[2] - 2 || Math.abs(a.screen[1] - b.screen[1]) >= a.screen[3] - 2)),
	JSON.stringify(i.map(i => [i.name, i.screen]))
);
await shot('i-all');
for (let k = 0; k < 14; k++) {
	await notch(...((await fieldPoint()) ?? f), true);
	await wait(20);
}
await wait(700);
i = await icons();
ok(
	'icons stay readable from far',
	i.every(i => i.screen[2] >= 70),
	JSON.stringify(i.map(i => i.screen)) + (await state()).cam
);
await shot('i-far');
await reload('.canvas-icon');
ok('a reload keeps the icons', (await icons()).length === 3, JSON.stringify(await icons()));
await cmd('View: Restore All Windows');
await wait(700);
ok('all open again', !(await icons()).length && (await state()).windows.length === 3);
await cmd('View: Arrange Windows');
await wait(900);
await shot('i-arranged');
s = await state();
ok(
	'arranged without overlap',
	s.windows.every((a, x) =>
		s.windows.every((b, y) => x === y || a.pos[0] >= b.pos[0] + b.pos[2] || b.pos[0] >= a.pos[0] + a.pos[2] || a.pos[1] >= b.pos[1] + b.pos[3] || b.pos[1] >= a.pos[1] + a.pos[3])
	),
	JSON.stringify(s.windows.map(w => w.pos))
);
await done();
