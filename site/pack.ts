/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// node site/pack.ts: packs the server from the build of `pnpm run gulp vscode-reh-<platform>-<arch>`, for connect.sh to download

import { execFileSync } from 'child_process';
import { constants, cpSync, existsSync, mkdirSync, rmSync, statSync } from 'fs';
import { basename, join, relative } from 'path';
import { LICENSES, PACKED_SERVERS, SERVER_BUILD, TARGET } from './paths.ts';

/** What takes much space and is not needed for files, terminals, git and extensions: the chat, diagrams and signing in to Microsoft. */
const LEFT_OUT = [
	`node_modules/@microsoft/copilot-sdk-${TARGET}`,
	'extensions/copilot',
	'extensions/mermaid-markdown-features',
	'extensions/microsoft-authentication'
].map(path => join(path));

if (!existsSync(SERVER_BUILD)) {
	console.error(`Run \`pnpm run gulp vscode-reh-${TARGET}\` first.`);
	process.exit(1);
}

const staging = join(PACKED_SERVERS, TARGET);
rmSync(staging, { recursive: true, force: true });
mkdirSync(PACKED_SERVERS, { recursive: true });
cpSync(SERVER_BUILD, staging, {
	recursive: true,
	verbatimSymlinks: true,
	mode: constants.COPYFILE_FICLONE,
	filter: source => !LEFT_OUT.includes(relative(SERVER_BUILD, source))
});
for (const file of ['start.ts', 'server.ts', 'serve.ts', 'paths.ts']) {
	cpSync(join(import.meta.dirname, file), join(staging, 'site', file));
}
for (const file of LICENSES) {
	cpSync(file, join(staging, basename(file)));
}

const packed = join(PACKED_SERVERS, `${TARGET}.tar.gz`);
// Git for Windows has a tar of its own, which does not take the paths of Windows
const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/tar.exe') : 'tar';
execFileSync(tar, ['-czf', packed, '-C', staging, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } }); // no files with the attributes that macOS keeps
rmSync(staging, { recursive: true });
console.log(`${packed}, ${Math.round(statSync(packed).size / 1e6)} MB`);
