/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Views as windows: the terminal, output and others, docked and back.

import { cmd, done, fieldPoint, icons, menu, near, ok, open, page, pick, reload, reset, row, shot, state, tools, wait } from './harness.ts';

await open('small');
await row('f1.ts').dblclick();
await wait(1200);
await reset();
const parts = () =>
	page.evaluate(() =>
		Object.fromEntries(['sidebar', 'panel', 'auxiliarybar'].map(p => [p, (e => !!e && e.getClientRects().length > 0 && e.getBoundingClientRect().width > 5)(document.querySelector('.part.' + p))]))
	);
ok('no empty panels at the start', !(await parts()).panel && !(await parts()).auxiliarybar, JSON.stringify(await parts()));
await page.keyboard.press('Control+`');
await wait(3500);
let t = await tools();
ok('the terminal opens in a window', t.length === 1 && t[0].focus && !(await parts()).panel, JSON.stringify(t) + JSON.stringify(await parts()));
await page.keyboard.type('echo ok-$((40+2))');
await page.keyboard.press('Enter');
await wait(1200);
ok('and runs', await page.evaluate(() => [...document.querySelectorAll('.tool-window .xterm-rows > div')].some(e => e.textContent.includes('ok-42'))));
await shot('w-term');
await page.keyboard.press('Control+`');
await wait(700);
ok('the same key hides it', !(await tools()).length, JSON.stringify(await tools()));
await page.keyboard.press('Control+`');
await wait(1200);
const u = await tools();
ok(
	'and shows it again, in the same place',
	u.length === 1 &&
	near(u[0].screen.slice(2), t[0].screen.slice(2), 1) &&
	(await page.evaluate(() => [...document.querySelectorAll('.tool-window .xterm-rows > div')].some(e => e.textContent.includes('ok-42')))),
	JSON.stringify([t, u])
);
// the active file stays what it is
await cmd('View: Toggle Problems').catch(() => { });
await wait(900);
await cmd('View: Toggle Output');
await wait(1200);
t = await tools();
ok('several tools show at once', t.length === 3, JSON.stringify(t.map(t => t.name)));
const title = await page.evaluate(() => document.title);
ok('the file stays the active editor', /f1\.ts/.test(title), title);
await page.locator('.canvas-minimap-button').first().click();
await wait(900);
await shot('w-three');
// a menu on its title, docked and back
const at = async n => {
	const x = (await tools()).find(t => t.name.toLowerCase().includes(n));
	const c = (await state()).cam[2];
	return x && [x.screen[0] + 120 * c, x.screen[1] + 16 * c];
};
let m = await menu(...(await at('output')));
ok(
	'its title has a menu',
	['Minimize', 'Dock', 'Close'].every(n => m.includes(n)),
	m.join(' | ')
);
await pick('Minimize');
await wait(500);
const i = await icons();
ok(
	'it minimizes to an icon',
	i.some(i => /output/i.test(i.name)),
	JSON.stringify(i)
);
await shot('w-icon');
await cmd('View: Toggle Output');
await wait(900);
ok('and opens by its command', !(await icons()).length && !!(await at('output')));
m = await menu(...(await at('output')));
await page.locator('.monaco-menu .action-item', { hasText: /^Dock/ }).first().hover();
await wait(600);
await page
	.locator('.monaco-menu .action-item', { hasText: /^Panel/ })
	.last()
	.click();
await wait(1500);
ok(
	'docks into the panel',
	(await parts()).panel && !(await at('output')) && (await page.evaluate(() => /output/i.test(document.querySelector('.part.panel')?.textContent ?? ''))),
	JSON.stringify(await parts())
);
await shot('w-docked');
// dragged out of the panel by its tab
const tab = await page.evaluate(() => {
	const e = [...document.querySelectorAll('.part.panel .composite-bar .action-item, .part.panel .title-label h2')].find(
		e => /output/i.test(e.textContent + (e.getAttribute('aria-label') ?? '') + (e.querySelector('a')?.getAttribute('aria-label') ?? '')) && e.getClientRects().length
	);
	const r = e?.getBoundingClientRect();
	return r && [r.left + r.width / 2, r.top + r.height / 2];
});
const f = await fieldPoint();
if (tab && f) {
	await page.mouse.move(...tab);
	await page.mouse.down();
	await page.mouse.move(tab[0] + 10, tab[1] - 10, { steps: 4 });
	await page.mouse.move(f[0] - 15, f[1] - 5, { steps: 12 });
	await page.mouse.move(...f, { steps: 4 });
	await wait(200);
	await page.mouse.up();
	await wait(1500);
}
t = await tools();
ok(
	'dragged onto the field it is a window there again',
	t.some(t => /output/i.test(t.name) && Math.abs(t.screen[0] - f[0]) < 60 && Math.abs(t.screen[1] - f[1]) < 60),
	JSON.stringify([tab, f, t])
);
ok('the empty panel goes', !(await parts()).panel, JSON.stringify(await parts()));
// dropped on the side bar it docks there
const o = await at('output');
await page.mouse.move(...o);
await page.mouse.down();
await page.mouse.move(o[0] - 60, o[1] + 10, { steps: 5 });
await page.mouse.move(180, 500, { steps: 12 });
await wait(200);
const mark = await page.evaluate(() => document.querySelector('.canvas-dock-preview.visible')?.textContent);
await page.mouse.up();
await wait(1500);
ok(
	'dropped on the side bar it docks there',
	/Side Bar/.test(mark ?? '') && !(await at('output')) && (await page.evaluate(() => /output/i.test(document.querySelector('.part.sidebar .title')?.textContent ?? ''))),
	mark + ' ' + (await page.evaluate(() => document.querySelector('.part.sidebar .title')?.textContent))
);
await shot('w-side');
await cmd('View: Show Explorer');
await wait(600);
// opened from the menu of the field, at that place
await page.locator('.canvas-minimap-button').first().click();
await wait(900);
const g = await fieldPoint();
m = await menu(...g);
await page.locator('.monaco-menu .action-item', { hasText: /^Open/ }).first().hover();
await wait(700);
const sub = await page.evaluate(() => {
	const roots = [...document.querySelectorAll('.shadow-root-host')].map(h => h.shadowRoot).concat([document]);
	return roots
		.flatMap(r => [...r.querySelectorAll('.monaco-submenu .action-label')])
		.map(e => e.textContent.trim())
		.filter(Boolean);
});
console.log('      open:', sub.join(' | '));
await shot('w-open');
await page
	.locator('.monaco-submenu .action-item', { hasText: /^Search/ })
	.first()
	.click();
await wait(1500);
t = await tools();
ok(
	'a tool opens where the menu was',
	t.some(t => /search/i.test(t.name) && Math.abs(t.screen[0] - g[0]) < 60),
	JSON.stringify([g, t])
);
await shot('w-search');
const list = async () =>
	(await tools())
		.map(t => t.name)
		.sort()
		.join();
const before = await list(),
	cam = (await state()).cam;
await reload('.tool-window');
ok('a reload brings the tools back', (await list()) === before, before + ' / ' + (await list()));
ok('and the camera', near(cam, (await state()).cam, 0.6), cam + ' ' + (await state()).cam);
await shot('w-reload');
await done();
