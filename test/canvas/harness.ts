/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// What the checks of the canvas share: a browser with the workbench, what shows on the canvas, and what a user does there.

import { mkdirSync } from 'fs';
import { join } from 'path';
import { chromium } from 'playwright-core';
import { createWorkspace, ROOT, SERVER_ORIGIN } from './fixtures.ts';

const SCREENSHOTS = join(ROOT, 'screenshots');
mkdirSync(SCREENSHOTS, { recursive: true });

// Without a window: the mouse on the desk does not get in the way
const browser = await chromium.launch({
	headless: true,
	channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
	executablePath: process.env.CHROMIUM_PATH,
	args: process.env.GPU ? ['--enable-gpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] : []
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
export const page = await context.newPage();

const errors = [];
page.on('console', message => {
	if (message.type() === 'error' && !/net::|404|Failed to load resource|favicon|CORS/.test(message.text())) {
		errors.push(message.text().slice(0, 400));
	}
});
page.on('pageerror', error => errors.push((error.stack ?? error.message).slice(0, 500)));

export const wait = milliseconds => page.waitForTimeout(milliseconds);
export const shot = name => page.screenshot({ path: join(SCREENSHOTS, `${name}.png`) });

//#region Results

let failed = 0;

export function ok(name, pass, info = '') {
	if (!pass) {
		failed++;
	}
	console.log(pass ? 'ok  ' : 'FAIL', name, pass ? '' : `| ${info}`);
}

export async function done() {
	console.log(failed ? `${failed} FAILED` : 'ALL OK');
	if (failed && errors.length) {
		console.log(`Errors of the page:\n${[...new Set(errors)].slice(0, 6).join('\n')}`);
	}
	await browser.close();
	process.exitCode = failed ? 1 : 0;
}

export const near = (a, b, tolerance = 0.6) => a.every((value, index) => Math.abs(value - b[index]) <= tolerance);

//#endregion

//#region Workbench

/** Opens a workspace of the fixtures, trusted and without editors. */
export async function open(workspace) {
	await page.goto(`${SERVER_ORIGIN}/?folder=${createWorkspace(workspace)}`);
	await page.waitForSelector('.explorer-folders-view .monaco-list-row', { timeout: 60000 }).catch(() => { /* it may ask for trust first */ });
	const trust = page.locator('.monaco-dialog-box .monaco-button', { hasText: /Yes, I trust/ });
	if (await trust.count()) {
		await trust.first().click();
		await wait(800);
	}
	await page.waitForSelector('.explorer-folders-view .monaco-list-row');
	await wait(4000);
	for (let i = 0; i < 3 && await page.locator('.statusbar-item', { hasText: 'Restricted Mode' }).count(); i++) {
		await cmd('Workspaces: Manage Workspace Trust');
		await wait(1000);
		await page.locator('.workspace-trust-buttons-row .monaco-button', { hasText: /^Trust$/ }).first().click({ timeout: 4000 }).catch(() => { /* trusted meanwhile */ });
		await wait(1500);
	}
	await page.keyboard.press('Escape');
	await wait(300);
	await cmd('View: Close All Editors');
	if (await page.locator('.part.auxiliarybar').isVisible().catch(() => false)) {
		await cmd('View: Toggle Secondary Side Bar Visibility');
	}
}

/** Reloads the page, once the workbench stored its state: in the browser it does so every few seconds. */
export async function reload(selector: string) {
	await wait(6000);
	await page.reload();
	await page.waitForSelector(selector, { timeout: 60000 }).catch(() => { /* what looks for it fails */ });
	await wait(5000);
}

/** Runs a command by its name. The palette lists what was used last first: names have to be exact. */
export async function cmd(name) {
	await page.keyboard.press('F1');
	await wait(500);
	await page.keyboard.type(name);
	await wait(900);
	await page.keyboard.press('Enter');
	await wait(1200);
}

export const row = name => page.locator('.explorer-folders-view .monaco-list-row', { hasText: name }).first();

/** Opens the context menu at a position, and returns its entries. */
export async function menu(x, y) {
	await page.mouse.click(x, y, { button: 'right' });
	await wait(500);
	return page.evaluate(() => {
		const roots = [...document.querySelectorAll('.context-view .shadow-root-host')].map(host => host.shadowRoot).concat([document]);
		return roots.flatMap(root => [...root.querySelectorAll('.monaco-menu .action-item .action-label')]).map(label => label.textContent.trim()).filter(Boolean);
	});
}

export async function pick(...names) {
	for (const name of names) {
		await page.locator('.monaco-menu .action-item', { hasText: new RegExp(`^${name}`) }).first().click();
		await wait(500);
	}
}

//#endregion

//#region Canvas

/** The camera as x, y and scale, and the windows of editors, with where they are on the canvas and on the screen. */
export const state = () => page.evaluate(() => {
	const all = selector => [...document.querySelectorAll(selector)];
	const rect = element => {
		const { left, top, width, height } = element.getBoundingClientRect();
		return [left, top, width, height].map(value => Math.round(value * 100) / 100);
	};
	const world = document.querySelector('.canvas-world');
	const transform = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([\d.e-]+)\)/.exec(world.style.transform);
	return {
		cam: transform ? transform.slice(1).map(Number) : [parseFloat(world.style.left), parseFloat(world.style.top), 1],
		native: !transform,
		canvas: rect(document.querySelector('.canvas')),
		windows: all('.canvas-window').filter(element => element.style.display !== 'none').map(element => ({
			name: element.querySelector('.title .tab.active .label-name, .title .label-container .label-name')?.textContent ?? '',
			tabs: [...element.querySelectorAll('.title .tab .label-name')].map(label => label.textContent),
			pos: [element.style.left, element.style.top, element.style.width, element.style.height].map(parseFloat),
			live: element.style.transform,
			z: Number(element.style.zIndex),
			screen: rect(element),
			focus: element.contains(document.activeElement)
		}))
	};
});

export const win = async name => (await state()).windows.find(window => window.name === name);

/** The windows of views. */
export const tools = () => page.evaluate(() => [...document.querySelectorAll('.canvas-window')]
	.filter(element => element.style.display !== 'none' && element.querySelector(':scope > .tool-window'))
	.map(element => {
		const { left, top, width, height } = element.getBoundingClientRect();
		return { name: element.querySelector('.tool-window > .title h2').textContent, screen: [left, top, width, height].map(Math.round), focus: element.contains(document.activeElement) };
	}));

export const icons = () => page.evaluate(() => [...document.querySelectorAll('.canvas-icon')].map(element => {
	const { left, top, width, height } = element.getBoundingClientRect();
	return {
		name: (element.querySelector('.label-name, .canvas-icon-name')?.textContent ?? '').trim(),
		count: element.querySelector('.canvas-icon-count')?.textContent,
		dirty: element.classList.contains('dirty'),
		status: element.querySelector('.canvas-icon-status')?.className.replace('canvas-icon-status', '').trim(),
		screen: [left, top, width, height].map(Math.round)
	};
}));

/** The position on the canvas of one on the screen. */
export const world = ({ cam, canvas }, x, y) => [(x - canvas[0] - cam[0]) / cam[2], (y - canvas[1] - cam[1]) / cam[2]];

/** A position of the field that no window covers. */
export const fieldPoint = () => page.evaluate(() => {
	const { left, top, right, bottom } = document.querySelector('.canvas').getBoundingClientRect();
	const isField = (x, y) => document.elementFromPoint(x, y)?.classList.contains('canvas-dots');
	for (let y = top + 60; y < bottom - 60; y += 20) {
		for (let x = left + 60; x < right - 60; x += 20) {
			if ([[0, 0], [-25, 0], [25, 0], [0, -25], [0, 25]].every(([dx, dy]) => isField(x + dx, y + dy))) {
				return [x, y];
			}
		}
	}
	return undefined;
});

/** Shows the canvas at 100%. */
export async function reset() {
	await page.locator('.canvas-minimap-zoom').click();
	await wait(600);
}

//#endregion

//#region Pointer

export async function drag(x, y, dx, dy, options = {}) {
	const button = options.button ?? 'left';
	await page.mouse.move(x, y);
	await page.mouse.down({ button });
	await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 6 });
	await page.mouse.move(x + dx, y + dy, { steps: 6 });
	await options.before?.();
	await page.mouse.up({ button });
	await wait(options.wait ?? 450);
}

/**
 * Sends a wheel event as macOS does, which the browser cannot be asked for: a notch of a mouse is 4.000244140625 pixels, a
 * trackpad sends whole ones.
 */
const wheel = (x, y, options) => page.evaluate(([x, y, { dx = 0, dy = 0, ctrl, meta }]) => {
	const event = new WheelEvent('wheel', { clientX: x, clientY: y, deltaX: dx, deltaY: dy, ctrlKey: !!ctrl, metaKey: !!meta, bubbles: true, cancelable: true, composed: true });
	Object.defineProperty(event, 'wheelDeltaY', { value: Math.round(-dy * 3) });
	Object.defineProperty(event, 'wheelDeltaX', { value: Math.round(-dx * 3) });
	Object.defineProperty(event, 'wheelDelta', { value: Math.round(-(dy || dx) * 3) });
	document.elementFromPoint(x, y).dispatchEvent(event);
}, [x, y, options]);

export const notch = (x, y, out, options = {}) => wheel(x, y, { dy: (out ? 1 : -1) * 4.000244140625, ...options });
export const trackpad = (x, y, dx, dy, options = {}) => wheel(x, y, { dx, dy, ...options });

//#endregion
