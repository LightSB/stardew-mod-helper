// @vitest-environment jsdom
/** QA 严过关 · 能力不退化补强探针：过滤口径 / 搜索仅 name / 打包所见即所得无双前缀 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { FSTreeNode } from '../src/types/workspace';
import { isSystemEntry } from '../src/utils/systemEntry';
import { findDeepNodeHits, collectNodeNames } from '../src/utils/librarySearch';
import { parseModsZip, packTreeToZip } from '../src/services/zipService';
import { buildFsRoot, buildIndexRecord } from '../src/utils/unifiedTreeMigration';
import { buildTreeFromPaths } from '../src/utils/fsTree';

async function zipFile(entries: Record<string, string>): Promise<File> {
  const zip = new JSZip();
  for (const [p, t] of Object.entries(entries)) zip.file(p, t);
  return new File([await zip.generateAsync({ type: 'uint8array' }) as BlobPart], 'cap.zip', { type: 'application/zip' });
}
const blob = (s = 'x') => new Blob([s]);

describe('QA-YAN · 能力不退化', () => {
  it('过滤口径：__MACOSX/._*/.DS_Store 过滤，Thumbs.db 保留', () => {
    expect(isSystemEntry('__MACOSX/foo')).toBe(true);
    expect(isSystemEntry('Mods/._foo')).toBe(true);
    expect(isSystemEntry('Mods/.DS_Store')).toBe(true);
    expect(isSystemEntry('Mods/Thumbs.db')).toBe(false);
  });

  it('导入后 Thumbs.db 真实存在；findDeepNodeHits 仅按 name，前置不让后代误命中', async () => {
    const outcome = await parseModsZip(await zipFile({
      '前置/CheckCompatibility/manifest.json': '{"Name":"CC","UniqueID":"cc","UpdateKeys":[]}',
      '前置/CheckCompatibility/content/a.txt': 'A',
      '功能/ModB/Thumbs.db': 'T',
    }), 'folder-zip');
    expect(outcome.skipped).toEqual([]);
    const root = outcome.fsRoot!;
    const all: string[] = [];
    const walk = (t: FSTreeNode[]) => t.forEach((n) => { all.push(n.name); if (n.kind === 'dir') walk(n.children); });
    walk(root.fileTree);
    expect(all).toContain('Thumbs.db');
    expect(all).not.toContain('._CheckCompatibility');

    const mods = [root, ...(outcome.indexMods ?? [])];
    const hits = findDeepNodeHits(mods, '前置');
    expect(hits.map((h) => h.name)).toEqual(['前置']); // 只有分类自身，不含后代
    const names = collectNodeNames(root.fileTree);
    expect(names.every((n) => !n.includes('/'))).toBe(true); // 不收 path
    expect(findDeepNodeHits(mods, 'Thumbs.db').map((h) => h.name)).toEqual(['Thumbs.db']);
  });

  it('打包 wysiwyg：按 treeRootId 取子树，无 Docs/Docs/a.txt 双前缀', async () => {
    const tree = buildTreeFromPaths([
      { path: '前置/CheckCompatibility/Docs/a.txt', blob: blob('A') },
    ]);
    const root = buildFsRoot(tree, 'k');
    const mod = buildIndexRecord(
      { ...root, id: 'cc', role: 'mod', name: 'CC', sourcePath: '前置/CheckCompatibility/', fileTree: [] },
      tree, 'k',
    )!;
    const subtree = { ...mod, fileTree: [tree.find((n) => n.name === '前置')!.children[0]] };
    const zipped = await packTreeToZip([subtree], undefined, undefined, undefined, undefined, true);
    const unzipped = await JSZip.loadAsync(zipped);
    const names = Object.keys(unzipped.files).filter((n) => !unzipped.files[n].dir);
    expect(names).toEqual(['CheckCompatibility/Docs/a.txt']);
    expect(names.some((n) => n.includes('Docs/Docs'))).toBe(false);
    expect(names.some((n) => n.startsWith('前置/前置'))).toBe(false);
  });
});
