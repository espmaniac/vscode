/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// The workspaces that the checks open. They are written anew each time: a check that fails half way may have changed them.

import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';

export const REPOSITORY = join(import.meta.dirname, '../..');
export const ROOT = join(REPOSITORY, '.build/canvas');
export const SERVER_PORT = Number(process.env.CANVAS_PORT ?? 9888);
export const SERVER_ORIGIN = `http://127.0.0.1:${SERVER_PORT}`;

const lines = (count, name) => Array.from({ length: count }, (_, index) => `// ${name}line ${index + 1} abcdefghijklmnopqrstuvwxyz`);

const createFile = (name, count) => [`export function ${name}(name: string) {`, '\treturn `hello ${name}`;', '}', ...lines(count, `file ${name.slice(1)} `), ''].join('\n');

/** With an error in line 6, which is where checks ask for suggestions. */
const FILE_WITH_ERROR = ['const alpha = { one: 1, two: 2, three: 3 };', 'function hello(name: string) {', '\treturn `hello ${name}`;', '}', `hello('x');`, 'alpha.', ...lines(60, ''), ''].join('\n');

const files = (prefix, from, to, count) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, index) => `${prefix}${from + index}`).map(name => [`${name}.ts`, createFile(name, count)]));

const WORKSPACES = {
	small: { 'a.ts': FILE_WITH_ERROR, ...files('f', 1, 2, 200) },
	files: { 'a.ts': FILE_WITH_ERROR, 'b.md': '# Title\n\nSome text for preview.\n', ...files('f', 1, 6, 200) },
	many: files('g', 10, 39, 2400)
};

/** Writes a workspace, and returns its folder. */
export function createWorkspace(name) {
	const folder = join(ROOT, name);
	rmSync(folder, { recursive: true, force: true });
	mkdirSync(join(folder, '.vscode'), { recursive: true });
	writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify({
		'workbench.startupEditor': 'none',
		'terminal.integrated.gpuAcceleration': 'off', // the checks read the rows of terminals
		'files.autoSave': 'off',
		...(name === 'small' ? undefined : { 'chat.disableAIFeatures': true })
	}, undefined, '\t'));
	for (const [file, content] of Object.entries(WORKSPACES[name])) {
		writeFileSync(join(folder, file), content);
	}

	return folder;
}
