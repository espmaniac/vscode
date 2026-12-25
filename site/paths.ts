/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { join } from 'path';

const repository = join(import.meta.dirname, '..');

/** Where the build puts what the site is made of, and the server that goes with it: beside the repository. */
export const WEB_BUILD = join(repository, '../vscode-web');
export const SERVER = join(repository, `../vscode-reh-${process.platform}-${process.arch}/bin/code-server-oss${process.platform === 'win32' ? '.cmd' : ''}`);

/** The site itself, ready to be served, and what running it leaves behind. */
export const SITE = join(repository, '.build/site');
export const DATA = join(repository, '.build/site-data');
