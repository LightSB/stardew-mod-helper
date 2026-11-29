// @vitest-environment jsdom
/**
 * v40 · native zip 后端回归：
 *  1. 唯一 zip.js 边界锁定 native 构建，运行时零 JSZip、零 WASM/eval；
 *  2. 真实 File 走 ZipReader/BlobReader 惰性目录 + BlobWriter 解压，进度与分组口径不变；
 *  3. writeZip 产物可被 JSZip oracle 读取，内容与路径完全对齐；
 *  4. 中央目录预算超限在解压前拦截，中文 reason 固定。
 */
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../src/config';
import { packTreeToZip, parseModsZip } from '../src/services/zipService';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf-8');

function manifest(name: string, uid: string, version = '1.0.0'): string {
  return JSON.stringify({
    Name: name,
    Author: 'Tester',
    Version: version,
    Description: '',
    UpdateKeys: ['Nexus:520'],
    UniqueID: uid,
  });
}

async function zipToFile(entries: Record<string, string>, name = 'mods.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

function makeMod(): LocalMod {
  const fileTree: FSTreeNode[] = [
    {
      nodeId: 'dir-content', name: 'content', kind: 'dir', children: [
        {
          nodeId: 'file-patch', name: 'patch.json', kind: 'file', children: [],
          data: new Blob(['{"Patches":[]}'], { type: 'application/json' }),
          size: 14, mime: 'application/json',
        },
      ],
      size: 14,
    },
    {
      nodeId: 'file-manifest', name: 'manifest.json', kind: 'file', children: [],
      data: new Blob([manifest('Alpha', 'alpha.mod')], { type: 'application/json' }),
      size: 1, mime: 'application/json',
    },
  ];
  return {
    id: 'local-1',
    name: 'Alpha',
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: ['Nexus:520'],
    nexusModIds: [520],
    fileTree,
    fileCount: 2,
    totalSize: 100,
    rootFolder: 'Alpha',
    groupPath: 'Mods',
    source: 'folder-zip',
    uniqueId: 'alpha.mod',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    note: '',
    degraded: false,
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

describe('v40 · 唯一 native 边界与打包产物口径', () => {
  it('zip.js 只在 zipBackend 引入 native 子路径，运行时零 JSZip / WASM / eval', () => {
    const pkg = JSON.parse(read('package.json')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.dependencies['@zip.js/zip.js']).toContain('2.25.1');
    expect(pkg.dependencies.jszip).toBeUndefined();
    expect(pkg.devDependencies.jszip).toContain('3.10');

    const backend = read('src/services/zipBackend.ts');
    expect(backend).toContain("from '@zip.js/zip.js/index-native.js'");
    expect(backend).toContain('configure({ maxWorkers: APP_CONFIG.zip.maxWorkers })');
    expect(backend).toContain('new BlobReader(file)');
    expect(backend).toContain('new BlobWriter()');
    expect(backend).toContain('new BlobWriter(mimeString)');
    expect(backend).toContain('{ level: 6 }');

    const allRuntimeSources = [
      read('src/services/zipService.ts'),
      read('src/services/zipBackend.ts'),
    ].join('\n');
    expect(allRuntimeSources).not.toContain("from 'jszip'");
    expect(allRuntimeSources).not.toContain('arrayBuffer()');
    expect(allRuntimeSources).not.toMatch(/await\s+blobToBytes\s*\(/);
    expect(allRuntimeSources).not.toMatch(/wasmURI|wasm-unsafe-eval|\beval\s*\(/);

    expect(APP_CONFIG.zip.maxEntries).toBe(20000);
    expect(APP_CONFIG.zip.maxTotalUncompressed).toBe(8 * 1024 * 1024 * 1024);
    expect(APP_CONFIG.zip.maxEntryUncompressed).toBe(512 * 1024 * 1024);
    expect(APP_CONFIG.zip.maxWorkers).toBe(2);

    const vite = read('vite.config.ts');
    expect(vite).toContain("globPatterns: ['assets/**/*.{js,css}'");
  });

  it('native 读取真实包：分组/失败隔离/进度文案逐字保留', async () => {
    const file = await zipToFile({
      'Pack/Alpha/manifest.json': manifest('Alpha', 'alpha.mod'),
      'Pack/Alpha/content.json': '{"Patches":[]}',
      'Pack/Beta/manifest.json': manifest('Beta', 'beta.mod', '2.0'),
      'Pack/Beta/patch.json': '{}',
      'Pack/Broken/manifest.json': '{ "Name": "坏", "Version" "1.0" }',
      '__MACOSX/._junk': 'junk',
    });
    const messages: string[] = [];
    const phases: string[] = [];
    const outcome = await parseModsZip(file, 'folder-zip', (progress) => {
      phases.push(progress.phase);
      messages.push(progress.message);
    });

    expect(outcome.mods.map((mod) => mod.name).sort()).toEqual(['Alpha', 'Beta']);
    expect(outcome.skipped).toHaveLength(1);
    expect(outcome.skipped[0].name).toBe('Broken');
    expect(outcome.skipped[0].reason).toContain('manifest.json');
    expect(outcome.recognizedFolders.sort()).toEqual(['Alpha', 'Beta', 'Broken']);
    expect(outcome.groups).toHaveLength(1);
    expect(outcome.groups[0]).toMatchObject({ parentPath: 'Pack', parentName: 'Pack' });
    expect(outcome.duplicateNames).toEqual([]);

    expect(phases).toContain('reading');
    expect(phases).toContain('manifest');
    expect(phases).toContain('unzip');
    for (const text of [
      '正在读取 zip 文件', '读取完成', '正在解析 manifest', '正在解压', '解压完成',
    ]) {
      expect(messages).toContain(text);
    }
  });

  it('导出产物由 BlobWriter 生成，JSZip oracle 读取路径与内容一致', async () => {
    const blob = await packTreeToZip([makeMod()]);
    expect(blob.type).toContain('application/zip');

    const oracle = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(Object.keys(oracle.files).sort()).toEqual([
      'Alpha/content/patch.json',
      'Alpha/manifest.json',
    ]);
    expect(await oracle.file('Alpha/manifest.json')!.async('string')).toContain('alpha.mod');
    expect(await oracle.file('Alpha/content/patch.json')!.async('string')).toBe('{"Patches":[]}');
  });
});

describe('v40 · 预算拦截', () => {
  it('条目数超限时解压前拒绝，返回固定中文 reason', async () => {
    const zip = new JSZip();
    zip.file('Mods/Alpha/manifest.json', manifest('Alpha', 'alpha.mod'));
    for (let index = 0; index < APP_CONFIG.zip.maxEntries; index += 1) {
      zip.file(`Mods/Alpha/f${index}.txt`, 'x');
    }
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const file = new File([bytes as BlobPart], 'huge-count.zip', { type: 'application/zip' });

    const outcome = await parseModsZip(file, 'folder-zip');
    expect(outcome.mods).toEqual([]);
    expect(outcome.skipped).toEqual([{
      name: 'huge-count.zip',
      reason: '压缩包超出限制：条目数或解压后总量过大',
    }]);
  });
});
