// @vitest-environment jsdom
/**
 * v6 测试（QA / 严过关）—— 纯函数 + 静态契约断言
 * 覆盖：A 精确前置 / B manifest 全局定位纯函数 / C 两态纯函数判定 /
 *       D 术语校正纯函数 / F GitHub 预置 / G 全局安全静态回归。
 * 真实结构集成（parseModsZip 真实 JSZip、detectModUpdate/translateText mock fetch、
 * 组件渲染）见 tests/v6-integration.test.ts。
 * 仅新增测试，不改任何业务源码。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiPath, APP_CONFIG } from '../src/config';
import { PREREQUISITE_DB } from '../src/data/prerequisites';
import { SDV_GLOSSARY } from '../src/data/sdvGlossary';
import {
  applySdvGlossary,
  protectSdvTerms,
  translationErrorMessage,
} from '../src/services/translationService';
import {
  decideUpdateStatus,
  UPDATE_MESSAGES,
} from '../src/services/updateService';
import { findAllManifestLocations, splitTreeByManifests } from '../src/services/zipService';
import { TranslationError, type PrecisePrerequisite } from '../src/types/domain';
import type { FlatFileItem, UpdateInfo } from '../src/types/workspace';
import { extractPrecisePrerequisites } from '../src/utils/precisePrerequisites';

const ROOT = process.cwd();
function readSrc(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf-8');
}
function collectSrcText(dir: string): string {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(collectSrcText(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(readFileSync(full, 'utf-8'));
    }
  }
  return out.join('\n');
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ 公共夹具 */
function flatItem(path: string, text = '{}'): FlatFileItem {
  return { path, blob: new Blob([text], { type: 'text/plain' }), mime: 'text/plain' };
}
function pathsOf(items: FlatFileItem[]): string[] {
  return items.map((item) => item.path);
}
function makeUpdateInfo(overrides: Partial<UpdateInfo> = {}): UpdateInfo {
  return { modId: 1915, version: '1.0.0', uploadedAt: '2024-01-01T00:00:00Z', fileId: 1, ...overrides };
}
const LOCAL = { version: '1.0.0', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z' };

/* ============================================================ A. 精确前置（R66 / R65） */
describe('A. precisePrerequisites —— 精确前置（Requirements BBCode 严格命中）', () => {
  it('A-1 Requirements 内 [url=...mods/5098] → 前置含 5098、名称取知识库全称、url 为 N 网主页', () => {
    const desc = [
      '[h2]Requirements[/h2]',
      '[list]',
      '[*][url=https://www.nexusmods.com/stardewvalley/mods/5098]GMCM[/url]',
      '[/list]',
      '[h2]Notes[/h2]',
      'Just a note, not a prerequisite.',
    ].join('\n');

    const result = extractPrecisePrerequisites(desc, PREREQUISITE_DB);
    const gmcm = result.find((item) => item.modId === 5098);
    expect(gmcm, '应解析出 modId 5098').toBeDefined();
    expect(gmcm).toMatchObject({
      modId: 5098,
      name: 'Generic Mod Config Menu', // 知识库按 modId 命中取 name，而非别名 GMCM
      url: apiPath.modPage(5098),
      source: 'requirement-id',
    });
    expect(gmcm?.url).toBe('https://www.nexusmods.com/stardewvalley/mods/5098');
    // Notes 段落不混入前置
    expect(result.some((item) => item.name.includes('note'))).toBe(false);
  });

  it('A-2 知识库 name/aliases 严格命中（"Content Patcher"/"CP"）且 modId 非空 → 入列', () => {
    const byName = extractPrecisePrerequisites(
      '[h2]Requirements[/h2]\nRequires Content Patcher.',
      PREREQUISITE_DB,
    );
    expect(byName.find((item) => item.modId === 1915)).toMatchObject({
      modId: 1915,
      name: 'Content Patcher',
      source: 'knowledge',
    });

    // ASCII 短别名 "CP" 词边界命中
    const byAlias = extractPrecisePrerequisites(
      '[h2]Requirements[/h2]\nRequires CP.',
      PREREQUISITE_DB,
    );
    expect(byAlias.find((item) => item.modId === 1915)?.name).toBe('Content Patcher');
  });

  it('A-3 ASCII 短别名 "cp" 不误命中 "cpplates"（词边界）', () => {
    const result = extractPrecisePrerequisites(
      '[h2]Requirements[/h2]\nRequires cpplates to work.',
      PREREQUISITE_DB,
    );
    expect(result.some((item) => item.modId === 1915)).toBe(false);
    expect(result).toEqual([]);
  });

  it('A-4 SMAPI 不无条件注入：描述无 SMAPI → 不含 2400；明确提到 SMAPI 或含 ID 2400 → 含', () => {
    const noSmapi = extractPrecisePrerequisites(
      '[h2]Requirements[/h2]\nRequires Content Patcher.',
      PREREQUISITE_DB,
    );
    expect(noSmapi.some((item) => item.modId === 2400)).toBe(false);

    const byName = extractPrecisePrerequisites(
      '[h2]Requirements[/h2]\nRequires SMAPI 4.x.',
      PREREQUISITE_DB,
    );
    expect(byName.find((item) => item.modId === 2400)?.name).toBe('SMAPI');

    const byId = extractPrecisePrerequisites(
      '[h2]Requirements[/h2]\n[url=https://www.nexusmods.com/stardewvalley/mods/2400]SMAPI[/url]',
      PREREQUISITE_DB,
    );
    expect(byId.some((item) => item.modId === 2400)).toBe(true);
  });

  it('A-5 modId:null 名称型条目（Custom Music）不入列', () => {
    const result = extractPrecisePrerequisites(
      '[h2]Requirements[/h2]\nRequires Custom Music.',
      PREREQUISITE_DB,
    );
    expect(result).toEqual([]);
    expect(PREREQUISITE_DB.some((k) => k.name === 'Custom Music' && k.modId === null)).toBe(true);
  });

  it('A-6 Requirements 段落外的纯文本说明不当前置', () => {
    const result = extractPrecisePrerequisites(
      'This mod needs Content Patcher and SMAPI to work properly.',
      PREREQUISITE_DB,
    );
    expect(result).toEqual([]);
  });

  it('A-7 按 modId 去重保序；无前置 → []', () => {
    const desc = [
      '[h2]Requirements[/h2]',
      '[*][url=https://www.nexusmods.com/stardewvalley/mods/5098]GMCM[/url]',
      '[*]Content Patcher',
      '[*][url=https://www.nexusmods.com/stardewvalley/mods/5098]GMCM again[/url]',
    ].join('\n');
    const result = extractPrecisePrerequisites(desc, PREREQUISITE_DB);
    expect(result.map((item) => item.modId)).toEqual([5098, 1915]);
    expect(extractPrecisePrerequisites('', PREREQUISITE_DB)).toEqual([]);
  });

  it('A-8 纯函数零副作用：不改入参 db、不发 fetch、返回值结构满足 PrecisePrerequisite 契约', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const dbSnapshot = JSON.stringify(PREREQUISITE_DB);
    const result: PrecisePrerequisite[] = extractPrecisePrerequisites(
      '[h2]Requirements[/h2]\n[url=https://www.nexusmods.com/stardewvalley/mods/1915]CP[/url]',
      PREREQUISITE_DB,
    );
    expect(JSON.stringify(PREREQUISITE_DB)).toBe(dbSnapshot);
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const item of result) {
      expect(typeof item.modId).toBe('number');
      expect(typeof item.name).toBe('string');
      expect(item.url).toBe(apiPath.modPage(item.modId));
      expect(['knowledge', 'requirement-id']).toContain(item.source);
    }
  });
});

