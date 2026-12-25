/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { isObject } from '../../../../base/common/types.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { IsSessionsWindowContext } from '../../../common/contextkeys.js';
import { LayoutSettings } from '../../../services/layout/browser/layoutService.js';

/** Where in the page the user opened the menu of the canvas, for what it opens to show there. */
export interface ICanvasMenuContext {
	readonly clientX: number;
	readonly clientY: number;
}

export function isCanvasMenuContext(context: unknown): context is ICanvasMenuContext {
	const candidate = context as Partial<ICanvasMenuContext> | undefined;
	return isObject(candidate) && typeof candidate.clientX === 'number' && typeof candidate.clientY === 'number';
}

export const CanvasEnabledContext = ContextKeyExpr.and(ContextKeyExpr.equals(`config.${LayoutSettings.INFINITE_CANVAS}`, true), IsSessionsWindowContext.toNegated());
