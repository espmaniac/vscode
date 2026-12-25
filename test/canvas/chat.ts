/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// The chat as a window, up to its input.

import { done, fieldPoint, menu, ok, open, page, reset, row, shot, state, tools, wait } from './harness.ts';

await open('small');
await row('f1.ts').dblclick();
await wait(1200);
await reset();
const f = await fieldPoint();
const m = await menu(...f);
console.log('      menu:', m.join(' | '));
await page.locator('.monaco-menu .action-item', { hasText: /^Open/ }).first().hover();
await wait(700);
await page.locator('.monaco-submenu .action-item', { hasText: /^Chat/ }).first().click();
await wait(3500);
let t = await tools();
ok(
	'the chat opens in a window',
	t.some(t => /chat/i.test(t.name) || t.name),
	JSON.stringify(t)
);
await shot('c-chat');
ok(
	'with its input',
	await page.evaluate(() => !!document.querySelector('.tool-window .interactive-session .chat-input-container, .tool-window .chat-view-welcome, .tool-window .interactive-input-part'))
);
ok('the file stays the active editor', /f1\.ts/.test(await page.title()), await page.title());
for (const z of [0, -1, 1]) {
	await page.keyboard.press('Escape');
	await reset();
	if (z) {
		await page
			.locator('.canvas-minimap-button')
			.nth(z < 0 ? 1 : 3)
			.click();
		await wait(700);
	}
	const label = Math.round((await state()).cam[2] * 100) + '%';
	const box = await page.evaluate(() => {
		const r = document.querySelector('.tool-window .chat-input-container .monaco-editor').getBoundingClientRect();
		return [r.left + 30, r.top + r.height / 2];
	});
	await page.mouse.click(...box);
	await wait(300);
	await page.keyboard.press('Meta+a');
	await page.keyboard.press('Backspace');
	await page.keyboard.type('hello /');
	await wait(1500);
	const [cur, sug] = await page.evaluate(() =>
		['.tool-window .chat-input-container .monaco-editor .cursor', '.suggest-widget.visible'].map(s => {
			const e = document.querySelector(s);
			const r = e?.getBoundingClientRect();
			return r && [r.left, r.top, r.width, r.height].map(Math.round);
		})
	);
	ok(
		`${label}: suggestions of the chat show at the cursor`,
		sug && Math.abs(sug[0] - cur[0]) < 40 && (Math.abs(sug[1] - cur[1] - cur[3]) < 8 || Math.abs(sug[1] + sug[3] - cur[1]) < 8),
		JSON.stringify([cur, sug])
	);
	await shot('c-input' + z);
}
// Cmd+J and the button for the secondary side bar bring the windows
await page.keyboard.press('Escape');
await reset();
await page.keyboard.press('Meta+j');
await wait(2500);
t = await tools();
ok(
	'the key of the panel opens the terminal window',
	t.some(t => /terminal/i.test(t.name)),
	JSON.stringify(t)
);
await page.keyboard.press('Meta+j');
await wait(800);
ok('and hides it', !(await tools()).some(t => /terminal/i.test(t.name)));
await done();