/* ============================================================ B. manifest 全局定位（R70，纯函数） */
describe('B. findAllManifestLocations / splitTreeByManifests —— 全局 manifest 定位与父子归属', () => {
  it('B-1 全局找到所有 manifest（含大小写 MANIFEST.JSON），跳过系统项；路径字段正确', () => {
    const items: FlatFileItem[] = [
      flatItem('manifest.json'),
      flatItem('Pack/AT/MANIFEST.JSON'),
      flatItem('Pack/CP/manifest.json'),
      flatItem('Pack/FTM/sub/manifest.json'),
      flatItem('__MACOSX/._junk'),
      flatItem('.DS_Store'),
      flatItem('Pack/._manifest.json'),
      flatItem('Pack/notes.txt'),
    ];
    const locs = findAllManifestLocations(items);
    // 按 folderPath 深度升序 + 字典序：根 → Pack/AT → Pack/CP → Pack/FTM/sub
    expect(locs.map((loc) => loc.folderPath)).toEqual(['', 'Pack/AT', 'Pack/CP', 'Pack/FTM/sub']);
    expect(locs.find((loc) => loc.folderPath === 'Pack/FTM/sub')).toMatchObject({
      manifestPath: 'Pack/FTM/sub/manifest.json',
      rootFolder: 'sub',
      groupPath: 'Pack/FTM/sub',
    });
    expect(locs.find((loc) => loc.folderPath === '')?.rootFolder).toBe('');
    // 系统项与目录内 ._manifest.json 均不入列
    expect(locs.some((loc) => loc.manifestPath.includes('__MACOSX') || loc.manifestPath.includes('._'))).toBe(false);
  });

  it('B-2 父子都有 manifest 时子模组优先：父 fileTree 剔除子整棵子树，父散文件归父，各自切片完整', () => {
    const items: FlatFileItem[] = [
      flatItem('Parent/manifest.json'),
      flatItem('Parent/loose.txt'),
      flatItem('Parent/Child/manifest.json'),
      flatItem('Parent/Child/child.txt'),
      flatItem('Parent/Child/deep/deep.txt'),
    ];
    const locs = findAllManifestLocations(items);
    expect(locs.map((loc) => loc.folderPath)).toEqual(['Parent', 'Parent/Child']);

    const slices = splitTreeByManifests(items, locs);
    expect(slices).toHaveLength(2);
    const parentSlice = slices.find((s) => s.location.folderPath === 'Parent');
    const childSlice = slices.find((s) => s.location.folderPath === 'Parent/Child');
    expect(parentSlice).toBeDefined();
    expect(childSlice).toBeDefined();

    // 【v62根治/T03】父/子切片都保留 zip 完整相对路径（不再 strip），父子归属仍严格互斥。
    expect(pathsOf(parentSlice!.items).sort()).toEqual(['Parent/loose.txt', 'Parent/manifest.json']);
    // 子：整棵子树（含深层）完整，且不含父散文件
    expect(pathsOf(childSlice!.items).sort()).toEqual([
      'Parent/Child/child.txt',
      'Parent/Child/deep/deep.txt',
      'Parent/Child/manifest.json',
    ]);
    expect(pathsOf(childSlice!.items).some((p) => p === 'Parent/loose.txt')).toBe(false);
  });

  it('B-3 无 manifest → 空定位；splitTreeByManifests 对空 locations 返回空', () => {
    const items = [flatItem('Pack/readme.txt'), flatItem('Pack/a.png')];
    expect(findAllManifestLocations(items)).toEqual([]);
    expect(splitTreeByManifests(items, [])).toEqual([]);
  });
});

