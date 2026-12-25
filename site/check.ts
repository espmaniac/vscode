/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// node site/check.ts: opens the site as one that is published, at a public https address, and connects it to this computer

import { execFileSync, spawn } from 'child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { chromium, type Page } from 'playwright-core';
import { DATA, SITE } from './paths.ts';
import { serveSite } from './serve.ts';
import { startServer } from './server.ts';

const SITE_PORT = 8443;
const SERVER_PORT = 8010;
const QUICK_PORT = 8011;
const HOST = 'someone.github.io';
const site = `https://${HOST}:${SITE_PORT}/editor/`;

const data = join(DATA, 'check');
rmSync(data, { recursive: true, force: true });
mkdirSync(join(data, 'folder'), { recursive: true });
writeFileSync(join(data, 'folder/hello.txt'), 'hello\n');

// The browser is told to take the certificate
const [key, cert] = [join(data, 'key.pem'), join(data, 'cert.pem')];
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', `/CN=${HOST}`], { stdio: 'ignore' });
await serveSite(SITE_PORT, { key: readFileSync(key), cert: readFileSync(cert) });
const { link, address, key: token, stop } = await startServer(site, SERVER_PORT, join(data, 'server'), ['--enable-smoke-test-driver']);
process.on('exit', stop);
process.on('SIGINT', () => process.exit(130));

const browser = await chromium.launch({
	headless: true,
	channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
	executablePath: process.env.CHROMIUM_PATH,
	args: ['--ignore-certificate-errors', `--host-resolver-rules=MAP ${HOST} 127.0.0.1`, `--ip-address-space-overrides=127.0.0.1:${SITE_PORT}=public`]
});

let failed = 0;
function ok(name: string, pass: boolean, info = ''): void {
	if (!pass) {
		failed++;
	}
	console.log(pass ? 'ok  ' : 'FAIL', name, pass ? '' : `| ${info}`);
}

async function open(address: string, allowed = false): Promise<Page> {
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });
	if (allowed) {
		await context.grantPermissions(['local-network-access'], { origin: new URL(site).origin }); // what the browser asks the user
	}
	const page = await context.newPage();
	await page.goto(address);
	await page.waitForSelector('.monaco-workbench .part.editor', { timeout: 60000 });
	await page.waitForTimeout(4000);
	return page;
}

const getIndicator = async (page: Page) => await page.locator('#status\\.host').textContent() ?? '';
const getProblem = async (page: Page) => await page.locator('.site-connect .error').count() ? await page.locator('.site-connect .error').textContent() ?? '' : '';

async function runCommand(page: Page, name: string): Promise<void> {
	await page.keyboard.press('F1');
	await page.waitForTimeout(1000);
	await page.keyboard.type(name);
	await page.waitForTimeout(1500);
	await page.keyboard.press('Enter');
	await page.waitForTimeout(1500);
}

/** Whether a command in the terminal makes a file, which the explorer shows. */
async function usesTerminal(page: Page, folder: string): Promise<boolean> {
	await page.keyboard.press('Control+`');
	await page.waitForTimeout(9000);
	const made = join(folder, 'made.txt');
	for (let i = 0; i < 4 && !existsSync(made); i++) { // the shell of a slow computer may not be there yet
		await page.keyboard.type('echo from-$((40+2)) > made.txt');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(8000);
	}
	const row = page.locator('.explorer-folders-view .monaco-list-row', { hasText: 'made.txt' });
	await row.waitFor({ timeout: 10000 }).catch(() => { /* it is not shown */ });
	const text = existsSync(made) ? readFileSync(made, 'latin1').replace(/[^\x21-\x7e]/g, '') : ''; // PowerShell writes UTF-16
	return text === 'from-42' && await row.count() === 1;
}

/** Starts `connect.py` as the command of the site does, and returns its link. */
function startQuickServer(folder: string): Promise<string> {
	const server = spawn(process.platform === 'win32' ? 'python' : 'python3', ['-', site], { cwd: folder, env: { ...process.env, SERVER_PORT: String(QUICK_PORT) }, stdio: ['pipe', 'pipe', 'inherit'] });
	process.on('exit', () => server.kill());
	server.stdin.end(readFileSync(join(SITE, 'connect.py')));
	return new Promise((resolve, reject) => {
		let printed = '';
		server.stdout.on('data', data => {
			printed += data;
			const quickLink = /https:\S+#connect=\S+/.exec(printed)?.[0];
			if (quickLink) {
				resolve(quickLink);
			}
		});
		server.once('exit', code => reject(new Error(`connect.py stopped with code ${code}`)));
		server.once('error', reject);
	});
}

