/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { EventEmitter, l10n, Pseudoterminal, TerminalDimensions, workspace } from 'vscode';
import { Computer } from './computer';
import { SCHEME } from './fileSystem';

/** A shell on the computer. */
export class ComputerTerminal implements Pseudoterminal {

	private readonly output = new EventEmitter<string>();
	readonly onDidWrite = this.output.event;

	private readonly end = new EventEmitter<number | void>();
	readonly onDidClose = this.end.event;

	private socket: WebSocket | undefined;
	private exitCode: number | undefined;

	constructor(private readonly computer: Computer) { }

	open(dimensions: TerminalDimensions | undefined): void {
		const folder = workspace.workspaceFolders?.find(({ uri }) => uri.scheme === SCHEME)?.uri.path ?? this.computer.info.folder;
		const socket = this.socket = this.computer.open('terminal', { folder, columns: String(dimensions?.columns ?? 80), rows: String(dimensions?.rows ?? 24) });
		const decoder = new TextDecoder();
		socket.onmessage = ({ data }) => {
			if (typeof data !== 'string') {
				this.output.fire(decoder.decode(data, { stream: true }));
				return;
			}
			const { exitCode, error } = JSON.parse(data) as { readonly exitCode?: number; readonly error?: string };
			this.exitCode = exitCode;
			if (error) {
				this.output.fire(`${error}\r\n`);
			}
		};
		socket.onclose = () => {
			if (this.exitCode === undefined) {
				this.output.fire(`\r\n${l10n.t("The computer closed the terminal. Is connect.py still running there?")}\r\n`);
			} else {
				this.end.fire(this.exitCode);
			}
		};
	}

	handleInput(input: string): void {
		this.send({ input });
	}

	setDimensions({ columns, rows }: TerminalDimensions): void {
		this.send({ columns, rows });
	}

	close(): void {
		this.exitCode ??= 0;
		this.socket?.close();
	}

	private send(request: object): void {
		if (this.socket?.readyState === WebSocket.OPEN) {
			this.socket.send(JSON.stringify(request));
		}
	}
}
