/**
 * 【新增 R71/Q13/Q14】星露谷中文 Wiki 通用译名对照表（数据文件，可维护）。
 * 只收录高频、有把握的游戏世界通名；模组名（Content Patcher / SMAPI /
 * Stardew Valley Expanded 等）拿不准一律保留英文，不硬译、不编造。
 * 校正逻辑在 translationService 中，本表零副作用、零网络。
 */
export interface SdvGlossaryEntry {
  /** 英文原词（Wiki 常见写法） */
  en: string;
  /** 中文 Wiki 通用译名（只收录有把握者） */
  zh: string;
  /** 可选：语境/备注 */
  note?: string;
}

export const SDV_GLOSSARY: SdvGlossaryEntry[] = [
  { en: 'Junimo', zh: '祝尼魔' },
  { en: 'Sprinkler', zh: '洒水器' },
  { en: 'Fish Pond', zh: '鱼塘' },
  { en: 'Greenhouse', zh: '温室' },
  { en: 'Community Center', zh: '社区中心' },
  { en: 'Scarecrow', zh: '稻草人' },
  { en: 'Bee House', zh: '蜂房' },
  { en: 'Keg', zh: '酒桶' },
  { en: 'Crab Pot', zh: '蟹笼' },
  { en: 'Farm', zh: '农场' },
  { en: 'Cave', zh: '洞穴' },
  { en: 'Trash Can', zh: '垃圾桶' },
  { en: 'Fishing Rod', zh: '钓鱼竿' },
  { en: 'Stardrop', zh: '星之果实' },
];
