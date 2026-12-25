/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// The editor as a static page. By itself it edits files in the browser; connected to the server of the editor that runs on
// the computer of the user, it has the files, the terminals and the extensions of that computer.

/** What the page uses of the editor, see `src/vs/workbench/browser/web.api.ts`. */
interface IUri {
	readonly scheme: string;
	readonly path: string;
}

interface IEmitter<T> {
	readonly event: unknown;
	fire(value: T): void;
}

interface IEditor {
	create(container: HTMLElement, options: object): void;
	readonly Emitter: new <T>() => IEmitter<T>;
	readonly Menu: { readonly CommandPalette: number; readonly StatusBarWindowIndicatorMenu: number };
	readonly URI: { parse(value: string): IUri; from(components: { scheme: string; authority: string; path: string; query?: string }): IUri };
}

interface IWorkspace {
	readonly folderUri?: IUri;
	readonly workspaceUri?: IUri;
}

/** Where the server is, and what it lets the page in with. */
interface IConnection {
	readonly secure: boolean;
	readonly hostname: string;
	readonly authority: string;
	readonly token: string | undefined;
}

const STORAGE_KEY = 'site.connection';
const DEFAULT_ADDRESS = '127.0.0.1:8000';
const WRONG_KEY = 'The server does not take this key. It may have another one since it was started again.';

//#region Loading

const status = document.querySelector('.site-loading [role=status]')!;

/** Adds an element that loads something, and waits for that. */
function loadElement(element: HTMLElement): Promise<void> {
	return new Promise((resolve, reject) => {
		element.addEventListener('load', () => resolve());
		element.addEventListener('error', () => reject(new Error('Not loaded')));
		document.head.append(element);
	});
}

/**
 * Starts `worker.ts`, which keeps the files of the editor in the browser. The page also works without it, such as in a browser
 * that keeps nothing.
 */
async function startWorker(): Promise<void> {
	const version = await getOwnVersion();
	if (!version || !navigator.serviceWorker) {
		return;
	}

	const url = new URL(`./worker.js?version=${version}`, location.href).href;
	const isInUse = () => navigator.serviceWorker.controller?.scriptURL === url;
	if (isInUse()) {
		return;
	}

	const inUse = new Promise<void>(resolve => navigator.serviceWorker.addEventListener('controllerchange', () => {
		if (isInUse()) {
			resolve();
		}
	}));
	const { active } = await navigator.serviceWorker.register(url);
	if (active?.scriptURL !== url) { // otherwise the user reloads the page without what the browser keeps
		await inUse;
	}
}

/** Loads what suggestions need, so that they are there when the user opens a file. */
async function loadLanguages(): Promise<void> {
	if (!navigator.serviceWorker?.controller) {
		return; // nothing would keep it
	}

	const extensions = new URL('./extensions/', location.href);
	for (const file of [
		'typescript-language-features/dist/browser/extension.js',
		'typescript-language-features/dist/browser/typescript/tsserver.web.js',
		'typescript-language-features/dist/browser/typescript/bundledFiles.json',
		'html-language-features/client/dist/browser/htmlClientMain.js',
		'html-language-features/server/dist/browser/htmlServerMain.js',
		'css-language-features/client/dist/browser/cssClientMain.js',
		'css-language-features/server/dist/browser/cssServerMain.js',
		'json-language-features/client/dist/browser/jsonClientMain.js',
		'json-language-features/server/dist/browser/jsonServerMain.js'
	]) {
		await fetch(new URL(file, extensions), { priority: 'low' }).then(response => response.arrayBuffer()).catch(() => { /* it loads when it is needed */ });
	}
}

async function loadEditor(): Promise<IEditor> {
	try {
		await Promise.race([startWorker(), new Promise(resolve => setTimeout(resolve, 5000))]).catch(error => console.warn('The browser does not keep the editor', error));
		await Promise.all([
			loadElement(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: './out/vs/workbench/workbench.web.main.internal.css' })),
			loadElement(Object.assign(document.createElement('script'), { src: './out/nls.messages.js' }))
		]);
		return await import(new URL('./out/vs/workbench/workbench.web.main.internal.js', location.href).href);
	} catch (error) {
		document.querySelector('.site-loading progress')!.remove();
		status.textContent = 'The editor did not load. Check the connection to the internet, then reload the page.';
		throw error;
	}
}

const { create, Emitter, Menu, URI } = await loadEditor();

//#endregion

//#region Connection

const isThisComputer = (hostname: string) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

