/**
 * Nexus API v1 返回 DTO。
 * 字段名与 API 返回保持一致（snake_case），本层不做重命名。
 * v4：搜索相关 DTO 已整体移除，R48 搜索语义已删除。
 */

export interface NexusAuthor {
  user_id: number;
  name: string;
}

/** GET /users/validate.json */
export interface ValidateResponse {
  user_id: number;
  key: string;
  name: string;
  is_premium: boolean;
  is_supporter: boolean;
  profile_url?: string;
}

/** GET /games/{game}/mods/{modId}.json */
export interface Mod {
  mod_id: number;
  game_id: number;
  name: string;
  version: string | null;
  created_at: string;
  updated_at: string;
  issued_at?: string;
  authors: NexusAuthor[];
  summary: string;
  description: string;
  picture_url: string | null;
  category_name?: string;
  downloads?: number;
  endorsements?: number;
  uploaded_by?: string;
  available?: boolean;
  [key: string]: unknown;
}

/** GET /games/{game}/mods/{modId}/files.json -> ModFile[] */
export interface ModFile {
  file_id: number;
  file_name: string;
  version: string;
  category_name: string;
  is_primary: boolean;
  size_kb: number;
  uploaded_at: string;
  uploaded_by?: string;
  description?: string;
  downloads?: number;
  game_version?: string[] | string | null;
  content_localized?: string[] | null;
  [key: string]: unknown;
}

/** 【v7 需求6】模组预览图（v1 无 images 端点；结构对齐公开文档常见的 {url, description} 形态）。 */
export interface ModImage {
  url: string;
  description?: string;
  id?: number;
  [key: string]: unknown;
}

/** GET .../files/{fileId}/download_link.json -> DownloadLink[] */
export interface DownloadLink {
  URI: string;
  name?: string;
  short_name?: string;
}

/** 【v8 需求B/E】v2 GraphQL ModRequirement（ID 标量按字符串处理，避免精度/类型问题）。 */
export interface NexusGraphqlRequirement {
  id: string;
  modId: string;
  modName: string;
  notes: string | null;
  url: string;
  externalRequirement: boolean;
  gameId: string;
}

/** 【v8 需求B/C/E】v2 GraphQL Mod 查询的裁剪载荷（只取本应用需要的字段）。 */
export interface GraphqlModPayload {
  modId: string;
  version: string | null;
  summary: string | null;
  pictureUrl: string | null;
  thumbnailUrl: string | null;
  thumbnailLargeUrl: string | null;
  tags: Array<{ name: string }>;
  modRequirements: {
    nexusRequirements: {
      totalCount: number;
      nodesCount: number;
      nodes: NexusGraphqlRequirement[];
    };
  } | null;
}

/** 【v10.2 P0】v2 GraphQL mods 搜索返回的单个模组节点（本端点 modId 实为 Int，兼容 string / number）。 */
export interface GraphqlSearchModNode {
  modId: string | number;
  name: string;
  summary: string | null;
  version: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  author: string | null;
  uploader: { name?: string | null } | null;
}

/** 【v10 需求B】v2 GraphQL mods 查询的裁剪载荷。 */
export interface GraphqlModsPayload {
  mods: {
    nodes: GraphqlSearchModNode[];
    totalCount: number;
  };
}
