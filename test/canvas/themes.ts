/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// The canvas follows the color theme.

import { cmd, done, ok, open, page, reset, row, shot, wait } from './harness.ts';

await open('small');
await row('f1.ts').dblclick();
await wait(1200);
await reset();
await row('f2.ts').dblclick();
await wait(1200);
await cmd('View: Minimize Editor Window');
await page.keyboard.press('Control+`');
await wait(3500);
await page.locator('.canvas-minimap-button').first().click();
await wait(900);
const look = () =>
	page.evaluate(() => {
		const c = (s, p, ps) => {
			const e = document.querySelector(s);
			return e ? getComputedStyle(e, ps)[p] : 'none';
		};
		return {
			theme: [...document.querySelector('.monaco-workbench').classList].filter(x => /^(vs|hc)/.test(x)).join(' '),
			field: c('.part.editor > .content', 'backgroundColor') + c('.part.editor', 'backgroundColor'),
			dots: [...document.querySelectorAll('.canvas, .canvas > *')]
				.map(e => getComputedStyle(e))
				.filter(s => s.backgroundImage !== 'none')
				.map(s => s.backgroundImage.slice(0, 80) + ' ' + s.opacity)
				.join(),
			tool: c('.tool-window', 'backgroundColor'),
			toolText: c('.tool-window h2', 'color'),
			editor: c('.canvas-window .monaco-editor', 'backgroundColor'),
			terminal: c('.tool-window .xterm-viewport, .tool-window .xterm-scrollable-element', 'backgroundColor'),
			border: c('.canvas-window', 'borderTopColor') + ' ' + c('.canvas-window', 'outlineColor'),
			icon: c('.canvas-icon', 'backgroundColor'),
			iconText: c('.canvas-icon', 'color'),
			minimap: c('.canvas-minimap', 'backgroundColor')
		};
	});
const seen = [];
let n = 0;
for (const t of ['Dark 2026', 'Light Modern', 'Monokai', 'Solarized Light', 'Dark High Contrast']) {
	await page.keyboard.press('F1');
	await wait(500);
	await page.keyboard.type('Preferences: Color Theme');
	await wait(900);
	await page.locator('.quick-input-list .monaco-list-row[aria-label^="Preferences: Color Theme"]').first().click();
	await wait(1500);
	await page.keyboard.type(t);
	await wait(1200);
	await page.keyboard.press('Enter');
	await wait(2000);
	const l = await look();
	seen.push(l);
	console.log(t.padEnd(19), JSON.stringify(l));
	await shot('th-' + n++);
}
for (const k of ['field', 'tool', 'toolText', 'editor', 'icon', 'minimap']) {
	ok(`${k} follows the theme`, new Set(seen.map(s => s[k])).size >= 4, [...new Set(seen.map(s => s[k]))].join(' '));
}
await done();
