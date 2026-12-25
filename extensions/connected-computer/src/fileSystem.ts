/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable, EventEmitter, FileChangeEvent, FileChangeType, FileStat, FileSystemError, FileSystemProvider, FileType, Uri } from 'vscode';
import { Computer, ComputerError } from './computer';

export const SCHEME = 'computer';

/** The folders that are watched at most. The server looks at each of them every second. */
const MAX_WATCHED = 500;

function toFileSystemError(error: unknown, uri: Uri): unknown {
	switch (error instanceof ComputerError ? error.code : undefined) {
		case 'FileNotFound': return FileSystemError.FileNotFound(uri);
		case 'FileExists': return FileSystemError.FileExists(uri);
		case 'FileIsADirectory': return FileSystemError.FileIsADirectory(uri);
		case 'FileNotADirectory': return FileSystemError.FileNotADirectory(uri);
		case 'NoPermissions': return FileSystemError.NoPermissions(uri);
		case 'Unavailable': return FileSystemError.Unavailable((error as ComputerError).message);
		default: return error;
	}
}

const getParent = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';

export class ComputerFileSystem extends Disposable implements FileSystemProvider {

	private readonly changes = new EventEmitter<FileChangeEvent[]>();
	readonly onDidChangeFile = this.changes.event;

	/** The folders that the editor has asked for, which are the ones that it shows. */
	private readonly watched = new Set<string>();
	private watcher: WebSocket | undefined;
	private isDisposed = false;

	constructor(private readonly computer: Computer) {
		super(() => {
			this.isDisposed = true;
			this.watcher?.close();
			this.changes.dispose();
		});
		this.startWatcher();
	}

	private startWatcher(): void {
		const watcher = this.watcher = this.computer.open('watch');
		watcher.onopen = () => this.sendWatched();
		watcher.onmessage = ({ data }) => this.changes.fire((JSON.parse(data) as [FileChangeType, string][]).map(([type, path]) => ({ type, uri: Uri.from({ scheme: SCHEME, path }) })));
		watcher.onclose = () => {
			if (!this.isDisposed) {
				setTimeout(() => this.startWatcher(), 3000);
			}
		};
	}

	private watchFolder(path: string): void {
		if (!this.watched.has(path) && this.watched.size < MAX_WATCHED) {
			this.watched.add(path);
			this.sendWatched();
		}
	}

	private sendWatched(): void {
		if (this.watcher?.readyState === WebSocket.OPEN) {
			this.watcher.send(JSON.stringify([...this.watched]));
		}
	}

	watch(uri: Uri): Disposable {
		this.watchFolder(getParent(uri.path));
		return new Disposable(() => { });
	}

	private async run<T>(uri: Uri, action: () => Promise<T>): Promise<T> {
		try {
			return await action();
		} catch (error) {
			throw toFileSystemError(error, uri);
		}
	}

	stat(uri: Uri): Promise<FileStat> {
		return this.run(uri, () => this.computer.get<FileStat>('stat', { path: uri.path }));
	}

	readDirectory(uri: Uri): Promise<[string, FileType][]> {
		return this.run(uri, async () => {
			const entries = await this.computer.get<[string, FileType][]>('list', { path: uri.path });
			this.watchFolder(uri.path);
			return entries;
		});
	}

	readFile(uri: Uri): Promise<Uint8Array> {
		return this.run(uri, () => this.computer.read(uri.path));
	}

	async writeFile(uri: Uri, content: Uint8Array, options: { readonly create: boolean; readonly overwrite: boolean }): Promise<void> {
		await this.run(uri, () => this.computer.write(uri.path, content, options));
		this.changes.fire([{ type: FileChangeType.Changed, uri }]);
	}

	async createDirectory(uri: Uri): Promise<void> {
		await this.run(uri, () => this.computer.change('create-folder', { path: uri.path }));
		this.changes.fire([{ type: FileChangeType.Created, uri }]);
	}

	async delete(uri: Uri, { recursive }: { readonly recursive: boolean }): Promise<void> {
		await this.run(uri, () => this.computer.change('delete', { path: uri.path, recursive: String(recursive) }));
		this.changes.fire([{ type: FileChangeType.Deleted, uri }]);
	}

	async rename(uri: Uri, target: Uri, { overwrite }: { readonly overwrite: boolean }): Promise<void> {
		await this.run(uri, () => this.computer.change('rename', { path: uri.path, target: target.path, overwrite: String(overwrite) }));
		this.changes.fire([{ type: FileChangeType.Deleted, uri }, { type: FileChangeType.Created, uri: target }]);
	}
}
