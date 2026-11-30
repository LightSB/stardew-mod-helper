// @vitest-environment jsdom
/**
 * v18/T2：服务层判定点统一、错误无损透传、Q4 改名容错、预读口径与失败隔离。
 * 用 vi.mock 包裹底座以计数（保留原实现），验证预读与 buildModFromLocation 都委托同一判定源。
 */
import JSZip from 'jszip';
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

import type { FlatFileItem, FSTreeNode } from '../src/types/workspace';
import { ManifestParseIssueError } from '../src/utils/manifestJsonc';
import {
  buildModFromLocation,
  extractManifest,
  findAllManifestLocations,
  parseManifestText,
  parseModsZip,
  patchManifestName,
} from '../src/services/zipService';

async function zipToFile(entries: Record<string, string>, name = 'mods.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

async function itemsFromZip(file: File): Promise<FlatFileItem[]> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const items: FlatFileItem[] = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) {
      continue;
    }
    items.push({
      path: entry.name.replace(/^\.\//, ''),
      blob: await entry.async('blob'),
    });
  }
  return items;
}

/** 截图场景 A：行注释 + 跨行块注释。 */
const COMMENT_MANIFEST = [
  '{',
  '  // SMAPI 允许行注释，原生 JSON.parse 不允许',
  '  "Name": "注释模组", /* 同一行块注释 */',
  '  /* 块注释跨三行',
  '     第二行',
  '     第三行结束 */',
  '  "Author": "注释作者",',
  '  "Version": "1.0.0",',
  '  "UpdateKeys": ["Nexus:520"],',
  '  "UniqueID": "comment.mod",',
  '  "CustomKey": "keep-me"',
  '}',
].join('\n');

/** 截图场景 B：对象与数组尾逗号。 */
const TRAILING_MANIFEST =
  '{\n  "Name": "尾逗号模组",\n  "UpdateKeys": ["Nexus:520",],\n  "UniqueID": "trailing.mod",\n}';

/** 真非法：第 4 行缺冒号。 */
const BROKEN_MANIFEST = [
  '{',
  '  "Name": "坏模组",',
  '  "Author": "A",',
  '  "Version" "1.0.0"',
  '}',
].join('\n');

beforeEach(() => {
  probe.parseCalls.length = 0;
});

describe('v18/T2 · 截图两场景真实 zip 上传成功入库（R1-a/b/c）', () => {
  it('场景 A：带行注释 / 跨行块注释的 manifest 进 mods，skipped 为空', async () => {
    const file = await zipToFile({
      'Mods/CommentedMod/manifest.json': COMMENT_MANIFEST,
      'Mods/CommentedMod/content.txt': 'ok',
    });
    const phases: string[] = [];
    const outcome = await parseModsZip(file, 'folder-zip', (progress) => {
      phases.push(progress.phase);
    });
    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods).toHaveLength(1);
    expect(outcome.mods[0].name).toBe('注释模组');
    expect(outcome.mods[0].author).toBe('注释作者');
    expect(outcome.mods[0].manifest!.UniqueID).toBe('comment.mod');
    expect(outcome.mods[0].updateKeys).toEqual(['Nexus:520']);
    expect(phases).toContain('reading');
    expect(phases).toContain('unzip');
    expect(phases).toContain('manifest');
  });

  it('场景 B：对象 / 数组尾逗号解析正确，进 mods 不进 skipped', async () => {
    const file = await zipToFile({
      'Mods/TrailingMod/manifest.json': TRAILING_MANIFEST,
      'Mods/TrailingMod/patch.json': '{}',
    });
    const outcome = await parseModsZip(file, 'single-zip');
    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods).toHaveLength(1);
    expect(outcome.mods[0].name).toBe('尾逗号模组');
    expect(outcome.mods[0].manifest!.UpdateKeys).toEqual(['Nexus:520']);
    expect(outcome.mods[0].uniqueId).toBe('trailing.mod');
  });

  it('parseManifestText 二态契约不变，且新口径能解析注释', () => {
    expect(parseManifestText('{ bad')).toEqual({ ok: false, reason: 'INVALID_JSON' });
    expect(parseManifestText('[]')).toEqual({ ok: false, reason: 'NOT_JSON_OBJECT' });
    expect(parseManifestText('null')).toEqual({ ok: false, reason: 'NOT_JSON_OBJECT' });
    expect(parseManifestText('42')).toEqual({ ok: false, reason: 'NOT_JSON_OBJECT' });
    const parsed = parseManifestText(TRAILING_MANIFEST);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.manifest.Name).toBe('尾逗号模组');
    }
  });
});

