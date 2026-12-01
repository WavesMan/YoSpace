/**
 * 本文件提供浏览器端 slug 哈希，用于把文章计数映射回本地文章列表。
 *
 * 文件类型：前端纯函数模块
 * 用法：
 *   const hash = await sha256Hex(slug);
 *
 * 注意：算法必须与 edge-functions/_eo/_shared.js 中的 sha256Hex 保持一致。
 */

/** 计算 UTF-8 字符串的 SHA-256 十六进制摘要。 */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}