/** Reads the link that the server prints: the site, and after the hash the address and the key. */
function parseLink(link: string): { readonly address: string; readonly token: string | undefined } | undefined {
	const hash = new URLSearchParams(link.includes('#') ? link.trim().slice(link.trim().indexOf('#') + 1) : '');
	const address = hash.get('connect');
	return address ? { address, token: hash.get('tkn') ?? undefined } : undefined;
}

/**
 * Reads what the user enters: `127.0.0.1:8000`, `computer.example.com`, a URL, or the whole link that the server prints.
 */
function parseConnection(address: string, token?: string): IConnection | undefined {
	address = address.trim();
	const link = parseLink(address);
	if (link) {
		return parseConnection(link.address, link.token ?? token);
	}

	const hasScheme = /^https?:\/\//.test(address);
	const guess = hasScheme ? address : `https://${address}`;
	if (!address || !URL.canParse(guess)) {
		return undefined;
	}

	// Browsers let a page that is served over https reach this computer without it, and only this computer
	const url = new URL(guess);
	const secure = hasScheme ? url.protocol === 'https:' : !isThisComputer(url.hostname);
	return {
		secure,
		hostname: url.hostname,
		authority: `${url.hostname}:${url.port || (secure ? 443 : 80)}`,
		token: (token ?? '').trim() || url.searchParams.get('tkn') || undefined
	};
}

/**
 * The key as `site/server.ts` makes it, `K7QM-4T9X-2HRD-W8NB`, from one that was entered in small letters, without the hyphens
 * or with a letter that looks like a digit. Nothing if it cannot be such a key.
 */
function toPrintedKey(key: string): string | undefined {
	const symbols = key.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
	return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(symbols) ? symbols.match(/.{4}/g)!.join('-') : undefined;
}

const getAddress = ({ secure, authority }: IConnection) => `${secure ? 'https' : 'http'}://${authority}`;

/** Returns why the page cannot connect, or nothing if it can. */
async function check(connection: IConnection): Promise<string | undefined> {
	if (!connection.secure && !isThisComputer(connection.hostname)) {
		return 'A browser lets this page reach another computer only at an https address.';
	}

	let version;
	try {
		// Browsers ask the user now whether this page may reach the computer
		const response = await fetch(`${getAddress(connection)}/version`, { signal: AbortSignal.timeout(30000) });
		version = (await response.text()).trim();
	} catch {
		return `No answer from ${connection.authority}. Is the server running there, was it started for ${location.origin}, and did you allow this page to reach devices on your network?`;
	}

	const own = await getOwnVersion();
	if (own && version && own !== version) {
		return `The server is another version (${version.slice(0, 8)}) than this page (${own.slice(0, 8)}).`;
	}

	// It refuses a wrong key before it looks for the file
	const { status } = await fetch(`${getAddress(connection)}/vscode-remote-resource?${new URLSearchParams({ path: '/no-such-file', ...(connection.token ? { tkn: connection.token } : undefined) })}`).catch(() => ({ status: 0 }));
	return status === 403 ? WRONG_KEY : undefined;
}

async function getOwnVersion(): Promise<string | undefined> {
	const response = await fetch('./version.txt', { cache: 'no-cache' }).catch(() => undefined);
	return response?.ok ? (await response.text()).trim() : undefined;
}

function readConnection(): IConnection | undefined {
	// The link of the server. The key does not stay in the address bar, nor in the history
	const link = parseConnection(location.hash.includes('connect=') ? location.hash : '');
	if (link) {
		history.replaceState(null, '', location.pathname + location.search);
		return link;
	}

	const stored = sessionStorage.getItem(STORAGE_KEY); // as long as the tab is there
	return stored ? JSON.parse(stored) : undefined;
}

function connect(connection: IConnection): void {
	sessionStorage.setItem(STORAGE_KEY, JSON.stringify(connection));
	location.href = location.pathname; // folders are others there
}

function disconnect(): void {
	sessionStorage.removeItem(STORAGE_KEY);
	location.href = location.pathname;
}

/** The element of the editor, which has the colors of the theme. It is there a moment after `create`. */
async function getWorkbench(): Promise<HTMLElement> {
	for (; ;) {
		const workbench = document.querySelector<HTMLElement>('.monaco-workbench');
		if (workbench) {
			return workbench;
		}
		await new Promise(resolve => setTimeout(resolve, 50));
	}
}

