# 访问统计

本文说明 YoSpace 的访问统计实现、部署配置与验证方式。

## 目标

- 全站页面统计 PV/UV。
- 文章详情页展示累计阅读量，中英文同 slug 文章共享计数。
- Footer 展示「本站有 xxx 人来访过」，使用 HLL 估算累计 UV，误差约 0.8%。
- 每日归档到 EdgeOne Blob 存储：`current.json` 覆盖更新，`backups/` 保留最近 3 天。
- 不记录原始 IP、完整 User-Agent 或单个访客的访问轨迹。

## 目录

```
edge-functions/_eo/
  _shared.js       # HLL、KV 与 Blob 归档
  _archive-blob.js # Blob 归档后端适配（按需加载）
  track.js         # POST /_eo/track
  site-stats.js    # GET /_eo/site-stats
  post-stats.js    # GET /_eo/post-stats?slug=
  archive.js       # GET|POST /_eo/archive?token=

src/utils/analytics/pageView.ts        # 页面类型识别
src/components/Common/AnalyticsTracker.tsx
docs/analytics.zh-CN.md
```

## 数据流

```
浏览器 AnalyticsTracker
  → POST /_eo/track
      → KV 日分片 d_YYYYMMDD_0..7   # PV、路径、来源、国家、设备、日 UV
      → KV 省份/城市聚合            # 仅 CN：regionCode、regionName、cityName
      → KV hll_all_0..7             # 累计 UV
      → KV post_<hash>              # 文章累计阅读量
      → 首次访问后触发懒归档
          → Blob daily/YYYY-MM-DD.json
          → Blob backups/YYYY-MM-DD.json
          → Blob current.json
          → 成功后才更新 meta_archive_date 并清理过期 KV 分片

Footer      → GET /_eo/site-stats
文章详情页  → GET /_eo/post-stats?slug=
统计面板    → GET /_eo/dashboard（今日 KV + 最近 30 天 Blob）
```

## 统计面板

访问 `/stats`，或点击 Footer 的「本站有 xxx 人来访过」进入。

- 概览卡片：累计访客、今日 PV/UV、本月 UV。
- 访问趋势：PV/UV 双曲线图，卡片展示最近 14 天，「查看全部」弹窗展示完整 30 天曲线；鼠标悬浮、触摸或键盘左右移动可读取同一日期的两条数据，图例同时显示最新值。
- 热门页面、来源渠道、设备、文章阅读排行：卡片只展示前 5 项，更多数据在弹窗中滚动查看。
- 热门页面与文章阅读排行支持点击名称在新标签页打开对应页面；名称后的 ↗ 表示新标签页。
- 超过 10 项的弹窗提供搜索框；无匹配时显示明确空状态。
- 曲线配色使用经 CVD 与对比度校验的分类色，PV/UV 始终使用同一 Y 轴计数刻度。
- 国家/地区拆成两组：
  - **国内省份**：按 EO 返回的 `regionCode` 聚合，使用内置双语省名映射；点击「城市」进入第二层，查看 `cityName` 明细。
  - **国外国家/地区**：按国家代码聚合，使用 `Intl.DisplayNames` 本地化。
- 弹窗使用原生 `<dialog>`：焦点进入弹窗、Escape 关闭、点击遮罩关闭、关闭后焦点归还触发元素、打开时锁定背景滚动。

面板只展示聚合数据，不包含单个访客、IP 或完整 User-Agent。

## EdgeOne 配置

### KV

在项目的「KV 存储」中绑定命名空间，运行时变量名必须为 `STATS_KV`。

绑定步骤：控制台「存储 → KV」先开通并创建命名空间（命名空间名称任意），再到项目详情的「KV 存储 → 绑定命名空间」选择该命名空间，**变量名填 `STATS_KV`**。命名空间名称与变量名是两回事，代码只认变量名。

绑定后建议重新部署一次，让绑定进入新的函数构建；若部署后仍返回 503，说明当前运行实例仍未拿到该变量名。

KV key 只使用字母、数字、下划线：

```
d_YYYYMMDD_0..7
hll_all_0..7
hll_month_YYYYMM_0..7
post_<sha256 前 16 位>
meta_archive_date
```

