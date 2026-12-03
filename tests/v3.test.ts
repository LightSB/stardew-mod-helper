// @vitest-environment jsdom
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPath, APP_CONFIG } from '../src/config';
import {
  createWorkspaceInitialState,
  workspaceReducer,
  type WorkspaceAction,
} from '../src/hooks/workspaceReducer';
import type { AppState } from '../src/types/domain';
import type { ModFile } from '../src/types/nexus';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  buildModsZip,
  buildPackFileName,
  buildTreeFromEntries,
  extractManifest,
  parseModsZip,
  resolvePackFolderName,
  sanitizeFileName,
} from '../src/services/zipService';
import { makeFile } from './fixtures';

// ---------------------------------------------------------------- helpers
type FetchCall = { url: string; init?: RequestInit };

/** 用 fetch stub 捕获真实 nexusApi.request 生成的 URL，兼顾行为断言与错误归一化验证。 */
function stubFetch(
  handler: (url: string, init?: RequestInit) => unknown | Promise<unknown>,
) {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

function jsonResponse(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  } as Response;
}

function makeLocalMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'mod-1',
    name: 'Demo Mod',
    author: 'Tester',
    version: '1.0.0',
    description: 'demo',
    manifest: {
      Name: 'Demo Mod',
      Author: 'Tester',
      Version: '1.0.0',
      Description: 'demo',
      UpdateKeys: ['Nexus:1915'],
      UniqueID: 'demo.mod',
    },
    updateKeys: ['Nexus:1915'],
    nexusModIds: [1915],
    fileTree: [],
    fileCount: 1,
    totalSize: 0,
    rootFolder: '',
    source: 'folder-zip',
    uniqueId: 'demo.mod',
    
    
    
    
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

/** workspaceReducer 只碰工作区字段，其余字段用合法最小占位即可。 */
function makeAppState(): AppState {
  return {
    apiKey: '',
    keyStatus: 'unset',
    tier: 'standard',
    userName: null,
    keyMessage: '',
    idsInput: '',
    mods: [],
    loadingIds: [],
    loadErrors: {},
    selectedFiles: {},
    includeChinese: {},
    history: [],
    theme: 'light',
    fontMode: 'system',
    tab: 'workspace',
    ...createWorkspaceInitialState(),
  };
}

/** v4 层级树 fixture：data 一律 Blob（与生产代码同形态）。 */
function fileNode(name: string, text: string, nodeId = `node-${name}`): FSTreeNode {
  const blob = new Blob([text], { type: 'text/plain' });
  return {
    nodeId,
    name,
    kind: 'file',
    children: [],
    data: blob,
    size: blob.size,
    mime: 'text/plain',
  };
}

/** 相对路径 → Blob 映射 → 层级树，供 manifest / 打包测试复用。 */
async function treeFromFiles(files: Record<string, string>): Promise<FSTreeNode[]> {
  return buildTreeFromEntries(
    Object.entries(files).map(([path, text]) => ({
      path,
      blob: new Blob([text], { type: 'text/plain' }),
      mime: 'text/plain',
    })),
  );
}

/** 递归列举层级树中的文件路径，供建树/打包断言使用。 */
function collectPaths(tree: FSTreeNode[], prefix = ''): string[] {
  const result: string[] = [];
  for (const node of tree) {
    const path = prefix.length > 0 ? `${prefix}/${node.name}` : node.name;
    if (node.kind === 'file') {
      result.push(path);
    } else {
      result.push(...collectPaths(node.children, path));
    }
  }
  return result;
}

function makeManifestJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    Name: 'Demo Mod',
    Author: 'Tester',
    Version: '1.0.0',
    Description: 'demo description',
    UpdateKeys: ['Nexus:1915'],
    UniqueID: 'demo.mod',
    ...overrides,
  });
}

