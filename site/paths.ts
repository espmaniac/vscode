/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { existsSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

const repository = join(import.meta.dirname, '..');
const executable = `bin/code-server-oss${process.platform === 'win32' ? '.cmd' : ''}`;

/** Whether this is a part of the server that `connect.sh` downloads, and not of the repository. */
const isPacked = existsSync(join(repository, executable));

/** The kind of computer that this is, as the build names it. */
export const TARGET = `${process.platform}-${process.arch}`;

/** Where the build puts what the site is made of, and the server that goes with it: beside the repository. */
export const WEB_BUILD = join(repository, '../vscode-web');
export const SERVER_BUILD = join(repository, `../vscode-reh-${TARGET}`);

/** What has to go with every copy of the editor. */
export const LICENSES = ['LICENSE.txt', 'ThirdPartyNotices.txt'].map(file => join(repository, file));

/** What starts the server. */
export const SERVER = join(isPacked ? repository : SERVER_BUILD, executable);

/** The site itself, ready to be served, the servers that it offers, and what running it leaves behind. */
export const SITE = join(repository, '.build/site');
export const PACKED_SERVERS = join(repository, '.build/site-servers');
export const DATA = isPacked ? join(homedir(), '.vscodesk/data') : join(repository, '.build/site-data');