/* ============================================================ C. 两态判定（R69，纯函数） */
describe('C. decideUpdateStatus —— 两态判定（只有 latest / outdated）', () => {
  it('C-1 本地版本 < 线上 → outdated + updateInfo；取最大版本', () => {
    const result = decideUpdateStatus(LOCAL, [
      makeUpdateInfo({ version: '1.0.5' }),
      makeUpdateInfo({ version: '1.2.0', fileId: 9 }),
    ]);
    expect(result.status).toBe('outdated');
    expect(result.updateInfo?.version).toBe('1.2.0');
    expect(result.checkError).toBe('');
    expect(result.note).toBe('');
    expect(result.degraded).toBe(false);
  });

  it('C-2 版本相等 / 本地更高 → latest + note:空，无「本地较新」噪声，绝无第三态', () => {
    const equal = decideUpdateStatus(LOCAL, [makeUpdateInfo({ version: '1.0.0' })]);
    expect(equal.status).toBe('latest');
    expect(equal.note).toBe('');
    expect(equal.checkError).toBe('');

    const higher = decideUpdateStatus({ ...LOCAL, version: '2.0.0' }, [makeUpdateInfo({ version: '1.0.0' })]);
    expect(higher.status).toBe('latest');
    expect(higher.note).toBe('');
    expect(JSON.stringify(higher)).not.toMatch(/较新|unknown|无法检测/);
  });

  it('C-3 latest 为空 / 全失败 → latest + degraded:true + 温和 note，checkError 与 note 同步', () => {
    for (const latest of [[], undefined]) {
      const result = decideUpdateStatus(LOCAL, latest as never, [1915]);
      expect(result.status).toBe('latest');
      expect(result.updateInfo).toBeNull();
      expect(result.degraded).toBe(true);
      // 【v37/A4】带 failedIds 的全失败用「部分检测未完成」，checkError 与 note 同步。
      expect(result.note).toBe(UPDATE_MESSAGES.partial);
      expect(result.checkError).toBe(result.note);
    }
  });

  it('C-4 UPDATE_MESSAGES 为温和版，禁用词零残留', () => {
    const text = Object.values(UPDATE_MESSAGES).join('|');
    expect(text).toContain('暂未获取到线上版本');
    for (const banned of ['无法检测', '暂无可下载文件', '未找到可用文件', '缺少 manifest', '检测失败', '本地版本较新']) {
      expect(text).not.toContain(banned);
    }
  });
});