/** 【v34/R2】使用真实 File：JSZip.loadAsync(file) 直接接收 Blob，不再走 arrayBuffer 副本兜底。 */
function makeZipFile(name: string, bytes: Uint8Array): File {
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

async function zipBytes(zip: JSZip): Promise<Uint8Array> {
  return zip.generateAsync({ type: 'uint8array' });
}

async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ================================================================ D. zipService 纯函数
describe('D. zipService 纯函数', () => {
  describe('D1. sanitizeFileName', () => {
    it('去非法字符与控制符、压缩空白、去首尾空格与结尾点', () => {
      expect(sanitizeFileName('  My<Mod>:Name?/With|Star*  ', 'fallback')).toBe(
        'MyModNameWithStar',
      );
      expect(sanitizeFileName('  Mod\u0001Name.  ', 'fallback')).toBe('ModName');
      expect(sanitizeFileName('A   B', 'fallback')).toBe('A B');
    });

    it('空串 / 全非法 / 全点 → fallback', () => {
      expect(sanitizeFileName('', 'fallback')).toBe('fallback');
      expect(sanitizeFileName('   ', 'fallback')).toBe('fallback');
      expect(sanitizeFileName('<>:/\\|?*', 'fallback')).toBe('fallback');
      expect(sanitizeFileName('...', 'fallback')).toBe('fallback');
    });
  });

  describe('D2. resolvePackFolderName', () => {
    it('rootFolder 优先', () => {
      expect(
        resolvePackFolderName(
          makeLocalMod({ id: 'x', rootFolder: 'OriginFolder', manifest: null }),
        ),
      ).toBe('OriginFolder');
    });

    it('无 rootFolder → 安全化模组名；模组名也为空 → mod-{id}（Q4）', () => {
      expect(resolvePackFolderName(makeLocalMod({ id: 'x', rootFolder: '' }))).toBe('Demo Mod');
      expect(
        resolvePackFolderName(makeLocalMod({ id: 'x', rootFolder: '', name: '', manifest: null })),
      ).toBe('mod-x');
      expect(
        resolvePackFolderName(makeLocalMod({ id: 'x', rootFolder: 'Bad:Name', manifest: null })),
      ).toBe('BadName');
    });
  });

  describe('D3. extractManifest', () => {
    it('正常五字段 + UniqueID 提取', async () => {
      const result = await extractManifest([
        fileNode('manifest.json', makeManifestJson()),
        fileNode('content/a.txt', 'hello'),
      ]);
      expect(result.manifest).toEqual({
        Name: 'Demo Mod',
        Author: 'Tester',
        Version: '1.0.0',
        Description: 'demo description',
        UpdateKeys: ['Nexus:1915'],
        UniqueID: 'demo.mod',
      });
    });

    it('键名大小写不敏感', async () => {
      const result = await extractManifest([
        fileNode(
          'MANIFEST.JSON',
          JSON.stringify({
            nAmE: 'Case Mod',
            AUTHOR: 'Someone',
            version: '3.2.1',
            description: 'd',
            Updatekeys: ['Nexus:7'],
            uniqueid: 'case.mod',
          }),
        ),
      ]);
      expect(result.manifest).toEqual({
        Name: 'Case Mod',
        Author: 'Someone',
        Version: '3.2.1',
        Description: 'd',
        UpdateKeys: ['Nexus:7'],
        UniqueID: 'case.mod',
      });
    });

    it('UpdateKeys 为字符串时包成数组', async () => {
      const result = await extractManifest([
        fileNode('manifest.json', JSON.stringify({ Name: 'S', UpdateKeys: 'Nexus:99' })),
      ]);
      expect(result.manifest?.UpdateKeys).toEqual(['Nexus:99']);
    });

    it('无 manifest → manifest:null 且带 reason', async () => {
      const result = await extractManifest([fileNode('readme.txt', 'no manifest here')]);
      expect(result.manifest).toBeNull();
      expect(result.reason).toContain('manifest.json');
    });

    it('非法 JSON → null', async () => {
      const result = await extractManifest([fileNode('manifest.json', '{ not json')]);
      expect(result.manifest).toBeNull();
    });
  });

  describe('D4. buildPackFileName', () => {
    // v15/R3：唯一有意改写的旧断言——文件名固定 Mods.zip，传入日期参数被忽略。
    it('固定返回 Mods.zip（日期参数被忽略）', () => {
      expect(buildPackFileName(new Date('2026-06-01T12:34:56Z'))).toBe('Mods.zip');
    });
  });
});

// ================================================================ E. zip 解析与打包
describe('E. zip 解析与打包（真实 JSZip，全程无网络）', () => {
  let networkSpy: ReturnType<typeof vi.fn>;

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  beforeEach(() => {
    const { fn } = stubFetch(() => {
      throw new Error('zipService 不应发起网络请求');
    });
    networkSpy = fn;
  });

  it('folder-zip：两个顶层文件夹拆出 2 个模组，系统项被过滤', async () => {
    const zip = new JSZip();
    zip.file(
      'Alpha/manifest.json',
      makeManifestJson({ Name: 'Alpha', Version: '1.0.0', UpdateKeys: ['Nexus:1915'], UniqueID: 'alpha' }),
    );
    zip.file('Alpha/content/a.txt', 'hello A');
    zip.file(
      'Beta/manifest.json',
      makeManifestJson({
        Name: 'Beta',
        Version: '2.0.0',
        UpdateKeys: ['Nexus:2400@X', 'Nexus:2400', 'GitHub:xxx'],
        UniqueID: 'beta',
      }),
    );
    zip.file('Beta/content/b.txt', 'hello B');
    zip.file('__MACOSX/._Alpha', 'junk');
    zip.file('.DS_Store', 'junk');

    const outcome = await parseModsZip(makeZipFile('mods.zip', await zipBytes(zip)), 'folder-zip');
    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods).toHaveLength(2);

    const alpha = outcome.mods.find((mod) => mod.name === 'Alpha');
    const beta = outcome.mods.find((mod) => mod.name === 'Beta');
    expect(alpha).toMatchObject({
      version: '1.0.0',
      source: 'folder-zip',
      rootFolder: 'Alpha',
      fileCount: 2,
      nexusModIds: [1915],
    });
    expect(beta).toMatchObject({
      version: '2.0.0',
      rootFolder: 'Beta',
      nexusModIds: [2400],
    });
    expect(
      outcome.mods.some((mod) =>
        collectPaths(mod.fileTree).some(
          (path) => path.includes('__MACOSX') || path.includes('.DS_Store'),
        ),
      ),
    ).toBe(false);
    expect(collectPaths(beta?.fileTree ?? []).includes('Beta/content/b.txt')).toBe(true);
    expect(networkSpy).toHaveBeenCalledTimes(0);
  });

  it('single-zip：同名外层目录被剥离成一个模组', async () => {
    const zip = new JSZip();
    zip.file('ContentPatcher/manifest.json', makeManifestJson({ Name: 'Content Patcher', UniqueID: 'cp' }));
    zip.file('ContentPatcher/patch.json', '{}');
    zip.file('__MACOSX/._cp', 'junk');

    const outcome = await parseModsZip(
      makeZipFile('ContentPatcher.zip', await zipBytes(zip)),
      'single-zip',
    );
    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods).toHaveLength(1);
    expect(outcome.mods[0].name).toBe('Content Patcher');
    expect(outcome.mods[0].rootFolder).toBe('ContentPatcher');
    expect(outcome.mods[0].source).toBe('single-zip');
    expect(collectPaths(outcome.mods[0].fileTree)).toEqual(
      expect.arrayContaining(['ContentPatcher/manifest.json', 'ContentPatcher/patch.json']),
    );
    expect(networkSpy).toHaveBeenCalledTimes(0);
  });

  it('损坏 buffer → skipped 有错误项，不抛异常，其他包照常处理', async () => {
    const broken = await parseModsZip(
      makeZipFile('broken.zip', new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05])),
      'folder-zip',
    );
    expect(broken.mods).toEqual([]);
    expect(broken.skipped).toHaveLength(1);
    expect(broken.skipped[0].name).toBe('broken.zip');
    expect(broken.skipped[0].reason).toContain('无法解压');

    const healthyZip = new JSZip();
    healthyZip.file('Healthy/manifest.json', makeManifestJson({ Name: 'Healthy' }));
    const healthy = await parseModsZip(
      makeZipFile('healthy.zip', await zipBytes(healthyZip)),
      'folder-zip',
    );
    expect(healthy.skipped).toEqual([]);
    expect(healthy.mods).toHaveLength(1);
    expect(networkSpy).toHaveBeenCalledTimes(0);
  });

  it('buildModsZip：顶层文件夹名/层级/内容保持，同名加 -2 不覆盖', async () => {
    const firstMod = makeLocalMod({
      id: 'first',
      name: 'Same',
      rootFolder: 'SameName',
      fileTree: await treeFromFiles({
        'manifest.json': makeManifestJson({ Name: 'Same' }),
        'sub/deep.txt': 'deep content',
      }),
      fileCount: 2,
    });
    const secondMod = makeLocalMod({
      id: 'second',
      name: 'Same',
      rootFolder: 'SameName',
      fileTree: await treeFromFiles({
        'manifest.json': makeManifestJson({ Name: 'Same', Version: '2.0.0' }),
      }),
      fileCount: 1,
    });

    const progress = vi.fn();
    const blob = await buildModsZip([firstMod, secondMod], progress);
    const result = await JSZip.loadAsync(await blobToBytes(blob));
    const fileNames = Object.keys(result.files).filter((name) => !result.files[name].dir);

    expect(fileNames).toEqual(
      expect.arrayContaining([
        'SameName/manifest.json',
        'SameName/sub/deep.txt',
        'SameName-2/manifest.json',
      ]),
    );
    expect(await result.file('SameName/sub/deep.txt')?.async('string')).toBe('deep content');
    expect(JSON.parse(await result.file('SameName-2/manifest.json')!.async('string'))).toMatchObject(
      { Version: '2.0.0' },
    );
    expect(progress).toHaveBeenCalled();
    expect(networkSpy).toHaveBeenCalledTimes(0);
  });
});

