/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { VSBuffer } from '../../../base/common/buffer.js';
import { CancellationToken } from '../../../base/common/cancellation.js';
import { getErrorMessage } from '../../../base/common/errors.js';
import { joinPath } from '../../../base/common/resources.js';
import { URI } from '../../../base/common/uri.js';
import { INativeEnvironmentService } from '../../environment/common/environment.js';
import { ExtensionType } from '../../extensions/common/extensions.js';
import { IFileService } from '../../files/common/files.js';
import { ILogService } from '../../log/common/log.js';
import { IProductService } from '../../product/common/productService.js';
import { IExtensionGalleryManifestService } from '../common/extensionGalleryManifest.js';
import { IExtensionGalleryService } from '../common/extensionManagement.js';
import { areSameExtensions } from '../common/extensionManagementUtil.js';
import { INativeServerExtensionManagementService } from './extensionManagementService.js';

/**
 * Installs the extensions that the product names in `defaultExtensions` from the gallery, each one time only: the user can
 * uninstall them like any other. What fails, such as without a connection, is tried again at the next start.
 */
export class DefaultExtensionsInstaller {

	constructor(
		@INativeEnvironmentService private readonly environmentService: INativeEnvironmentService,
		@INativeServerExtensionManagementService private readonly extensionManagementService: INativeServerExtensionManagementService,
		@IExtensionGalleryService private readonly extensionGalleryService: IExtensionGalleryService,
		@IExtensionGalleryManifestService private readonly extensionGalleryManifestService: IExtensionGalleryManifestService,
		@IFileService private readonly fileService: IFileService,
		@IProductService private readonly productService: IProductService,
		@ILogService private readonly logService: ILogService,
	) { }

	async install(): Promise<void> {
		const { isBuilt, isExtensionDevelopment, disableExtensions, args } = this.environmentService;
		if (!isBuilt || isExtensionDevelopment || disableExtensions || args['enable-smoke-test-driver']) {
			return;
		}

		// The first window tells which gallery there is, see `ExtensionGalleryManifestIPCService`
		if (!await this.extensionGalleryManifestService.getExtensionGalleryManifest()) {
			return;
		}

		const statusFile = joinPath(URI.file(this.environmentService.extensionsPath), '.defaults.json');
		const done = await this.readStatus(statusFile);
		for (const id of this.productService.defaultExtensions ?? []) {
			if (done.includes(id)) {
				continue;
			}

			try {
				await this.installExtension(id);
				done.push(id);
				await this.fileService.writeFile(statusFile, VSBuffer.fromString(JSON.stringify(done)));
			} catch (error) {
				this.logService.warn(`Could not install the default extension ${id}`, getErrorMessage(error));
			}
		}
	}

	private async installExtension(id: string): Promise<void> {
		const installed = await this.extensionManagementService.getInstalled(ExtensionType.User);
		if (installed.some(({ identifier }) => areSameExtensions(identifier, { id }))) {
			return;
		}

		const targetPlatform = await this.extensionManagementService.getTargetPlatform();
		const [extension] = await this.extensionGalleryService.getExtensions([{ id }], { targetPlatform, compatible: true }, CancellationToken.None);
		if (!extension) {
			throw new Error('The gallery does not have it');
		}
		await this.extensionManagementService.installFromGallery(extension);
		this.logService.info(`Installed the default extension ${id}`);
	}

	private async readStatus(file: URI): Promise<string[]> {
		try {
			return JSON.parse((await this.fileService.readFile(file)).value.toString());
		} catch {
			return []; // the first start
		}
	}
}
