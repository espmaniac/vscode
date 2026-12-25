/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import * as fs from 'node:fs';
import * as path from 'node:path';
import { run } from '../esbuild-extension-common.mts';

const srcDir = path.join(import.meta.dirname, 'src');
const outDir = path.join(import.meta.dirname, 'dist', 'browser');

/** The language server, which is a bundle already. Its source map does not ship. */
async function copyServer(outDir: string): Promise<void> {
	const packageDir = path.join(import.meta.dirname, 'node_modules', 'browser-basedpyright');
	const server = await fs.promises.readFile(path.join(packageDir, 'dist', 'pyright.worker.js'), 'utf8');
	await fs.promises.mkdir(outDir, { recursive: true });
	await fs.promises.writeFile(path.join(outDir, 'pyright.worker.js'), server.replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'));
	await fs.promises.copyFile(path.join(packageDir, 'LICENSE.txt'), path.join(outDir, 'pyright.worker.LICENSE.txt'));
}

await run({
	platform: 'browser',
	entryPoints: {
		'pythonMain': path.join(srcDir, 'pythonMain.ts'),
	},
	srcDir,
	outdir: outDir,
	additionalOptions: {
		tsconfig: path.join(import.meta.dirname, 'tsconfig.browser.json'),
	},
}, process.argv, copyServer);
