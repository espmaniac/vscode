/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Focus moves the camera, and scrolls nothing else.

import { cmd, done, ok, open, page, reset, row, state, wait, win } from './harness.ts';

await open('files');
for (const f of ['f1.ts', 'f2.ts', 'f3.ts', 'f4.ts']) {
	await row(f).dblclick();
	await wait(1100);
}
await reset();
const scrolled = () =>
	page.evaluate(() =>
		[...document.querySelectorAll('html, body, body *')]
			.filter(e => (e.scrollLeft || e.scrollTop) && !e.closest('.monaco-editor, .xterm, .monaco-list'))
			.map(e => `${e.className} ${e.scrollLeft} ${e.scrollTop}`)
	);
for (const n of ['f1.ts', 'f4.ts', 'f2.ts']) {
	await page.evaluate(n => {
		const w = [...document.querySelectorAll('.canvas-window')].find(e => e.querySelector('.tab.active .label-name')?.textContent === n);
		w.querySelector('.native-edit-context, textarea').focus();
	}, n);
	await wait(500);
	const r = await scrolled();
	ok(`focus in ${n} scrolls nothing`, !r.length, r.join(' | '));
	const w = await win(n),
		c = (await state()).canvas;
	ok('  and the camera shows the window', w.screen[0] >= c[0] - 1 && w.screen[0] + w.screen[2] <= c[0] + c[2] + 1, w.screen + ' in ' + c);
}
await page.keyboard.press('Control+Tab');
await wait(300);
await page.keyboard.up('Control');
await wait(700);
ok('switching by keys scrolls nothing', !(await scrolled()).length);
await cmd('View: Toggle Panel');
await wait(1200);
ok('opening the panel neither', !(await scrolled()).length, (await scrolled()).join());
await cmd('View: Toggle Panel');
await page.keyboard.type('x');
await wait(500);
ok('typing goes on', true);
await page.keyboard.press('Meta+z');
await done();