// ================================================================ F. workspaceReducer
describe('F. workspaceReducer', () => {
  it('TOGGLE_PACK_SELECT 仅 fileCount>0 生效，再次切换可取消', () => {
    let state = workspaceReducer(makeAppState(), {
      type: 'ADD_LOCAL_MODS',
      mods: [
        makeLocalMod({ id: 'empty', fileCount: 0 }),
        makeLocalMod({ id: 'full', fileCount: 3 }),
      ],
    });
    const unchanged = workspaceReducer(state, { type: 'TOGGLE_PACK_SELECT', id: 'empty' });
    expect(unchanged).toBe(state);

    state = workspaceReducer(state, { type: 'TOGGLE_PACK_SELECT', id: 'full' });
    expect(state.selectedPackIds).toEqual(['full']);
    state = workspaceReducer(state, { type: 'TOGGLE_PACK_SELECT', id: 'full' });
    expect(state.selectedPackIds).toEqual([]);
  });
  it('HYDRATE_LIBRARY 一次性恢复库与勾选并解除门控', () => {
    const state = workspaceReducer(makeAppState(), {
      type: 'HYDRATE_LIBRARY',
      mods: [makeLocalMod({ id: 'restored' })],
      meta: { selectedPackIds: ['restored'] },
    });
    expect(state.localMods.map((mod) => mod.id)).toEqual(['restored']);
    expect(state.selectedPackIds).toEqual(['restored']);
    expect(state.libraryHydrated).toBe(true);
  });

  it('REPLACE_LOCAL_MOD 只替换目标模组，ADD_SELECTED 合并不重复', () => {
    let state = workspaceReducer(makeAppState(), {
      type: 'ADD_LOCAL_MODS',
      mods: [makeLocalMod({ id: 'a' }), makeLocalMod({ id: 'b' })],
    });
    state = workspaceReducer(state, {
      type: 'REPLACE_LOCAL_MOD',
      mod: makeLocalMod({ id: 'a', name: 'Renamed' }),
    });
    expect(state.localMods.map((mod) => mod.name)).toEqual(['Renamed', 'Demo Mod']);

    state = workspaceReducer(state, { type: 'ADD_SELECTED', ids: ['a', 'b', 'a'] });
    expect(state.selectedPackIds).toEqual(['a', 'b']);
  });
});

// ================================================================ G. config 路径
describe('G. config 路径', () => {
  it('apiPath.modPage(1915) 为模组主页且不带 file_id', () => {
    expect(apiPath.modPage(1915)).toBe('https://www.nexusmods.com/stardewvalley/mods/1915');
  });
});

// ================================================================ H. 关键安全回归
