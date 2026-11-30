/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** 【v47/T01】构建期由 vite.config.ts 的 define 注入；与 version.json 的 stamp 同源。 */
declare const __APP_BUILD_STAMP__: string;