async function showConnectDialog(connection: IConnection | undefined, error = ''): Promise<void> {
	const dialog = document.createElement('dialog');
	dialog.className = 'site-connect';
	dialog.innerHTML = `
		<form method="dialog">
			<h2>Connect to Your Computer</h2>
			<p>Work with its files, terminals and extensions.</p>
			<h3>1. Install and start the server</h3>
			<div class="systems" role="group" aria-label="System of your computer"><button type="button">Windows</button><button type="button">macOS</button><button type="button">Linux</button></div>
			<p class="where"></p>
			<p class="command"><code></code><button type="button" class="secondary copy">Copy</button></p>
			<h3>2. Enter the key that it prints</h3>
			<p>Or paste its link.</p>
			<label>Address<input name="address" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${DEFAULT_ADDRESS}" required></label>
			<label>Key<input name="token" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX"></label>
			<p class="error" role="alert"></p>
			<div class="buttons"><button type="button" class="secondary cancel">Cancel</button><button type="submit">Connect</button></div>
		</form>`;
	const code = dialog.querySelector('code')!;
	const copy = dialog.querySelector<HTMLButtonElement>('.copy')!;
	copy.addEventListener('click', async () => {
		await navigator.clipboard.writeText(code.textContent ?? '');
		copy.textContent = 'Copied';
	});

	const site = new URL('./', `${location.origin}${location.pathname}`).href;
	const systems = Array.from(dialog.querySelectorAll<HTMLButtonElement>('.systems button'));
	const showCommand = (system: string) => {
		systems.forEach(button => button.setAttribute('aria-pressed', String(button.textContent === system)));
		dialog.querySelector('.where')!.textContent = `Run this in ${system === 'Windows' ? 'PowerShell' : 'a terminal'} on your computer. It installs the server only the first time.`;
		code.textContent = isThisComputer(location.hostname) ? `node site/start.ts ${site}` : system === 'Windows' ? `irm ${site}connect.ps1 | iex` : `curl -fsSL ${site}connect.sh | sh`;
		copy.textContent = 'Copy';
	};
	systems.forEach(button => button.addEventListener('click', () => showCommand(button.textContent!)));
	showCommand(/Windows/.test(navigator.userAgent) ? 'Windows' : /Mac/.test(navigator.userAgent) ? 'macOS' : 'Linux');
	const [address, token] = dialog.querySelectorAll('input');
	const message = dialog.querySelector('.error')!;
	const submit = dialog.querySelector<HTMLButtonElement>('[type=submit]')!;
	address.value = !connection ? DEFAULT_ADDRESS : connection.secure === isThisComputer(connection.hostname) ? getAddress(connection) : connection.authority;
	token.value = connection?.token ?? '';
	message.textContent = error;

	// The editor has its own idea of keys
	for (const type of ['keydown', 'keypress', 'keyup', 'paste', 'copy', 'cut']) {
		dialog.addEventListener(type, e => e.stopPropagation());
	}
	for (const input of [address, token]) {
		input.addEventListener('input', e => {
			const isTyped = e instanceof InputEvent && e.data?.length === 1; // a link is not complete then
			const link = isTyped ? undefined : parseLink(input.value);
			if (link?.token) {
				address.value = link.address;
				token.value = link.token;
			}
		});
	}
	dialog.querySelector('.cancel')!.addEventListener('click', () => dialog.close());
	dialog.addEventListener('close', () => dialog.remove());
	dialog.addEventListener('submit', async e => {
		e.preventDefault();
		let entered = parseConnection(address.value, token.value);
		submit.disabled = true;
		message.textContent = '';
		let problem = entered ? await check(entered) : 'This is not an address.';
		const printedKey = toPrintedKey(token.value);
		if (entered && problem === WRONG_KEY && printedKey && printedKey !== entered.token) {
			entered = { ...entered, token: printedKey };
			problem = await check(entered);
		}
		submit.disabled = false;
		if (problem) {
			message.textContent = problem;
		} else if (entered) {
			connect(entered);
		}
	});
	(await getWorkbench()).append(dialog);
	dialog.showModal();
	token.select(); // the address is most often right already
}

//#endregion

//#region Editor

