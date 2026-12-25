/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// node site/make.ts: puts the static site together from the build of `pnpm run gulp vscode-web`
// SERVERS_URL=https://... node site/make.ts: the packed servers are at that address, and not beside the site

import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { stripTypeScriptTypes } from 'module';
import { basename, join } from 'path';
import { LICENSES, PACKED_SERVERS, SITE, WEB_BUILD } from './paths.ts';

if (!existsSync(WEB_BUILD)) {
	console.error('Run `pnpm run gulp vscode-web` first.');
	process.exit(1);
}

rmSync(SITE, { recursive: true, force: true });
cpSync(WEB_BUILD, SITE, { recursive: true });
for (const file of ['index.html', 'site.css', 'connect.sh']) {
	cpSync(join(import.meta.dirname, file), join(SITE, file));
}
for (const file of LICENSES) {
	cpSync(file, join(SITE, basename(file)));
}

const servers = process.env.SERVERS_URL;
if (servers) {
	if (!/^https?:\/\/[\w.:\/-]+$/.test(servers)) { // it becomes a part of the script
		console.error(`Not the address of the servers: ${servers}`);
		process.exit(1);
	}
	const file = join(SITE, 'connect.sh');
	writeFileSync(file, readFileSync(file, 'utf8').replace('servers="$site/servers"', () => `servers="${servers.replace(/\/$/, '')}"`));
} else if (existsSync(PACKED_SERVERS)) {
	cpSync(PACKED_SERVERS, join(SITE, 'servers'), { recursive: true });
}

writeFileSync(join(SITE, 'site.js'), stripTypeScriptTypes(readFileSync(join(import.meta.dirname, 'site.ts'), 'utf8')));
writeFileSync(join(SITE, '.nojekyll'), ''); // GitHub Pages leaves out what starts with an underscore otherwise

// The server takes only a page of its own version: with this file the page can tell the user
const commit = /"?commit"?:\s*"(?<commit>[0-9a-f]{40})"/.exec(readFileSync(join(SITE, 'out/vs/workbench/workbench.web.main.internal.js'), 'utf8'))?.groups?.commit;
if (!commit) {
	console.error('The build has no commit: is it one of a git repository?');
	process.exit(1);
}
writeFileSync(join(SITE, 'version.txt'), commit);
console.log(`${SITE} is the site of version ${commit}`);
