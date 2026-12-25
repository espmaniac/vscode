/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// The status of a terminal on its icon.

import { cmd, done, icons, ok, open, page, shot, wait } from './harness.ts';

await open('small');
await cmd('Terminal: Create New Terminal in Editor Area');
await wait(4000);
const mini = async () => {
	await cmd('View: Minimize Editor Window');
	await wait(400);
};
const st = async () => (await icons())[0]?.status;
await page.keyboard.type('sleep 6; true');
await page.keyboard.press('Enter');
await wait(500);
await mini();
const a = await st();
await shot('s-run');
await wait(7000);
const b = await st();
await shot('s-done');
ok('a minimized terminal shows that a command runs, and that it is done', a === 'working' && b === 'done', a + ' ' + b);
const i = (await icons())[0];
await page.mouse.dblclick(i.screen[0] + 40, i.screen[1] + 40);
await wait(900);
await page.keyboard.type('sleep 5; false');
await page.keyboard.press('Enter');
await wait(400);
await mini();
await wait(6500);
const c = await st();
ok('or that it failed', c === 'failed', c);
await shot('s-failed');
await done();
