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

const { create, Emitter, Menu, URI }: IEditor = await import(new URL('./out/vs/workbench/workbench.web.main.internal.js', location.href).href);

const STORAGE_KEY = 'site.connection';

//#region Connection

const isThisComputer = (hostname: string) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

/**
 * Reads what the user enters: `127.0.0.1:8000`, `computer.example.com`, a URL, or the whole link that the server prints.
 */
function parseConnection(address: string, token?: string): IConnection | undefined {
	address = address.trim();
	const hash = address.includes('#') ? new URLSearchParams(address.slice(address.indexOf('#') + 1)) : undefined;
	if (hash?.has('connect')) {
		return parseConnection(hash.get('connect')!, hash.get('tkn') ?? token);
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
		return `No answer from ${connection.authority}. Is the server running there, was it started with --connect-from ${location.origin}, and did you allow this page to reach devices on your network?`;
	}

	const own = await getOwnVersion();
	if (own && version && own !== version) {
		return `The server is another version (${version.slice(0, 8)}) than this page (${own.slice(0, 8)}).`;
	}

	// It refuses a wrong key before it looks for the file
	const { status } = await fetch(`${getAddress(connection)}/vscode-remote-resource?${new URLSearchParams({ path: '/no-such-file', ...(connection.token ? { tkn: connection.token } : undefined) })}`).catch(() => ({ status: 0 }));
	return status === 403 ? 'The server does not take this key.' : undefined;
}

async function getOwnVersion(): Promise<string | undefined> {
	const response = await fetch('./version.txt').catch(() => undefined);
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

function showConnectDialog(connection: IConnection | undefined, error = ''): void {
	const dialog = document.createElement('dialog');
	dialog.className = 'site-connect';
	dialog.innerHTML = `
		<form method="dialog">
			<h2>Connect to Your Computer</h2>
			<p>Work with its files, terminals and extensions. Run the server there, then paste the link that it prints:</p>
			<p><code></code></p>
			<label>Link or address<input name="address" autocomplete="off" spellcheck="false" placeholder="127.0.0.1:8000" required></label>
			<label>Key<input name="token" type="password" autocomplete="off" placeholder="Part of the link"></label>
			<p class="error" role="alert"></p>
			<div class="buttons"><button type="button" class="secondary">Cancel</button><button type="submit">Connect</button></div>
		</form>`;
	dialog.querySelector('code')!.textContent = `code-server-oss --port 8000 --connect-from ${location.origin}${location.pathname}`;
	const [address, token] = dialog.querySelectorAll('input');
	const message = dialog.querySelector('.error')!;
	const submit = dialog.querySelector<HTMLButtonElement>('[type=submit]')!;
	address.value = connection?.authority ?? '';
	token.value = connection?.token ?? '';
	message.textContent = error;

	// The editor has its own idea of keys
	for (const type of ['keydown', 'keypress', 'keyup', 'paste', 'copy', 'cut']) {
		dialog.addEventListener(type, e => e.stopPropagation());
	}
	dialog.querySelector('.secondary')!.addEventListener('click', () => dialog.close());
	dialog.addEventListener('close', () => dialog.remove());
	dialog.addEventListener('submit', async e => {
		e.preventDefault();
		const entered = parseConnection(address.value, token.value);
		submit.disabled = true;
		message.textContent = '';
		const problem = entered ? await check(entered) : 'This is not an address.';
		submit.disabled = false;
		if (problem) {
			message.textContent = problem;
		} else if (entered) {
			connect(entered);
		}
	});
	document.body.append(dialog);
	dialog.showModal();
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

const connection = readConnection();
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
	workspaceProvider: createWorkspaceProvider(connected),
	windowIndicator: connected
		? { label: `$(remote) ${isThisComputer(connected.hostname) ? 'This Computer' : connected.hostname}`, tooltip: `Connected to ${connected.authority}` }
		: { label: '$(remote) Connect to Computer', tooltip: 'Work with the files and terminals of your computer', command: 'site.connect' },
	commands: [
		{ id: 'site.connect', label: 'Connect to Computer...', menu: [Menu.CommandPalette, Menu.StatusBarWindowIndicatorMenu], handler: () => showConnectDialog(connection) },
		...(connected ? [{ id: 'site.disconnect', label: 'Disconnect from Computer', menu: [Menu.CommandPalette, Menu.StatusBarWindowIndicatorMenu], handler: disconnect }] : [])
	],
	configurationDefaults: { 'workbench.startupEditor': 'none' }
});

if (problem) {
	showConnectDialog(connection, problem);
}

//#endregion