/* ============================================================ D. 术语校正（R71，纯函数） */
describe('D. protectSdvTerms / applySdvGlossary —— Wiki 术语校正纯函数', () => {
  it('D-1 命中英文专名 → 占位符 + tokens（Junimo / Sprinkler / Fish Pond）', () => {
    const { protected: protectedText, tokens } = protectSdvTerms(
      'A Junimo near the Sprinkler and Fish Pond.',
    );
    expect(tokens.length).toBe(3);
    expect(tokens.map((t) => t.zh).sort()).toEqual(['洒水器', '祝尼魔', '鱼塘'].sort());
    expect(protectedText).not.toMatch(/Junimo|Sprinkler|Fish Pond/);
    for (const token of tokens) {
      expect(protectedText).toContain(token.token);
      expect(token.token).toContain('GLOSS');
    }
  });

  it('D-2 长词优先 + 词边界：多词条目整体保护；Farm 不误命中 Farmer；大小写不敏感', () => {
    const multi = protectSdvTerms('Community Center and Greenhouse');
    expect(multi.tokens.map((t) => t.zh).sort()).toEqual(['温室', '社区中心'].sort());
    expect(multi.protected).not.toContain('Community');

    // \bFarm\b 不应命中 Farmer
    expect(protectSdvTerms('Farmer').tokens).toEqual([]);
    expect(protectSdvTerms('a farm').tokens.map((t) => t.zh)).toEqual(['农场']);
    // 大小写不敏感
    expect(protectSdvTerms('jUNIMO').tokens.map((t) => t.zh)).toEqual(['祝尼魔']);
  });

  it('D-3 applySdvGlossary：tokens 还原为 Wiki 译名（模拟译文保留占位符）', () => {
    const { protected: protectedText, tokens } = protectSdvTerms('Junimo and Sprinkler');
    const fakeTranslated = `机翻：${protectedText}`; // MyMemory 通常原样回传占位符
    const result = applySdvGlossary(fakeTranslated, tokens);
    expect(result).toContain('祝尼魔');
    expect(result).toContain('洒水器');
    expect(result).not.toContain('GLOSS');
  });

  it('D-4 误译后处理：朱尼摩 / 朱尼莫 → 祝尼魔；无 token 时纯误译替换', () => {
    expect(applySdvGlossary('朱尼摩和朱尼莫都来了')).toBe('祝尼魔和祝尼魔都来了');
    // 无 token 入参时同样生效
    expect(applySdvGlossary('看到朱尼摩')).toBe('看到祝尼魔');
  });

  it('D-5 模组名不被硬译：Content Patcher / SMAPI 保持英文', () => {
    expect(applySdvGlossary('Content Patcher needs SMAPI.')).toBe('Content Patcher needs SMAPI.');
    expect(protectSdvTerms('Content Patcher').tokens).toEqual([]);
  });

  it('D-6 translationErrorMessage 五类文案不含 iOS 翻译引导，且不含原文片段/凭证字样', () => {
    const codes = ['too-long', 'quota', 'network', 'rate-limited', 'parse'] as const;
    for (const code of codes) {
      const msg = translationErrorMessage(new TranslationError(code, 'SECRET_APIKEY_原文片段'));
      expect(msg).not.toMatch(/iOS|ios|系统翻译|App Store|APPLE/i);
      expect(msg).not.toContain('SECRET');
      expect(msg).not.toContain('原文片段');
      expect(msg.toLowerCase()).not.toMatch(/apikey|token|authorization/);
    }
  });

  it('D-7 术语表数据完整性：仅 14 条、只含游戏通名、模组名未录入、字段合法', () => {
    expect(SDV_GLOSSARY).toHaveLength(14);
    for (const entry of SDV_GLOSSARY) {
      expect(entry.en.length).toBeGreaterThan(0);
      expect(entry.zh.length).toBeGreaterThan(0);
    }
    const ens = SDV_GLOSSARY.map((e) => e.en);
    for (const modName of ['Content Patcher', 'SMAPI', 'Stardew Valley Expanded', 'GMCM']) {
      expect(ens).not.toContain(modName);
    }
    // 确认关键通名在表内
    expect(ens).toEqual(expect.arrayContaining(['Junimo', 'Sprinkler', 'Fish Pond', 'Greenhouse']));
  });
});