/** A web socket to the server, which on this computer is not encrypted, although the page is. */
function createWebSocket(connection: IConnection, url: string): object {
	const target = new URL(url);
	target.protocol = connection.secure ? 'wss:' : 'ws:';
	const socket = new WebSocket(target);
	socket.binaryType = 'arraybuffer';
	const onData = new Emitter<ArrayBuffer>();
	const onOpen = new Emitter<void>();
	const onClose = new Emitter<object>();
	const onError = new Emitter<globalThis.Event>();
	socket.addEventListener('open', () => onOpen.fire());
	socket.addEventListener('message', e => onData.fire(e.data));
	socket.addEventListener('error', e => onError.fire(e));
	socket.addEventListener('close', e => onClose.fire({ code: e.code, reason: e.reason, wasClean: e.wasClean, event: e }));
	return {
		onData: onData.event, onOpen: onOpen.event, onClose: onClose.event, onError: onError.event,
		send: (data: ArrayBuffer) => {
			if (socket.readyState === WebSocket.OPEN) {
				socket.send(data);
			}
		},
		close: () => socket.close()
	};
}

function createWorkspaceProvider(connection: IConnection | undefined): object {
	const query = new URLSearchParams(location.search);
	const toUri = (value: string) => connection && value.startsWith('/') ? URI.from({ scheme: 'vscode-remote', authority: connection.authority, path: value }) : URI.parse(value);
	const folder = query.get('folder');
	const file = query.get('workspace');
	const payload = query.get('payload');
	const workspace: IWorkspace | undefined = folder ? { folderUri: toUri(folder) } : file ? { workspaceUri: toUri(file) } : undefined;
	return {
		workspace,
		trusted: true,
		payload: payload ? new Map(JSON.parse(payload)) : undefined,
		open: async (target: IWorkspace | undefined, options?: { readonly reuse?: boolean; readonly payload?: object }) => {
			const url = new URL(location.pathname, location.origin);
			const uri = target?.folderUri ?? target?.workspaceUri;
			if (uri) {
				url.searchParams.set(target?.folderUri ? 'folder' : 'workspace', connection && uri.scheme === 'vscode-remote' ? uri.path : uri.toString());
			} else {
				url.searchParams.set('ew', 'true');
			}
			if (options?.payload) {
				url.searchParams.set('payload', JSON.stringify(options.payload));
			}
			if (options?.reuse) {
				location.href = url.toString();
				return true;
			}
			return !!window.open(url.toString()); // the new tab has the connection of this one
		}
	};
}

// The link of the server, in a tab that has the site open already
addEventListener('hashchange', () => {
	if (parseLink(location.hash)) {
		location.reload();
	}
});

const connection = readConnection();
if (connection) {
	status.textContent = `Connecting to ${isThisComputer(connection.hostname) ? 'this computer' : connection.hostname}. Allow it if the browser asks.`;
}
const problem = connection && await check(connection);
const connected = connection && !problem ? connection : undefined;
if (connected) {
	sessionStorage.setItem(STORAGE_KEY, JSON.stringify(connected));
}

create(document.body, {
	...(connected ? {
		remoteAuthority: connected.authority,
		connectionToken: connected.token,
		webSocketFactory: { create: (url: string) => createWebSocket(connected, url) },
		resourceUriProvider: (uri: IUri) => URI.from({
			scheme: connected.secure ? 'https' : 'http',
			authority: connected.authority,
			path: '/vscode-remote-resource',
			query: new URLSearchParams({ path: uri.path, ...(connected.token ? { tkn: connected.token } : undefined) }).toString()
		})
	} : undefined),
	productConfiguration: { nameShort: 'VSCodesk', nameLong: 'VSCodesk' },
	workspaceProvider: createWorkspaceProvider(connected),
	windowIndicator: connected
		? { label: `$(remote) ${isThisComputer(connected.hostname) ? 'This Computer' : connected.hostname}`, tooltip: `Connected to ${connected.authority}` }
		: { label: '$(remote) Connect to Computer', tooltip: 'Work with the files and terminals of your computer', command: 'site.connect' },
	commands: [
		{ id: 'site.connect', label: 'Connect to Computer...', menu: [Menu.CommandPalette, Menu.StatusBarWindowIndicatorMenu], handler: () => showConnectDialog(connection) },
		...(connected ? [{ id: 'site.disconnect', label: 'Disconnect from Computer', menu: [Menu.CommandPalette, Menu.StatusBarWindowIndicatorMenu], handler: disconnect }] : [])
	],
	initialColorTheme: { themeType: 'dark' }, // until the theme is loaded
	configurationDefaults: { 'workbench.startupEditor': 'none', 'workbench.colorTheme': 'Dark 2026' } // the default on the desktop, which is a light one in browsers
});

if (problem) {
	showConnectDialog(connection, problem);
}
if (!connected) { // the languages run on the computer otherwise
	getWorkbench().then(() => setTimeout(loadLanguages, 3000));
}

//#endregion