describe('v18/T2 · issueDetail 无损透传与中文 reason（R2-a/d）', () => {
  it('skipped.issueDetail 与 buildModFromLocation 抛出错误的 detail 深度相等', async () => {
    const file = await zipToFile({
      'Mods/BrokenMod/manifest.json': BROKEN_MANIFEST,
      'Mods/BrokenMod/content.txt': 'x',
    });
    const items = await itemsFromZip(file);
    const location = findAllManifestLocations(items)[0];
    expect(location).toBeDefined();

    let thrownDetail: unknown;
    try {
      await buildModFromLocation(location, items, 'folder-zip');
      throw new Error('坏 manifest 应当抛错');
    } catch (error) {
      expect(error).toBeInstanceOf(ManifestParseIssueError);
      thrownDetail = (error as ManifestParseIssueError).detail;
    }

    const outcome = await parseModsZip(file, 'folder-zip');
    expect(outcome.mods).toHaveLength(0);
    expect(outcome.skipped).toHaveLength(1);
    const skipped = outcome.skipped[0];
    expect(skipped).toMatchObject({
      name: 'BrokenMod',
      folderPath: 'Mods/BrokenMod',
      path: 'Mods/BrokenMod/manifest.json',
    });
    expect(skipped.issueDetail).toEqual(thrownDetail);
    expect(skipped.issueDetail?.line).toBe(4);
    expect(skipped.issueDetail?.column).toBeGreaterThan(1);
    expect(skipped.issueDetail?.excerpt).toContain('"Version" "1.0.0"');
    expect(skipped.issueDetail?.hint).toContain('manifest.json');
    expect(skipped.reason).toBe('manifest.json 语法错误（第 4 行第 ' + skipped.issueDetail!.column + ' 列）');
    expect(skipped.reason).not.toMatch(/Unexpected|Unrecognized|JSON Parse error|position \d+/);
  });

  it('失败隔离：1 坏 + 1 好同包，好模组入库，坏模组带 detail，进度 phases 不变', async () => {
    const file = await zipToFile({
      'Mods/GoodMod/manifest.json': JSON.stringify({ name: 'Good Mod', uniqueId: 'good.mod' }),
      'Mods/GoodMod/content.txt': 'ok',
      'Mods/BadMod/manifest.json': BROKEN_MANIFEST,
      'Mods/BadMod/content.txt': 'x',
    });
    const phases: string[] = [];
    const outcome = await parseModsZip(file, 'folder-zip', (p) => phases.push(p.phase));
    expect(outcome.mods).toHaveLength(1);
    expect(outcome.mods[0].name).toBe('Good Mod');
    expect(outcome.skipped).toHaveLength(1);
    expect(outcome.skipped[0].issueDetail).toBeDefined();
    expect(phases.filter((phase) => phase === 'manifest')).toHaveLength(3);
    // 分组逻辑不变：仅好模组被聚合，坏模组不产生 childId。
    expect(outcome.groups).toHaveLength(1);
    expect(outcome.groups[0]).toMatchObject({ parentPath: 'Mods', parentName: 'Mods' });
    expect(outcome.groups[0].childIds).toEqual([outcome.mods[0].id]);
  });

  it('已知中文常量（未找到 manifest.json）不放行原生英文；无 detail 时不写该键', async () => {
    const zip = new JSZip();
    zip.file('Mods/OnlyNote/manifest.json.bak', '{}');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const file = new File([bytes as BlobPart], 'none.zip', { type: 'application/zip' });
    const outcome = await parseModsZip(file, 'folder-zip');
    // 【v44 更新】无 manifest 不再整包失败：原样作为普通文件夹显示，不产生原生英文错误。
    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods).toHaveLength(1);
    expect(outcome.mods[0]).toMatchObject({ isPlainFolder: true, displayName: 'Mods' });
    expect(JSON.stringify(outcome.skipped)).not.toMatch(/Unexpected|Error|error/);
  });

  it('【v34/R2】manifest 每个只解析一次：预读结果被 buildModFromLocation 复用', async () => {
    const file = await zipToFile({
      'Mods/A/manifest.json': COMMENT_MANIFEST,
      'Mods/B/manifest.json': TRAILING_MANIFEST,
    });
    const outcome = await parseModsZip(file, 'folder-zip');
    expect(outcome.mods).toHaveLength(2);
    expect(outcome.skipped).toEqual([]);
    // v34 内存优化：预读解析一次写入缓存，build 阶段直接复用，不再二次 blob→text→parse。
    expect(probe.parseCalls).toHaveLength(2);
    expect(probe.parseCalls.every((text) => text.includes('"Name"'))).toBe(true);
  });
});

