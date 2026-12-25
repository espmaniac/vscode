/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// node test/canvas/run.ts [names]: runs all checks of the canvas, or some, such as `docking icons`, against the built sources.

import { spawn } from 'child_process';
import { mkdirSync, openSync, readdirSync, rmSync } from 'fs';
import { join } from 'path';
import { REPOSITORY, ROOT, SERVER_ORIGIN, SERVER_PORT } from './fixtures.ts';

const NO_CHECKS = ['fixtures', 'harness', 'run', 'performance'];
const all = readdirSync(import.meta.dirname).filter(file => file.endsWith('.ts')).map(file => file.slice(0, -'.ts'.length));
const names = process.argv.length > 2 ? process.argv.slice(2) : all.filter(name => !NO_CHECKS.includes(name));
const unknown = names.filter(name => !all.includes(name));
if (unknown.length) {
	console.error(`No such check: ${unknown.join(', ')}. There are: ${all.filter(name => name !== 'fixtures' && name !== 'harness' && name !== 'run').join(', ')}`);
	process.exit(1);
}

const isUp = () => fetch(SERVER_ORIGIN).then(() => true, () => false);

async function startServer() {
	if (await isUp()) {
		throw new Error(`Port ${SERVER_PORT} is taken. Set CANVAS_PORT to another one.`);
	}

	const data = join(ROOT, 'server');
	rmSync(data, { recursive: true, force: true });
	mkdirSync(data, { recursive: true });
	const log = openSync(join(ROOT, 'server.log'), 'w');
	const server = spawn('bash', [join(REPOSITORY, 'scripts/code-server.sh'), '--host', '127.0.0.1', '--port', String(SERVER_PORT), '--without-connection-token', '--accept-server-license-terms', '--server-data-dir', data], {
		cwd: REPOSITORY,
		detached: true, // a process group of its own, to stop it with all that it started
		env: { ...process.env, VSCODE_SKIP_PRELAUNCH: '1' },
		stdio: ['ignore', log, log]
	});
	for (let i = 0; i < 120; i++) {
		if (await isUp()) {
			return server;
		}
		await new Promise(resolve => setTimeout(resolve, 500));
	}

	process.kill(-server.pid);
	throw new Error(`The server did not start, see ${join(ROOT, 'server.log')}`);
}

const run = name => new Promise(resolve => {
	console.log(`\n# ${name}`);
	spawn(process.execPath, [join(import.meta.dirname, `${name}.ts`)], { stdio: 'inherit' }).on('exit', code => resolve(code === 0));
});

const server = await startServer();
const stop = () => {
	try {
		process.kill(-server.pid);
	} catch { /* it is gone already */ }
};
process.on('exit', stop);
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

const failed = [];
for (const name of names) {
	if (!await run(name)) {
		failed.push(name);
	}
}
console.log(failed.length ? `\nFailed: ${failed.join(', ')}` : `\nAll ${names.length} checks passed`);
process.exit(failed.length ? 1 : 0);
