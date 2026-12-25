/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// node site/make.ts: puts the static site together from the build of `pnpm run gulp vscode-web`
// To publish it, tell with SITE_URL=https://... where. With SERVERS_URL=https://... the packed servers are at that address, and not beside the site

import { execFileSync } from 'child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { stripTypeScriptTypes } from 'module';
import { basename, join } from 'path';
import { LICENSES, PACKED_SERVERS, SITE, WEB_BUILD } from './paths.ts';

function readAddress(variable: string): string | undefined {
	const address = process.env[variable]?.replace(/\/$/, '');
	if (address && !/^https?:\/\/[\w.:\/-]+$/.test(address)) { // it becomes a part of the scripts
		console.error(`${variable} is not an address: ${address}`);
		process.exit(1);
	}
	return address;
}

function replace(file: string, text: string, replacement: string): void {
	const content = readFileSync(join(SITE, file), 'utf8');
	if (!content.includes(text)) {
		throw new Error(`${file} does not have ${text}`);
	}
	writeFileSync(join(SITE, file), content.replace(text, () => replacement));
}

if (!existsSync(WEB_BUILD)) {
	console.error('Run `pnpm run gulp vscode-web` first.');
	process.exit(1);
}

rmSync(SITE, { recursive: true, force: true });
cpSync(WEB_BUILD, SITE, { recursive: true });
for (const file of ['index.html', 'site.css', 'connect.sh', 'connect.ps1', 'connect.py']) {
	cpSync(join(import.meta.dirname, file), join(SITE, file));
}
for (const file of LICENSES) {
	cpSync(file, join(SITE, basename(file)));
}

// What talks to `connect.py` is only there when the page is connected to it
const computerExtension = join(import.meta.dirname, '../extensions/connected-computer');
execFileSync(process.execPath, [join(computerExtension, 'esbuild.browser.mts')], { stdio: 'inherit' });
for (const file of ['package.json', 'package.nls.json', 'dist/browser/extension.js']) {
	cpSync(join(computerExtension, file), join(SITE, 'extensions/connected-computer', file));
}

// The scripts that connect a computer know the addresses, so that the user does not have to pass them
const site = readAddress('SITE_URL');
if (site) {
	replace('connect.sh', 'site="${1:-}"', `site="\${1:-${site}}"`);
	replace('connect.ps1', '$Site = \'\'', `$Site = '${site}'`);
	replace('connect.py', 'SITE = \'\'', `SITE = '${site}'`);
}
const servers = readAddress('SERVERS_URL');
if (servers) {
	replace('connect.sh', 'servers="$site/servers"', `servers="${servers}"`);
	replace('connect.ps1', '$servers = "$Site/servers"', `$servers = '${servers}'`);
} else if (existsSync(PACKED_SERVERS)) {
	cpSync(PACKED_SERVERS, join(SITE, 'servers'), { recursive: true });
}

for (const script of ['site', 'worker']) {
	writeFileSync(join(SITE, `${script}.js`), stripTypeScriptTypes(readFileSync(join(import.meta.dirname, `${script}.ts`), 'utf8')));
}
writeFileSync(join(SITE, '.nojekyll'), ''); // GitHub Pages leaves out what starts with an underscore otherwise

// The server takes only a page of its own version: with this file the page can tell the user
const commit = /"?commit"?:\s*"(?<commit>[0-9a-f]{40})"/.exec(readFileSync(join(SITE, 'out/vs/workbench/workbench.web.main.internal.js'), 'utf8'))?.groups?.commit;
if (!commit) {
	console.error('The build has no commit: is it one of a git repository?');
	process.exit(1);
}
writeFileSync(join(SITE, 'version.txt'), commit);
console.log(`${SITE} is the site of version ${commit}`);