### 环境变量

在 EdgeOne 项目环境中配置：

| 变量 | 必填 | 说明 |
|---|---|---|
| `STATS_SALT_SECRET` | 建议 | 访客哈希盐；不配置时使用内置默认值 |
| `STATS_ARCHIVE_TOKEN` | 归档必填 | 手动归档接口令牌 |
| `STATS_BLOB_STORE` | 可选 | Blob 命名空间名称，默认 `stats`；首次写入自动创建 |

归档使用 Makers Blob 的构建期凭证，不需要配置 `SecretId`、`SecretKey`、桶名或区域。

前端开关：

| 变量 | 默认 | 说明 |
|---|---|---|
| `NEXT_PUBLIC_ANALYTICS_ENABLED` | `true` | 设为 `false` 关闭上报与展示 |
| `NEXT_PUBLIC_ANALYTICS_DEV` | `false` | 本地开发是否上报，需要同时运行 `edgeone makers dev` |

### Blob

归档数据写入 Makers Blob 存储：

- 命名空间默认 `stats`，可通过 `STATS_BLOB_STORE` 修改；首次调用 `getStore` 时自动为当前项目创建。
- 控制台只读浏览，写操作全部通过 `@edgeone/pages-blob` 完成。
- 键布局：

```
daily/YYYY-MM-DD.json
backups/YYYY-MM-DD.json
current.json
```

归档顺序固定为：`daily` → `backups` → `current`。任一写入失败都不会更新 `meta_archive_date`，也不删除 KV 数据。

## 归档与保留

- 首次访问触发懒归档，不依赖定时任务；`schedules` 的配置说明指向云函数，无法直接读取 KV，因此避开这条路径。
- 默认归档最近尚未归档的自然日，最多回补 3 天。
- 每次成功归档后删除 `backups/<date-3>.json`，保留最近 3 天备份。
- 归档结果中的 `backend` 字段固定为 `blob`。
- KV 日分片保留 3 天，之后由归档流程清理。
- 手动补归档（推荐把令牌放在请求头，避免出现在访问日志里）：

```bash
curl -H "x-stats-token: <STATS_ARCHIVE_TOKEN>" "https://<站点域名>/_eo/archive?date=2026-12-01"
```

也支持查询参数形式 `?token=<STATS_ARCHIVE_TOKEN>`，仅用于临时排障。

## 归档存储

归档层只使用 Blob：

- SDK 使用构建注入的临时凭证，不需要长期密钥。
- 首次 `getStore(name)` 自动按项目创建命名空间。
- 读取默认经 CDN 缓存（最终一致）；刚归档的数据可能短暂读到旧值，面板对最近 3 天有 KV 兜底。
- 键为 `daily/`、`backups/`、`current.json`，与 COS 时期的 `stats/` 前缀不同。

迁移注意：本版本起不再读取 COS。如果之前用 COS 归档过历史，需要先把 `stats/daily/*.json` 回填到 Blob 的 `daily/` 下，否则趋势只能从切换到 Blob 之后的日期开始。

不把 Blob 用作当日计数：每次页面访问都需要读改写，对象存储的延迟、默认最终一致和未知配额都不如 KV 合适。

## 隐私

- 不存储原始 IP；访问国家来自 EdgeOne 的 `context.eo.geo`，仅保留国家代码。
- 不存储完整 User-Agent，只记录 `mobile` / `tablet` / `desktop`。
- 访客 ID 使用月度盐哈希，跨月不可关联；Cookie 为 `HttpOnly`、`SameSite=Lax`，有效期一年。
- 尊重 `Do Not Track`；爬虫与预渲染请求不计入统计。
- Footer 与文章页只展示聚合计数，不展示个人信息。

## 验证

1. 部署后在浏览器打开首页，Network 中应看到 `POST /_eo/track` 返回 204，并下发 `vid` Cookie。
2. 刷新页面，Footer 应出现「本站有 xxx 人来访过」。
3. 打开文章详情页，日期行应出现「阅读 N」。
4. 手动调用归档接口，返回 `{ ok: true, backend: "blob", archived: [...] }`；Blob 中应出现 `daily/`、`backups/`、`current.json`。
5. 重复调用归档接口，HLL 与每日数据不应重复放大。

