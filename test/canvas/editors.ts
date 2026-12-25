/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Editors, their popups and terminals at several scales.

import { cmd, done, notch, ok, open, page, reset, row, shot, state, wait } from './harness.ts';

await open('files');
await row('a.ts').dblclick();
await wait(1500);
await reset();
const rect = s =>
	page.evaluate(s => {
		const e = [...document.querySelectorAll(s)].find(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
		const r = e?.getBoundingClientRect();
		return r && [r.left, r.top, r.width, r.height];
	}, s);
const zoomTo = async n => {
	await reset();
	await page
		.locator('.canvas-minimap-button')
		.nth(n < 0 ? 1 : 3)
		.click();
	await wait(700);
	return (await state()).cam[2];
};
for (const z of [0, -1, 1]) {
	if (z) {
		await zoomTo(z);
	} else {
		await reset();
	}
	const k = (await state()).cam[2];
	const label = Math.round(k * 100) + '%';
	await row('a.ts').click();
	await wait(600);
	// a click puts the cursor between the letters clicked at
	const l = await page.evaluate(() => {
		const l = [...document.querySelectorAll('.monaco-editor .view-line')].find(e => e.textContent.replace(/\u00a0/g, ' ').startsWith('// line 5 '));
		const r = l.querySelector('span').getBoundingClientRect();
		return [r.left, r.top, r.width, r.height, l.textContent.length];
	});
	await page.mouse.click(l[0] + (l[2] * 10) / l[4] + 1, l[1] + l[3] / 2);
	await wait(300);
	const pos = await page.evaluate(() => [...document.querySelectorAll('.statusbar-item')].map(e => e.textContent).find(t => /Ln \d/.test(t)));
	ok(`${label}: the cursor goes where clicked`, pos === 'Ln 11, Col 11', pos);
	await page.keyboard.press('Control+g');
	await wait(400);
	await page.keyboard.type('6:7');
	await page.keyboard.press('Enter');
	await wait(400);
	await page.keyboard.press('Control+Space');
	await wait(1800);
	const cur = await rect('.monaco-editor .cursor'),
		sug = await rect('.suggest-widget.visible');
	ok(`${label}: suggestions show at the cursor`, sug && Math.abs(sug[1] - cur[1] - cur[3]) < 2.5 && Math.abs(sug[0] - cur[0]) < 40, `${sug} cursor ${cur}`);
	if (z === -1) {
		await shot('t-suggest');
	}
	await page.keyboard.press('Escape');
	await wait(200);
	const word = await page.evaluate(() => {
		const s = [...document.querySelectorAll('.monaco-editor .view-line span span')].find(e => e.textContent === 'hello');
		const r = s.getBoundingClientRect();
		return [r.left, r.top, r.width, r.height];
	});
	await page.mouse.move(word[0] + 5, word[1] + word[3] / 2);
	await page.mouse.move(word[0] + 8, word[1] + word[3] / 2);
	await wait(1500);
	const hov = await rect('.monaco-resizable-hover, .monaco-hover:not(.hidden)');
	ok(`${label}: the hover shows at the word`, hov && Math.abs(hov[0] - word[0]) < 12 && (Math.abs(hov[1] + hov[3] - word[1]) < 6 || Math.abs(hov[1] - word[1] - word[3]) < 6), `${hov} word ${word}`);
	await page.mouse.move(400, 5);
	await wait(400);
	// the scrollbar follows the pointer
	const sl = await rect('.monaco-editor .scrollbar.vertical .slider');
	if (sl) {
		await page.mouse.move(sl[0] + 4, sl[1] + 10);
		await page.mouse.down();
		await page.mouse.move(sl[0] + 4, sl[1] + 50, { steps: 5 });
		const sm = await rect('.monaco-editor .scrollbar.vertical .slider');
		await page.mouse.up();
		ok(`${label}: the scrollbar follows the pointer`, Math.abs(sm[1] - sl[1] - 40) < 2, `${sm} from ${sl}`);
		await notch(sl[0] - 200, sl[1] + 60, false);
		for (let i = 0; i < 60; i++) {
			await notch(sl[0] - 200, sl[1] + 60, false, { dy: -40 });
		}
		await wait(400);
	}
}
await reset();
await cmd('Terminal: Create New Terminal in Editor Area');
await wait(2500);
await page.keyboard.type(`clear; seq 1 12 | sed 's/$/ abcdefghijklmnopqrstuvwxyz/'`);
await page.keyboard.press('Enter');
await wait(1500);
for (const z of [0, -1, 1]) {
	if (z) {
		await zoomTo(z);
	}
	const label = Math.round((await state()).cam[2] * 100) + '%';
	const g = await page.evaluate(() => {
		const rows = [...document.querySelectorAll('.xterm-rows > div')].filter(e => e.getClientRects().length);
		const i = rows.findIndex(e => e.textContent.startsWith('9 abcdef'));
		if (i < 0) {
			return undefined;
		}
		const r = rows[i].getBoundingClientRect(),
			s = rows[i].closest('.xterm-screen').getBoundingClientRect(),
			p = rows[i].querySelector('span');
		return { top: r.top, h: r.height, left: s.left, cw: p.getBoundingClientRect().width / p.textContent.length };
	});
	if (!g) {
		ok(`${label}: terminal runs`, false);
		await shot('t-term');
		break;
	}
	const y = g.top + g.h / 2,
		x1 = g.left + g.cw * 5 + 1,
		x2 = g.left + g.cw * 15 + 1;
	await page.mouse.move(x1, y);
	await page.mouse.down();
	await page.mouse.move((x1 + x2) / 2, y, { steps: 4 });
	await page.mouse.move(x2, y, { steps: 4 });
	await page.mouse.up();
	await wait(300);
	const sel = await page.evaluate(() => {
		const e = [...document.querySelectorAll('.xterm-selection div')].find(e => e.getClientRects().length);
		const r = e?.getBoundingClientRect();
		return r && [r.left, r.right, r.top];
	});
	ok(
		`${label}: the terminal selects what the mouse marks`,
		sel && Math.abs((sel[0] - g.left) / g.cw - 5) < 0.2 && Math.abs((sel[1] - g.left) / g.cw - 15) < 0.2 && Math.abs(sel[2] - g.top) < 1.5,
		sel && `cells ${(sel[0] - g.left) / g.cw}..${(sel[1] - g.left) / g.cw}, ${sel[2] - g.top}`
	);
	await page.mouse.click(x1, y);
}
await shot('t-term');
await reset();
await done();
