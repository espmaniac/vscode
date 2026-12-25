/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Windows with several tabs: joining and splitting off.

import { done, drag, fieldPoint, near, ok, open, page, reset, row, shot, state, wait, win } from './harness.ts';

await open('files');
for (const f of ['f1.ts', 'f2.ts', 'f3.ts']) {
	await row(f).dblclick();
	await wait(1200);
}
await page.locator('.canvas-minimap-button').first().click();
await wait(900);
const tabs = async () =>
	(await state()).windows
		.map(w => w.tabs.join('+'))
		.sort()
		.join(' ');
const tab = n =>
	page.evaluate(n => {
		const t = [...document.querySelectorAll('.canvas-window .tab')].find(e => e.querySelector('.label-name').textContent === n);
		const r = t.getBoundingClientRect();
		return [r.left + r.width * 0.4, r.top + r.height / 2];
	}, n);
const zoomTo = async () => {
	const c = (await state()).cam[2];
	return c;
};
console.log('      scale', await zoomTo(), await tabs());
if ((await zoomTo()) < 0.5) {
	await page.locator('.canvas-minimap-button').nth(3).click();
	await wait(600);
}
const see = async (...n) => {
	for (const f of n) {
		await row(f).click();
		await wait(700);
	}
};

// the only tab moves the window, smoothly
await reset();
await see('f1.ts');
let w = await win('f1.ts'),
	t;
let p = await tab('f1.ts');
await page.mouse.move(...p);
await page.mouse.down();
let worst = 0;
for (let i = 1; i <= 16; i++) {
	await page.mouse.move(p[0] + i * 3, p[1] - i * 3);
	await wait(18);
	if (i > 2) {
		const n = await win('f1.ts');
		worst = Math.max(worst, Math.abs(n.screen[0] - w.screen[0] - i * 3), Math.abs(n.screen[1] - w.screen[1] + i * 3));
	}
}
await page.mouse.up();
await wait(400);
t = await win('f1.ts');
ok('dragging the only tab moves the window, in every frame', worst < 0.6 && near(t.pos, [w.pos[0] + 48, w.pos[1] - 48, 720, 528]), worst + ' ' + t.pos + ' from ' + w.pos);
// the grip moves it too
w = t;
await drag(w.screen[0] + 10, w.screen[1] + 16, 0, 48);
t = await win('f1.ts');
ok('so does the grip', near(t.pos, [w.pos[0], w.pos[1] + 48, 720, 528]), t.pos + ' from ' + w.pos);

// dropped on the title of another window it becomes a tab there
for (let i = 0; i < 2; i++) {
	await page.locator('.canvas-minimap-button').nth(1).click();
	await wait(500);
}
await see('f2.ts', 'f1.ts');
p = await tab('f1.ts');
let q = await tab('f2.ts');
await page.mouse.move(...p);
await page.mouse.down();
await page.mouse.move((p[0] + q[0]) / 2, p[1] + 30, { steps: 8 });
await page.mouse.move(q[0] + 60, q[1], { steps: 8 });
await wait(150);
await shot('t-join');
const marks = await page.evaluate(() => [
	document.querySelectorAll('.join-target').length,
	document.querySelectorAll('.joining').length,
	document.querySelector('.canvas-landing').classList.contains('visible')
]);
await page.mouse.up();
await wait(900);
ok('it shows that it joins', marks.join() === '1,1,false', marks);
ok('a window dropped on a title becomes a tab there', (await tabs()) === 'f2.ts+f1.ts f3.ts', await tabs());
await shot('t-joined');
ok('nothing is left behind', await page.evaluate(() => !document.querySelector('.join-target, .joining, .canvas-window.lifted')));
// but not when moved by the grip
w = await win('f3.ts');
await see('f3.ts');
w = await win('f3.ts');
q = await tab('f1.ts');
await drag(w.screen[0] + 7, w.screen[1] + 11, q[0] + 60 - w.screen[0] - 7, q[1] - w.screen[1] - 11);
ok('moved by the grip it stays a window', (await tabs()) === 'f2.ts+f1.ts f3.ts', await tabs());
await page.keyboard.press('Escape');
await page.locator('.canvas-minimap-button').first().click();
await wait(800);
w = await win('f3.ts');
await drag(w.screen[0] + 7, w.screen[1] + 11, 0, 260);

// tabs switch by a click, and one of several is dragged out to a window of its own
await see('f1.ts');
q = await tab('f2.ts');
await page.mouse.click(...q);
await wait(600);
ok('a click switches the tab', !!(await win('f2.ts')) && !(await win('f1.ts')), JSON.stringify((await state()).windows.map(w => w.name)));
const to = await fieldPoint();
q = await tab('f1.ts');
await page.mouse.move(...q);
await page.mouse.down();
await page.mouse.move(q[0] + 20, q[1] + 10, { steps: 4 });
await page.mouse.move(to[0] - 10, to[1] - 10, { steps: 10 });
await page.mouse.move(...to, { steps: 3 });
await wait(200);
await page.mouse.up();
await wait(1200);
ok('a tab dropped on the field gets a window', (await tabs()) === 'f1.ts f2.ts f3.ts', await tabs());
await shot('t-out');
// a file dropped into a window is a tab
await page.locator('.canvas-minimap-button').first().click();
await wait(800);
w = await win('f2.ts');
const from = await row('f5.ts').boundingBox();
await row('f2.ts').click();
await wait(700);
w = await win('f2.ts');
const m2 = [w.screen[0] + w.screen[2] / 2, w.screen[1] + w.screen[3] / 2];
await page.mouse.move(from.x + 60, from.y + 10);
await page.mouse.down();
await page.mouse.move(m2[0] - 20, m2[1], { steps: 10 });
await page.mouse.move(...m2, { steps: 4 });
await wait(250);
await page.mouse.up();
await wait(1500);
ok('a file dropped into a window is a tab there', (await tabs()) === 'f1.ts f2.ts+f5.ts f3.ts', await tabs());
// many tabs leave the grip, closing them one by one closes the window last
await page.keyboard.press('Meta+w');
await wait(600);
await done();
