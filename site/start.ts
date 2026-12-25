/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// node site/start.ts: runs the site and the server on this computer, and prints the link that connects them
// node site/start.ts https://name.github.io/editor/: runs only the server, for a site that is published there

import { existsSync } from 'fs';
import { connect } from 'net';
import { styleText } from 'util';
import { SERVER, SITE } from './paths.ts';
import { serveSite } from './serve.ts';
import { startServer } from './server.ts';

const published = process.argv[2];
const sitePort = Number(process.env.SITE_PORT ?? 8080);
const serverPort = Number(process.env.SERVER_PORT ?? 8000);

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

if (!existsSync(SERVER)) {
	fail(`Run \`pnpm run gulp vscode-reh-${process.platform}-${process.arch}\` first.`);
}
if (!published && !existsSync(SITE)) {
	fail('Run `node site/make.ts` first.');
}

const isTaken = (port: number) => new Promise<boolean>(resolve => {
	const socket = connect(port, '127.0.0.1', () => {
		socket.destroy();
		resolve(true);
	}).on('error', () => resolve(false));
});
for (const { port, variable } of [{ port: serverPort, variable: 'SERVER_PORT' }, ...(published ? [] : [{ port: sitePort, variable: 'SITE_PORT' }])]) {
	if (await isTaken(port)) {
		fail(`Port ${port} is taken. If this runs already, use the link there or stop it with Ctrl+C. ${variable} sets another port.`);
	}
}

if (!published) {
	await serveSite(sitePort);
}
const { link, address, key, stop, exited } = await startServer(published ?? `http://localhost:${sitePort}/editor/`, serverPort).catch(error => fail(error.message));
process.on('exit', stop);
process.on('SIGINT', () => process.exit());
process.on('SIGTERM', () => process.exit());

console.log(`
Open this link in the browser:

  ${styleText(['cyan', 'underline'], link)}

Or choose Connect to Computer at the bottom of the site, and enter:

  Address  ${styleText('bold', address)}
  Key      ${styleText('bold', key)}

Whoever has the key can use the files and terminals of this computer. The next start makes a new one.
Ctrl+C stops it.
`);
await exited;
process.exit(1);