async function openNewFile(page: Page, language: string): Promise<void> {
	await runCommand(page, 'Create: New File');
	await page.keyboard.type('Text File');
	await page.waitForTimeout(1000);
	await page.keyboard.press('Enter');
	await page.waitForTimeout(1500);
	await runCommand(page, 'Change Language Mode');
	await page.keyboard.type(language);
	await page.waitForTimeout(1000);
	await page.keyboard.press('Enter');
	await page.waitForTimeout(5000);
}

/** Whether the editor offers `suggestion` after `code` is typed. */
async function suggests(page: Page, code: string, suggestion: string): Promise<boolean> {
	await page.keyboard.type(code);
	const row = page.locator('.suggest-widget.visible .monaco-list-row', { hasText: suggestion }).first();
	await row.waitFor({ timeout: 60000 }).catch(() => { /* there is none */ });
	return await row.count() === 1;
}

/** Waits until the page is connected, or tells why it is not. */
async function waitForAnswer(page: Page): Promise<void> {
	for (let i = 0; i < 60; i++) {
		await page.waitForTimeout(1000);
		const [indicator, problem] = await Promise.all([getIndicator(page), getProblem(page)]).catch(() => ['', '']); // while it loads again
		if (problem || /This Computer/.test(indicator)) {
			return;
		}
	}
}

async function connectByHand(enteredAddress: string | undefined, enteredToken: string): Promise<{ readonly indicator: string; readonly problem: string; readonly fields: string[] }> {
	const page = await open(site, true);
	await page.locator('#status\\.host').click();
	if (enteredAddress !== undefined) {
		await page.locator('.site-connect [name=address]').fill(enteredAddress);
	}
	if (enteredToken) {
		await page.locator('.site-connect [name=token]').fill(enteredToken);
	}
	const fields = await page.locator('.site-connect input').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value));
	await page.locator('.site-connect [type=submit]').click();
	await waitForAnswer(page);
	const result = { indicator: await getIndicator(page), problem: await getProblem(page), fields };
	await page.context().close();
	return result;
}