/* ============================================================ G. 全局安全静态回归 */
describe('G. 全局安全与禁用词静态回归', () => {
  const allSrc = collectSrcText(join(ROOT, 'src'));

  it('G-1 updateService 零 download_link.json / getDownloadLink 调用（非 Premium 铁律）', () => {
    const update = readSrc('src/services/updateService.ts');
    expect(update).not.toMatch(/download_link|getDownloadLink|downloadLink/i);
  });

  it('G-2 src 全局禁用词零残留（FileList 下载页空态文案除外，不算检测禁用词）', () => {
    for (const banned of [
      '无法检测',
      'N 网该模组暂无可下载文件',
      '缺少 manifest 或更新键',
      '未找到可用文件',
      '本地版本较新',
      '检测失败',
    ]) {
      expect(allSrc, `src 不应出现禁用词「${banned}」`).not.toContain(banned);
    }
    // FileList.tsx 的「该模组暂无可下载文件」为下载页文件列表空态，合理保留
    expect(readSrc('src/components/FileList.tsx')).toContain('该模组暂无可下载文件');
  });

  it('G-3 UpdateStatus 收敛两态、TranslationMode 无 ios、第三态文案零残留（静态）', () => {
    expect(readSrc('src/types/workspace.ts')).toMatch(/export type UpdateStatus = 'latest' \| 'outdated';/);
    expect(readSrc('src/types/workspace.ts')).not.toMatch(/'unknown'/);
    expect(readSrc('src/types/domain.ts')).toMatch(/export type TranslationMode = 'online' \| 'original';/);
    const card = readSrc('src/components/workspace/LocalModCard.tsx');
    // 只断言实际的 iOS 引导标识不存在（注释中的「不提供系统翻译引导」为正向说明，不算引导）
    expect(card).not.toMatch(/handleIosTranslate|iosHint|TranslationMode\s*=\s*'ios'|mode\s*===\s*'ios'/i);
    // 只检查没有 status 字面量 'unknown'（类型注解 err: unknown 是合法 TS，不算第三态）
    expect(card).not.toMatch(/['"]unknown['"]/);
    expect(card).toContain("label: '已是最新版'");
    expect(card).toContain("label: '有新版本'");
  });

  it('G-4 启动校验静态契约：一次性空依赖 effect + autoValidatedOnceRef + validatedKeyRef 去重/清空', () => {
    const src = readSrc('src/hooks/useAppState.tsx');
    expect(src).toContain('const autoValidatedOnceRef = useRef(false)');
    expect(src).toContain('const validatedKeyRef = useRef(\'\')');
    expect(src).toContain('const validateSilent = useCallback');
    // validateSilent 全程零 pushToast（在 validateSilent 函数体内断言）
    const start = src.indexOf('const validateSilent = useCallback');
    const end = src.indexOf('const setIdsInput = useCallback', start);
    const body = src.slice(start, end);
    expect(body).not.toMatch(/pushToast/);
    expect(body).toContain('validateKey(key)');
    // 一次性 effect：引用 autoValidatedOnceRef 且空依赖
    expect(src).toContain('if (autoValidatedOnceRef.current)');
    // 注释在 `}, []);` 之前（eslint-disable-next-line 必须紧邻依赖数组）
    expect(src).toMatch(/\/\/ eslint-disable-next-line react-hooks\/exhaustive-deps[^\n]*\n\s*\}, \[\]\);/);
    // setKey / clearKey 清空 validatedKeyRef
    expect(src).toMatch(/const setKey = useCallback[\s\S]{0,200}validatedKeyRef\.current = ''/);
    expect(src).toMatch(/const clearKey = useCallback[\s\S]{0,200}validatedKeyRef\.current = ''/);
  });

  it('G-5 组件契约静态确认：PrerequisiteList 精确前置 props、UploadZone 无大小阈值文案', () => {
    const prereq = readSrc('src/components/PrerequisiteList.tsx');
    expect(prereq).toContain('{ items }: { items: PrecisePrerequisite[] }');
    expect(prereq).toContain('该模组未标注明确前置');
    expect(prereq).toContain(' · ID {item.modId}');
    // 只断言无实际 import/消费（注释中的「Notes 区块已移除」为正向说明）
    expect(prereq).not.toMatch(/import[^;]*RequirementsInfo/);
    expect(prereq).not.toMatch(/info:\s*RequirementsInfo|\.notes|info=/);

    const upload = readSrc('src/components/workspace/UploadZone.tsx');
    expect(upload).not.toMatch(/softMb|hardMb|APP_CONFIG|100MB|300MB|softLimit|hardLimit/);
    expect(upload).toContain('导入模组压缩包（可多选）');
  });

  it('G-6 隐私铁律：翻译只外发文本，请求无 headers/Key；iOS 翻译入口全库移除', () => {
    const translation = readSrc('src/services/translationService.ts');
    expect(translation).toMatch(/fetch\(url,\s*\{\s*signal:\s*controller\.signal\s*\}\)/);
    expect(translation).not.toMatch(/Authorization|apikey\s*:/i);
    // iOS 翻译按钮/引导文案全库为 0（注释中的「iOS 入口已移除」不算引导）
    expect(allSrc).not.toMatch(/handleIosTranslate|iosHint|iOS 翻译|iOS翻译|系统翻译入口/);
    expect(existsSync(join(ROOT, 'src/components/HistoryPanel.tsx'))).toBe(false);
  });
});
