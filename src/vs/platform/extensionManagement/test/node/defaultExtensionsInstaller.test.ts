/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { Schemas } from '../../../../base/common/network.js';
import { TargetPlatform } from '../../../extensions/common/extensions.js';
import { mock } from '../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../base/test/common/utils.js';
import { INativeEnvironmentService } from '../../../environment/common/environment.js';
import { FileService } from '../../../files/common/fileService.js';
import { InMemoryFileSystemProvider } from '../../../files/common/inMemoryFilesystemProvider.js';
import { NullLogService } from '../../../log/common/log.js';
import product from '../../../product/common/product.js';
import { IExtensionGalleryManifest, IExtensionGalleryManifestService } from '../../common/extensionGalleryManifest.js';
import { IExtensionInfo, IExtensionGalleryService, IGalleryExtension, ILocalExtension } from '../../common/extensionManagement.js';
import { DefaultExtensionsInstaller } from '../../node/defaultExtensionsInstaller.js';
import { INativeServerExtensionManagementService } from '../../node/extensionManagementService.js';

suite('DefaultExtensionsInstaller', () => {

	const disposables = ensureNoDisposablesAreLeakedInTestSuite();

	test('installs each extension one time, and tries again what failed', async () => {
		const logService = new NullLogService();
		const fileService = disposables.add(new FileService(logService));
		disposables.add(fileService.registerProvider(Schemas.file, disposables.add(new InMemoryFileSystemProvider())));
		const environmentService = new class extends mock<INativeEnvironmentService>() {
			override isBuilt = true;
			override isExtensionDevelopment = false;
			override disableExtensions = false;
			override args = { _: [] };
			override extensionsPath = '/extensions';
		};

		const inGallery = new Set(['some.one', 'some.two']);
		const galleryService = new class extends mock<IExtensionGalleryService>() {
			override async getExtensions(infos: readonly IExtensionInfo[]): Promise<IGalleryExtension[]> {
				return infos.filter(({ id }) => inGallery.has(id)).map(({ id }) => ({ identifier: { id } }) as IGalleryExtension);
			}
		};

		const galleryManifestService = new class extends mock<IExtensionGalleryManifestService>() {
			override async getExtensionGalleryManifest(): Promise<IExtensionGalleryManifest> { return { version: '', resources: [], capabilities: { extensionQuery: {} } }; }
		};

		let installed: string[] = ['some.present'];
		const log: string[] = [];
		const managementService = new class extends mock<INativeServerExtensionManagementService>() {
			override async getInstalled(): Promise<ILocalExtension[]> { return installed.map(id => ({ identifier: { id } }) as ILocalExtension); }
			override async getTargetPlatform() { return TargetPlatform.DARWIN_ARM64; }
			override async installFromGallery({ identifier }: IGalleryExtension): Promise<ILocalExtension> {
				log.push(identifier.id);
				installed.push(identifier.id);
				return { identifier } as ILocalExtension;
			}
		};
		const start = async () => {
			log.length = 0;
			await new DefaultExtensionsInstaller(environmentService, managementService, galleryService, galleryManifestService, fileService, { _serviceBrand: undefined, ...product, defaultExtensions: ['some.present', 'some.one', 'some.late', 'some.two'] }, logService).install();
			return [...log];
		};

		const first = await start();
		installed = []; // the user uninstalls them
		inGallery.add('some.late');
		assert.deepStrictEqual({ first, second: await start(), third: await start() }, { first: ['some.one', 'some.two'], second: ['some.late'], third: [] });
	});
});
