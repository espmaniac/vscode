/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Views of the primary side bar as windows, with their icon in the activity bar.

import { done, fieldPoint, ok, open, page, reload, row, shot, state, tools, wait, win } from './harness.ts';

const rect = s =>
	page.evaluate(s => {
		const e = document.querySelector(s);
		if (!e || !e.getClientRects().length) {
			return;
		}
		const r = e.getBoundingClientRect();
		return r.width > 5 && r.height > 5 ? [r.left, r.top, r.width, r.height].map(Math.round) : undefined;
	}, s);
const bar = () =>
	page.evaluate(() =>
		[...document.querySelectorAll('.part.activitybar .composite-bar .action-item')].map(
			e =>
				(e.querySelector('.action-label')?.getAttribute('aria-label') ?? '').replace(/ \(.*?\)/, '') + (e.classList.contains('in-window') ? ' *' : '') + (e.classList.contains('checked') ? ' !' : '')
		)
	);
const icon = n => page.locator(`.part.activitybar .composite-bar .action-item:has(.action-label[aria-label^="${n}"])`).first();
await open('small');
await row('f1.ts').dblclick();
await wait(1200);
const start = await bar();
console.log('     ', start.join(' | '));
// the explorer is dragged out of the bar onto the canvas
const at = await fieldPoint();
const i = await icon('Explorer').boundingBox();
await page.mouse.move(i.x + 24, i.y + 24);
await page.mouse.down();
await page.mouse.move(i.x + 60, i.y + 40, { steps: 5 });
await page.mouse.move(...at, { steps: 12 });
await wait(300);
ok('shows where it lands', await page.evaluate(() => !!document.querySelector('.canvas.dropping .canvas-landing.visible')));
await shot('b-drag');
const file = (await win('f1.ts')).screen;
await page.mouse.up();
await wait(1800);
const t = await tools();
const b = await bar();
ok('the explorer is a window', t.length === 1, JSON.stringify(t));
ok('under the pointer', t[0] && at[0] > t[0].screen[0] && at[0] < t[0].screen[0] + 130 && at[1] > t[0].screen[1] - 4 && at[1] < t[0].screen[1] + 36, JSON.stringify([at, t]));
ok('its icon stays in the bar, marked', b.length === start.length && b[0].includes('*'), b.join(' | '));
ok('the side bar closes', !(await rect('.part.sidebar')), JSON.stringify(await rect('.part.sidebar')));
console.log('      file', JSON.stringify([file, (await win('f1.ts'))?.screen]));
await shot('b-window');
// files open from it
await page.locator('.tool-window .explorer-folders-view .monaco-list-row', { hasText: 'f2.ts' }).dblclick();
await wait(1200);
ok('files open from it', !!(await win('f2.ts')), JSON.stringify((await state()).windows.map(w => w.name)));
// the icon brings it to the front, then hides it, then opens it where it was
const place = async () => (await tools()).find(t => /explorer/i.test(t.name));
await icon('Explorer').click();
await wait(900);
ok('its icon brings it to the front', (await place())?.focus, JSON.stringify(await tools()));
await wait(300);
const position = async () => (await state()).windows.find(w => !w.name)?.pos;
const was = await position();
await icon('Explorer').click();
await wait(900);
ok('and hides it', !(await tools()).length && !(await bar())[0].includes('*'), (await bar()).join(' | '));
await icon('Explorer').click();
await wait(900);
ok('and shows it again, where it was', (await tools()).length === 1 && !!was && JSON.stringify(await position()) === JSON.stringify(was), JSON.stringify([was, await position()]));
await icon('Search').click();
await wait(1200);
ok('others show in the side bar', !!(await rect('.part.sidebar')) && (await tools()).length === 1, (await bar()).join(' | '));
await shot('b-search');
await icon('Search').click();
await wait(900);
await page.keyboard.press('Meta+b');
await wait(1200);
ok('the side bar opens without it', !!(await rect('.part.sidebar .split-view-view, .part.sidebar .composite')), JSON.stringify(await rect('.part.sidebar')));
await shot('b-cmdb');
await page.keyboard.press('Meta+b');
await wait(900);
ok('and closes', !(await rect('.part.sidebar')));
await page.keyboard.press('Meta+Shift+e');
await wait(900);
ok('its key goes to the window', (await tools())[0]?.focus);
// reload
await reload('.tool-window');
ok('a reload keeps the icon and the window', (await tools()).length === 1 && (await bar()).length === start.length && (await bar())[0].includes('*'), (await bar()).join(' | '));
// docked again by the guide at the left
await page.locator('.canvas-minimap-button').first().click();
await wait(800);
const w = (await tools())[0],
	c = (await state()).cam[2];
await page.mouse.move(w.screen[0] + 10 * c, w.screen[1] + 16 * c);
await page.mouse.down();
await page.mouse.move(w.screen[0] + 50, w.screen[1] + 50, { steps: 5 });
await wait(300);
const g = await rect('.canvas-dock-guide.left');
await page.mouse.move(g[0] + 20, g[1] + 20, { steps: 10 });
await wait(300);
await shot('b-dock');
const label = await page.evaluate(() => document.querySelector('.canvas-dock-preview.visible')?.textContent);
await page.mouse.up();
await wait(1500);
ok(
	'the guide at the left docks it in the side bar',
	label === 'Primary Side Bar' && !!(await rect('.part.sidebar .explorer-folders-view')) && !(await tools()).length,
	JSON.stringify([label, await rect('.part.sidebar'), await tools()])
);
ok('the bar is as at the start', JSON.stringify(await bar()) === JSON.stringify(start), (await bar()).join(' | '));
await shot('b-docked');
// the terminal at the bottom
await page.keyboard.press('Control+`');
await wait(3500);
await page.locator('.canvas-minimap-button').first().click();
await wait(800);
const tw = (await tools())[0],
	tc = (await state()).cam[2];
await page.mouse.move(tw.screen[0] + 10 * tc, tw.screen[1] + 16 * tc);
await page.mouse.down();
await page.mouse.move(tw.screen[0] + 40, tw.screen[1] + 40, { steps: 5 });
await wait(300);
const gb = await rect('.canvas-dock-guide.bottom');
await page.mouse.move(gb[0] + 20, gb[1] + 20, { steps: 10 });
await wait(300);
await shot('b-terminal');
await page.mouse.up();
await wait(1500);
ok('the guide at the bottom docks the terminal in the panel', !!(await rect('.part.panel .xterm')) && !(await tools()).length, JSON.stringify([await rect('.part.panel'), await tools()]));
await shot('b-panel');
await done();
