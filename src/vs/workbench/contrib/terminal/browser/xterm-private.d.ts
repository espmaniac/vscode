/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IBufferCell, IEvent } from '@xterm/xterm';

export type XtermAttributes = Omit<IBufferCell, 'getWidth' | 'getChars' | 'getCode'> & {
	clone?(): XtermAttributes;
	hasExtendedAttrs?(): number;
};

export interface IXtermPointerPosition {
	readonly clientX: number;
	readonly clientY: number;
}

export interface IXtermCore {
	coreService: {
		isCursorHidden: boolean;
		onUserInput: IEvent<void>;
	};

	_bufferService: {
		buffer: {
			setWrapped(lineIndex: number, isWrapped: boolean): void;
		};
	};

	viewport?: {
		readonly scrollBarWidth: number;
		_innerRefresh(): void;
	};

	_inputHandler: {
		_curAttrData: XtermAttributes;
	};

	_writeBuffer: {
		_pendingData: number;
	};

	/** Set once the terminal is opened. */
	_mouseCoordsService?: {
		getCoords(event: IXtermPointerPosition, element: HTMLElement, colCount: number, rowCount: number, isSelection?: boolean): [number, number] | undefined;
		getMouseReportCoords(event: IXtermPointerPosition, element: HTMLElement): { col: number; row: number; x: number; y: number } | undefined;
	};

	_renderService: {
		dimensions: {
			css: {
				cell: {
					width: number;
					height: number;
				}
			}
		},
		_renderer: {
			value?: unknown;
		};
	};
}

export interface IBufferLine {
	readonly length: number;
	getCell(x: number): { getChars(): string } | undefined;
	translateToString(trimRight?: boolean): string;
}

export interface IBufferSet {
	readonly active: {
		readonly baseY: number;
		readonly cursorY: number;
		readonly cursorX: number;
		readonly length: number;
		getLine(y: number): IBufferLine | undefined;
	};
}
