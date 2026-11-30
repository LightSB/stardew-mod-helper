/** 【v44】全量解压 / 重复报告 / 文件夹搜索共用夹具；JSZip 仅作测试 oracle。 */
import JSZip from 'jszip';
import type { ZipEntryHandle } from '../../src/services/zipBackend';
import type { LocalMod } from '../../src/types/workspace';

/** JSONC 无关的标准 manifest 夹具。 */
export function manifestJson(name: string, uniqueId: string, version = '1.0.0'): string {
  return JSON.stringify({
    Name: name,
    Author: 'V44 Tester',
    Version: version,
    Description: '',
    UniqueID: uniqueId,
    UpdateKeys: [`Nexus:${Math.abs(hashString(uniqueId)) % 90000 + 1000}`],
  });
}

function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return hash;
}

/** 由路径表生成 zip File；JSZip 仅测试期使用。 */
export async function makeZipFile(
  name: string,
  entries: Record<string, string>,
): Promise<File> {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(entries)) {
    zip.file(path, content);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

/** 构造真实模组 LocalMod 夹具（isPlainFolder 缺省 false）。 */
export function makeV44Mod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: `Mod ${id}`,
    displayName: `Mod ${id}`,
    sourcePath: 'Mods/',
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: {
      Name: `Mod ${id}`,
      Author: 'Tester',
      Version: '1.0.0',
      Description: '',
      UniqueID: `v44.${id}`,
      UpdateKeys: [],
    },
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 1024,
    rootFolder: id,
    source: 'folder-zip',
    uniqueId: `v44.${id}`,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    manifestFoundPath: 'manifest.json',
    manifestDepth: 0,
    ...overrides,
  };
}

/** 构造普通文件夹 / 散文件虚拟文件夹 LocalMod 夹具。 */
export function makePlainFolder(
  id: string,
  overrides: Partial<LocalMod> = {},
): LocalMod {
  return {
    id,
    name: 'PlainFolder',
    displayName: 'PlainFolder',
    sourcePath: 'Mods/PlainFolder/',
    author: '',
    version: '',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 512,
    rootFolder: 'PlainFolder',
    source: 'folder-zip',
    uniqueId: '',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    manifestFoundPath: '',
    manifestDepth: -1,
    isPlainFolder: true,
    ...overrides,
  };
}

/** 带真实 Blob 的伪 entry handle，用于分类器单元的惰性读取测试。 */
export interface TestZipEntry extends ZipEntryHandle {
  blob: Blob;
}

export function makeEntry(name: string, content: string, declared?: number): TestZipEntry {
  const blob = new Blob([content], { type: 'text/plain' });
  return {
    name,
    directory: false,
    uncompressedSize: declared ?? blob.size,
    raw: null,
    blob,
  };
}