## 故障排查

### `/_eo/dashboard` 返回 503

响应形如：

```json
{ "message": "Statistics are not available", "reason": "kv_missing" }
```

`reason: kv_missing` 表示函数运行时没有拿到 KV 绑定。依次检查：

1. 项目「KV 存储」中是否已绑定命名空间；
2. 绑定时填写的**变量名**是否为 `STATS_KV`（不是命名空间名称）；
3. 绑定后是否重新部署过；
4. 当前访问的预览/生产环境是否都完成了绑定。

绑定正确后重新部署，`/_eo/dashboard` 应返回 200。绑定缺失时 `/_eo/site-stats` 与 `/_eo/post-stats` 同样返回 503，Footer 的访客数与文章阅读量会自动隐藏，而不是显示 0。

### 面板只有今天的数据

历史趋势优先读取 Blob 中的 `daily/*.json`；某天尚未成功归档或 Blob 不可用时，会退回归档保留期（3 天）内的 KV 分片，因此面板至少在最近 3 天不依赖 Blob。更早的数据需要归档成功后才能显示。

### 上报成功但计数不变

`/_eo/track` 始终返回 204，KV 缺失或写入失败只会打到边缘函数日志（`analytics: STATS_KV binding is missing` / `analytics: record failed`），不会影响页面。

### 关于 Blob 存储

Blob 归档通过 `@edgeone/pages-blob` 的 `getStore` 实现，键为 `daily/`、`backups/`、`current.json`。SDK 加载失败或构建期凭证缺失时，归档接口返回 `{ "ok": false, "error": "blob_unavailable" }`，采集与面板继续使用 KV，不会丢数据。部署后用手动归档接口返回的 `backend` 字段确认实际状态。Blob 只承担归档，不承担当日计数。

## 本地验证

### 本地预览 UI

`next dev` 不会运行 Edge Function，`/_eo/*` 会返回 404，所以前端默认在开发环境跳过统计。需要本地看效果时：

1. 启动内存 mock 服务：

```bash
node scripts/analytics-mock-server.mjs
```

2. 在 `.env.local` 中开启开发上报（不要提交到仓库）：

```bash
NEXT_PUBLIC_ANALYTICS_DEV=true
```

3. 另开终端启动站点：

```bash
pnpm dev
```

`next.config.ts` 只会在 `NODE_ENV=development` 且该开关为 `true` 时，把 `/_eo/*` 代理到 `127.0.0.1:8788`。mock 数据保存在内存中，重启即清空；生产构建不会注册该代理。

### 自动化检查

```bash
node scripts/analytics-smoke.mjs
node scripts/analytics-archive-smoke.mjs
pnpm exec vitest run src/utils/analytics/pageView.test.ts src/components/Common/Footer/Footer.test.tsx
pnpm lint
pnpm build
```

- 两个 smoke 脚本通过 data URL 导入边缘函数真实源码，分别验证 HLL/日期/路径与归档/Blob 写入流程。
- `pnpm build` 验证前端类型与生产构建；边缘函数本身由 EdgeOne 在部署时打包。

## 已知限制

- KV 读改写不是原子操作，多边缘节点并发时可能少量少计。
- EdgeOne 的边缘函数日志仍在规划中，归档失败主要通过接口返回的诊断字段排查。
- 未在本地验证 Next.js 路由与 `/_eo/*` 的实际优先级；部署后需确认请求确实进入边缘函数。
- Blob SDK 尚未在真实边缘函数中验证；首次部署后需通过归档接口的 `backend` 字段确认，失败时返回 `blob_unavailable` 并保留 KV 数据。
- Blob 默认读走 CDN 缓存，刚归档的数据可能短暂读到旧值；面板对最近 3 天有 KV 兜底。
- Blob 的配额与计费未在文档中给出，超出配额时归档会失败并保留 KV 数据等待重试。
- Blob 归档依赖边缘函数访问平台存储；若被网络策略阻断，数据会保留在 KV 中并在下次访问重试。