try {
	let page = await open(site);
	ok('it has its name', await page.title() === 'VSCodesk', await page.title());
	ok('it is dark', await page.locator('.monaco-workbench.vs-dark').count() === 1);
	ok('the site opens without a computer', /Connect to Computer/.test(await getIndicator(page)) && await page.locator('.canvas').count() === 1);
	await page.context().close();

	page = await open(site);
	await openNewFile(page, 'TypeScript');
	ok('TypeScript has suggestions without a computer', await suggests(page, 'const someone = { firstName: "a" };\nsomeone.', 'firstName'));
	await openNewFile(page, 'Python');
	ok('and Python', await suggests(page, 'import os\nos.', 'chdir'));
	await page.keyboard.press('Escape');
	await page.keyboard.type('getcwd()\nunknown_name\n');
	const mark = page.locator('.squiggly-warning').first();
	await mark.waitFor({ timeout: 30000, state: 'attached' }).catch(() => { /* fails below */ });
	ok('which marks mistakes', await mark.count() === 1);

	const again = await page.context().newPage();
	const loaded: string[] = [];
	again.on('response', response => {
		if (!response.fromServiceWorker() && response.url().includes('/out/')) {
			loaded.push(response.url());
		}
	});
	await again.goto(site);
	await again.waitForSelector('.monaco-workbench .part.editor', { timeout: 60000 });
	ok('the browser keeps the editor for the next time', await again.evaluate(() => !!navigator.serviceWorker.controller) && loaded.length === 0, loaded.join(' '));
	await page.context().close();

	page = await open(link);
	await waitForAnswer(page);
	ok('it tells why it cannot connect when the user does not allow it', /No answer/.test(await getProblem(page)), await getProblem(page));
	await page.context().close();

	page = await open(site, true);
	const loadingText = await page.locator('.site-loading').textContent() ?? '';
	await page.goto(link); // only what is after the hash changes
	await waitForAnswer(page);
	ok('the page shows that it loads, until the editor is there', loadingText.includes('Loading') && !await page.locator('.site-loading').isVisible(), loadingText);
	ok('the link connects it', /This Computer/.test(await getIndicator(page)), await getIndicator(page));
	ok('the key does not stay in the address', !page.url().includes('tkn'), page.url());

	await page.goto(`${site}?folder=${pathToFileURL(join(data, 'folder')).pathname}`);
	await page.waitForSelector('.explorer-folders-view .monaco-list-row', { timeout: 60000 }).catch(() => { /* fails below */ });
	const trust = page.locator('.monaco-dialog-box .monaco-button', { hasText: /Yes, I trust/ });
	if (await trust.count()) {
		await trust.first().click();
	}
	await page.waitForTimeout(3000);
	ok('it shows the files of the computer', await page.locator('.explorer-folders-view .monaco-list-row', { hasText: 'hello.txt' }).count() === 1);

	ok('its terminal runs on the computer', await usesTerminal(page, join(data, 'folder')));
	await page.context().close();

	ok('the key is easy to read', /^[0-9A-Z]{4}(?:-[0-9A-Z]{4}){3}$/.test(token) && address === `127.0.0.1:${SERVER_PORT}`, `${address} ${token.length}`);
	const byHand = {
		address: await connectByHand(address, token),
		typed: await connectByHand(address, token.toLowerCase().replaceAll('-', '').replaceAll('0', 'o').replaceAll('1', 'l')),
		link: await connectByHand(link, ''),
		linkAsKey: await connectByHand(undefined, link)
	};
	ok('address and key connect it too', /This Computer/.test(byHand.address.indicator), JSON.stringify(byHand.address));
	ok('and the key in small letters, without hyphens', /This Computer/.test(byHand.typed.indicator), JSON.stringify(byHand.typed));
	for (const pasted of [byHand.link, byHand.linkAsKey]) {
		ok('and the link, pasted into either field', /This Computer/.test(pasted.indicator) && pasted.fields.join(' ') === `${address} ${token}`, JSON.stringify(pasted));
	}
	const wrong = await connectByHand(address, 'wrong');
	ok('the address of this computer is there already', (await connectByHand(undefined, 'wrong')).fields[0] === '127.0.0.1:8000');
	ok('it tells that a key is wrong', /key/.test(wrong.problem), JSON.stringify(wrong));
	const other = await connectByHand('http://192.0.2.1:8000', token);
	ok('it tells that another computer needs https', /https/.test(other.problem), JSON.stringify(other));

	// The server that needs only Python
	const quickFolder = join(data, 'quick');
	mkdirSync(quickFolder);
	writeFileSync(join(quickFolder, 'hello.py'), 'import os\n');
	const quick = await startQuickServer(quickFolder);
	page = await open(quick, true);
	await waitForAnswer(page);
	ok('it opens the folder that the quick server was started in', await page.locator('.explorer-folders-view .monaco-list-row', { hasText: 'hello.py' }).count() === 1, await getProblem(page));
	ok('whose terminal runs on the computer', await usesTerminal(page, quickFolder));
	await page.context().close();
	const wrongQuick = await connectByHand(`127.0.0.1:${QUICK_PORT}`, 'wrong');
	ok('and which does not take a wrong key', /key/.test(wrongQuick.problem), JSON.stringify(wrongQuick));

	page = await browser.newPage();
	await page.goto(`http://127.0.0.1:${SERVER_PORT}/version`);
	const socket = await page.evaluate(port => new Promise<string>(resolve => {
		const socket = new WebSocket(`ws://localhost:${port}/?reconnectionToken=x`);
		socket.onopen = () => resolve('open');
		socket.onerror = () => resolve('refused');
	}), SERVER_PORT);
	ok('a page at another address may not connect', socket === 'refused', socket);
} catch (error) {
	ok('the checks run to their end', false, error instanceof Error ? error.message : String(error));
}

console.log(failed ? `${failed} FAILED` : 'ALL OK');
await browser.close();
process.exit(failed ? 1 : 0);
