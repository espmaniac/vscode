/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken, FileSearchOptions, FileSearchProvider, FileSearchQuery, Progress, Range, TextSearchComplete, TextSearchOptions, TextSearchProvider, TextSearchQuery, TextSearchResult, Uri } from 'vscode';
import { Computer } from './computer';

/** A line with the text: path, number, text, and the start and the end of each match. */
type FoundLine = [string, number, string, [number, number][]];

export class ComputerSearch implements FileSearchProvider, TextSearchProvider {

	constructor(private readonly computer: Computer) { }

	async provideFileSearchResults({ pattern }: FileSearchQuery, { folder, includes, excludes, maxResults = 10000 }: FileSearchOptions, token: CancellationToken): Promise<Uri[]> {
		const found: Uri[] = [];
		await this.search<string[]>({ kind: 'files', folder: folder.path, pattern, includes, excludes, maxResults }, token, paths => found.push(...paths.map(path => Uri.joinPath(folder, path))));
		return found;
	}

	async provideTextSearchResults(query: TextSearchQuery, { folder, includes, excludes, maxResults }: TextSearchOptions, progress: Progress<TextSearchResult>, token: CancellationToken): Promise<TextSearchComplete> {
		let count = 0;
		await this.search<FoundLine[]>({
			kind: 'text',
			folder: folder.path,
			pattern: query.pattern,
			isRegExp: !!query.isRegExp,
			isWordMatch: !!query.isWordMatch,
			isCaseSensitive: !!query.isCaseSensitive,
			includes,
			excludes,
			maxResults
		}, token, lines => {
			count += lines.length;
			for (const [path, line, text, matches] of lines) {
				progress.report({
					uri: Uri.joinPath(folder, path),
					ranges: matches.map(([start, end]) => new Range(line, start, line, end)),
					preview: { text, matches: matches.map(([start, end]) => new Range(0, start, 0, end)) }
				});
			}
		});
		return { limitHit: count >= maxResults };
	}

	/** Results come until the server closes the socket. */
	private search<T>(query: object, token: CancellationToken, onResult: (result: T) => void): Promise<void> {
		return new Promise(resolve => {
			const socket = this.computer.open('search');
			const cancellation = token.onCancellationRequested(() => socket.close());
			socket.onopen = () => socket.send(JSON.stringify(query));
			socket.onmessage = ({ data }) => onResult(JSON.parse(data));
			socket.onclose = () => {
				cancellation.dispose();
				resolve();
			};
		});
	}
}