describe('v18/T2 · Q4 批量改名容错与 A1 extractManifest 统一', () => {
  it('带注释 manifest 改名成功，输出可被原生 JSON.parse 解析且未知键保留', () => {
    const patched = patchManifestName(COMMENT_MANIFEST, '新名称');
    expect(() => JSON.parse(patched)).not.toThrow();
    const parsed = JSON.parse(patched) as Record<string, unknown>;
    expect(parsed.Name).toBe('新名称');
    expect(parsed.CustomKey).toBe('keep-me');
    expect(patched).not.toContain('//');
    expect(patched).not.toContain('块注释');
    expect(parseManifestText(patched)).toMatchObject({ ok: true });
  });

  it('小写 name 键同样大小写不敏感改写；无 name 补 Name（旧口径不变）', () => {
    const patched = patchManifestName('{"name":"旧",/* c */"X":1}', '新');
    expect((JSON.parse(patched) as Record<string, unknown>).name).toBe('新');
    const added = patchManifestName('{"X":1}', '补名');
    expect((JSON.parse(added) as Record<string, unknown>).Name).toBe('补名');
  });

  it('改名失败抛 ManifestParseIssueError，中文 message 携带 detail', () => {
    try {
      patchManifestName(BROKEN_MANIFEST, '新名称');
      throw new Error('坏 manifest 应当抛错');
    } catch (error) {
      expect(error).toBeInstanceOf(ManifestParseIssueError);
      const typed = error as ManifestParseIssueError;
      expect(typed.detail.line).toBe(4);
      expect(typed.message).toContain('manifest.json');
      expect(typed.message).not.toMatch(/Unexpected|Unrecognized|position \d+/);
    }
  });

  it('extractManifest：严格 JSON 零变化；带注释也能解析；失败 reason 文案不变（A1）', async () => {
    const node = (text: string): FSTreeNode => {
      const blob = new Blob([text], { type: 'application/json' });
      return { nodeId: 'm', name: 'manifest.json', kind: 'file', children: [], data: blob, size: blob.size };
    };
    const strict = JSON.stringify({ name: '严格模组', uniqueId: 'strict.mod' });
    expect(await extractManifest([node(strict)])).toMatchObject({
      manifest: { Name: '严格模组', UniqueID: 'strict.mod' },
      foundPath: 'manifest.json',
      depth: 0,
    });
    expect(await extractManifest([node(TRAILING_MANIFEST)])).toMatchObject({
      manifest: { Name: '尾逗号模组' },
      foundPath: 'manifest.json',
    });
    expect(await extractManifest([node(BROKEN_MANIFEST)])).toMatchObject({
      manifest: null,
      reason: '未找到有效的 manifest.json',
      foundPath: 'manifest.json',
      depth: 0,
    });
    expect(await extractManifest([])).toMatchObject({
      manifest: null,
      reason: '未找到有效的 manifest.json',
      foundPath: '',
      depth: -1,
    });
  });
});
