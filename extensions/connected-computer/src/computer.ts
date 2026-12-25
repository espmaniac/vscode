/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { commands } from 'vscode';

/** What `connect.py` tells about the computer that it runs on. Paths are the ones of URIs. */
export interface IComputerInfo {
	readonly platform: string;
	readonly folder: string;
	readonly home: string;
	readonly shell: string;
	readonly clangd: boolean;
}

interface IComputerAddress {
	/** `http://127.0.0.1:8000` */
	readonly address: string;
	readonly key: string;
}

/** An answer of the server that it could not do what it was asked for. */
export class ComputerError extends Error {
	constructor(readonly code: string, message: string) {
		super(message);
	}
}

/** Talks to `site/connect.py`. */
export class Computer {

	/** Returns nothing if the page is not connected to one. */
	static async find(): Promise<Computer | undefined> {
		const address = await commands.executeCommand<IComputerAddress | undefined>('_site.getComputer').then(undefined, () => undefined);
		if (!address) {
			return undefined;
		}
		const info: IComputerInfo = await (await Computer.fetch(address, 'info', {})).json();
		return new Computer(address, info);
	}

	private static async fetch({ address, key }: IComputerAddress, action: string, query: Record<string, string>, method = 'GET', content?: Uint8Array<ArrayBuffer>): Promise<Response> {
		const response = await fetch(`${address}/${action}?${new URLSearchParams(query)}`, {
			method,
			headers: { Authorization: `Bearer ${key}` },
			body: content
		}).catch(() => { throw new ComputerError('Unavailable', 'The computer does not answer. Is connect.py still running there?'); });
		if (!response.ok) {
			const { code, message } = await response.json().catch(() => ({ code: 'Unavailable', message: response.statusText }));
			throw new ComputerError(code, message);
		}
		return response;
	}

	private constructor(private readonly address: IComputerAddress, readonly info: IComputerInfo) { }

	async get<T>(action: string, query: Record<string, string>): Promise<T> {
		return (await Computer.fetch(this.address, action, query)).json();
	}

	async change(action: 'create-folder' | 'delete' | 'rename', query: Record<string, string>): Promise<void> {
		await Computer.fetch(this.address, action, query, 'POST');
	}

	async read(path: string): Promise<Uint8Array> {
		return new Uint8Array(await (await Computer.fetch(this.address, 'read', { path })).arrayBuffer());
	}

	async write(path: string, content: Uint8Array, options: { readonly create: boolean; readonly overwrite: boolean }): Promise<void> {
		await Computer.fetch(this.address, 'write', { path, create: String(options.create), overwrite: String(options.overwrite) }, 'PUT', new Uint8Array(content));
	}

	open(action: string, query: Record<string, string> = {}): WebSocket {
		const url = new URL(`${this.address.address}/${action}?${new URLSearchParams({ ...query, key: this.address.key })}`);
		url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
		const socket = new WebSocket(url);
		socket.binaryType = 'arraybuffer';
		return socket;
	}
}
