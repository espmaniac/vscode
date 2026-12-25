/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { execFileSync, spawn } from 'child_process';
import { randomBytes } from 'crypto';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createInterface } from 'readline';
import { DATA, SERVER } from './paths.ts';

interface IRunningServer {
	/** Opens the site connected to the server. */
	readonly link: string;
	/** What the user enters on the site otherwise. */
	readonly address: string;
	readonly key: string;
	stop(): void;
	readonly exited: Promise<void>;
}

/**
 * Starts the server of the editor on this computer, for the site at an address. Returns the link that connects the site to it,
 * with a new key each time, and a function that stops the server with all that it started.
 */
/**
 * A key that is easy to read and to enter, such as `K7QM-4T9X-2HRD-W8NB`: 80 random bits, in digits and letters that do not
 * look alike. The site takes it without the hyphens and in small letters too.
 */
function createKey(): string {
	const symbols = Array.from(randomBytes(16), byte => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[byte % 32]).join('');
	return symbols.match(/.{4}/g)!.join('-');
}

export async function startServer(site: string, port: number, data = join(DATA, 'server'), options: readonly string[] = []): Promise<IRunningServer> {
	mkdirSync(data, { recursive: true });
	const key = createKey();
	const keyFile = join(data, `key-${port}`); // not an argument, which other users of the computer could read
	writeFileSync(keyFile, key, { mode: 0o600 });
	const isWindows = process.platform === 'win32';
	const server = spawn(join(SERVER, isWindows ? 'node.exe' : 'node'), [join(SERVER, 'out/server-main.js'), '--host', '127.0.0.1', '--port', String(port), '--connect-from', site, '--connection-token-file', keyFile, '--accept-server-license-terms', '--server-data-dir', data, ...options], {
		detached: !isWindows, // a group of processes, which are stopped together
		stdio: ['ignore', 'pipe', 'inherit']
	});
	const stop = () => {
		rmSync(keyFile, { force: true });
		if (server.pid) {
			try {
				if (isWindows) {
					execFileSync('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' });
				} else {
					process.kill(-server.pid);
				}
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

	const address = new URLSearchParams(new URL(link).hash.slice(1)).get('connect')!;
	return { link, address, key, stop, exited: new Promise(resolve => server.once('exit', () => resolve())) };
}
