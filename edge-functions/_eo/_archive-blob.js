/**
 * 本文件把 EdgeOne Makers Blob 存储适配成统计归档后端。
 *
 * 文件类型：Edge Function 共享库（由 _shared.js 按需动态导入）
 * 用法：
 *   const backend = createBlobArchive(env);
 *
 * 说明：
 *   - 静态导入 @edgeone/pages-blob；只有归档路径会加载该依赖，采集与查询不引入。
 *   - getStore 在构建期凭证缺失时会抛错，调用方应标记归档不可用。
 *   - 键使用逻辑路径（daily/、backups/、current.json），命名空间由 store 隔离。
 */

import { getStore } from '@edgeone/pages-blob';

/**
 * 创建 Blob 归档后端。
 *
 * 返回：
 *   - 成功：具备 putJson / getJson / delete 的后端对象
 *   - 失败：null，由调用方回退到其他归档后端
 */
export function createBlobArchive(env) {
  const name = String(env?.STATS_BLOB_STORE || 'stats').trim() || 'stats';
  let store;
  try {
    store = getStore(name);
  } catch (error) {
    console.error('analytics: blob store init failed', error?.message || 'unknown');
    return null;
  }

  return {
    kind: 'blob',
    async putJson(key, body) {
      try {
        await store.setJSON(key, JSON.parse(body));
        return { ok: true, status: 200 };
      } catch (error) {
        return { ok: false, status: 0, error: 'blob_request_failed', detail: error?.message || 'unknown' };
      }
    },
    async getJson(key) {
      try {
        return await store.get(key, { type: 'json' });
      } catch {
        return null;
      }
    },
    async delete(key) {
      try {
        await store.delete(key);
        return { ok: true, status: 200 };
      } catch (error) {
        return { ok: false, status: 0, error: 'blob_request_failed', detail: error?.message || 'unknown' };
      }
    },
  };
}

// 共享库本身不是公开接口；若被路由命中，明确返回 404
export const onRequest = () => new Response('Not found', { status: 404 });
export default onRequest;