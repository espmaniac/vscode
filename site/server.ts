/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createInterface } from 'readline';
import { DATA, SERVER } from './paths.ts';

interface IRunningServer {
	readonly link: string;
	stop(): void;
	readonly exited: Promise<void>;
}

/**
 * Starts the server of the editor on this computer, for the site at an address. Returns the link that connects the site to it,
 * with a new key each time, and a function that stops the server with all that it started.
 */
export async function startServer(site: string, port: number, data = join(DATA, 'server')): Promise<IRunningServer> {
	mkdirSync(data, { recursive: true });
	const key = join(data, `key-${port}`); // not an argument, which other users of the computer could read
	writeFileSync(key, randomUUID(), { mode: 0o600 });
	const server = spawn(SERVER, ['--host', '127.0.0.1', '--port', String(port), '--connect-from', site, '--connection-token-file', key, '--accept-server-license-terms', '--server-data-dir', data], {
		detached: process.platform !== 'win32',
		shell: process.platform === 'win32',
		stdio: ['ignore', 'pipe', 'inherit']
	});
	const stop = () => {
		rmSync(key, { force: true });
		if (server.pid) {
			try {
				process.kill(process.platform === 'win32' ? server.pid : -server.pid);
			} catch { /* it is gone already */ }
		}
	};

	const link = await new Promise<string>((resolve, reject) => {
		createInterface(server.stdout).on('line', line => {
			const found = /https?:\S+#connect=\S+/.exec(line)?.[0];
			if (found) {
				resolve(found);
			}
		});
		server.once('error', reject);
		server.once('exit', code => reject(new Error(`The server stopped with code ${code}`)));
	});

	return { link, stop, exited: new Promise(resolve => server.once('exit', () => resolve())) };
}
