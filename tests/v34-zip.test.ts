// @vitest-environment jsdom
/**
 * v34/R2 回归：大包导入 OOM 修复。
 *  1. 源码不再自己 arrayBuffer() 整包副本，改为 native 后端 withZipReader(file, ...)；
 *  2. manifest 预读一次写缓存，build 阶段复用，不再二次 blob→text→parse；
 *  3. 进度回调完整、正常包解析结果零变化、坏 manifest 失败隔离仍成立。
 */
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => ({ parseCalls: [] as string[] }));

vi.mock('../src/utils/manifestJsonc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/manifestJsonc')>();
  return {
    ...actual,
    parseJsoncManifest: (text: string) => {
      probe.parseCalls.push(text);
      return actual.parseJsoncManifest(text);
    },
  };
});

import { parseModsZip } from '../src/services/zipService';

function manifest(name: string, uid: string, version = '1.0.0'): string {
  return JSON.stringify({
    Name: name, Author: 'Tester', Version: version, Description: '',
    UpdateKeys: ['Nexus:520'], UniqueID: uid,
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

beforeEach(() => { probe.parseCalls.length = 0; });

describe('v34/R2 · 去掉整包 arrayBuffer 副本', () => {
  it('源码直接把 File 交给 native 后端，不再持有全量 buffer', () => {
    const source = readFileSync(join(process.cwd(), 'src/services/zipService.ts'), 'utf-8');
    expect(source).not.toContain('await file.arrayBuffer()');
    expect(source).not.toContain('JSZip.loadAsync(file)');
    expect(source).toContain('withZipReader(file, async (zip) => {');
    expect(source).toContain('manifestCache.get(manifestItem.blob)');
    expect(source).toContain('items.length = 0');
  });

  it('真实 File 多模组包：manifest 各解析一次、进度完整、结果不变', async () => {
    const file = await zipToFile({
      'Mods/A/manifest.json': manifest('Alpha', 'alpha.mod'),
      'Mods/A/content.json': '{"Patches":[]}',
      'Mods/B/manifest.json': manifest('Bravo', 'bravo.mod', '2.0'),
      'Mods/B/content.json': '{"Patches":[]}',
    });
    const phases: string[] = [];
    const outcome = await parseModsZip(file, 'folder-zip', (progress) => {
      phases.push(progress.phase);
    });
    expect(outcome.mods).toHaveLength(2);
    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods.map((mod) => mod.name).sort()).toEqual(['Alpha', 'Bravo']);
    expect(outcome.mods.find((mod) => mod.uniqueId === 'bravo.mod')?.version).toBe('2.0');
    // 每个 manifest 只解析一次（v18 旧口径是每个两次）。
    expect(probe.parseCalls).toHaveLength(2);
    expect(phases).toContain('reading');
    expect(phases).toContain('unzip');
    expect(phases).toContain('manifest');
  });

  it('坏 manifest 仍进 skipped，不写缓存、失败隔离不变', async () => {
    const file = await zipToFile({
      'Mods/Broken/manifest.json': '{ "Name": "坏", "Version" "1.0" }',
      'Mods/Good/manifest.json': manifest('Good', 'good.mod'),
    });
    const outcome = await parseModsZip(file, 'folder-zip');
    expect(outcome.mods).toHaveLength(1);
    expect(outcome.mods[0].name).toBe('Good');
    expect(outcome.skipped).toHaveLength(1);
    expect(outcome.skipped[0].name).toBe('Broken');
    expect(outcome.skipped[0].reason).toContain('manifest.json');
  });
});
