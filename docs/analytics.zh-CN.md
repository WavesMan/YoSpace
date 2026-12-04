# 访问统计

本文说明 YoSpace 的访问统计实现、部署配置与验证方式。

## 目标

- 全站页面统计 PV/UV。
- 文章详情页展示累计阅读量，中英文同 slug 文章共享计数。
- Footer 展示「本站有 xxx 人来访过」，使用 HLL 估算累计 UV，误差约 0.8%。
- 每日归档到 Blob：边缘函数把日快照交给 Cloud Function，由 Node 运行时写入 `current.json`，`backups/` 保留最近 3 天。
- 不记录原始 IP、完整 User-Agent 或单个访客的访问轨迹。

## 目录

```
edge-functions/_eo/
  _shared.js       # HLL、KV 聚合与归档桥接客户端
  track.js         # POST /_eo/track
  site-stats.js    # GET /_eo/site-stats
  post-stats.js    # GET /_eo/post-stats?slug=
  archive.js       # GET|POST /_eo/archive?token=

cloud-functions/stats-archive/index.js  # Cloud Function：Blob 归档读写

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
          → POST /stats-archive（Cloud Function）
          → Blob daily/YYYY-MM-DD.json
          → Blob backups/YYYY-MM-DD.json
          → Blob current.json
          → 成功后才更新 meta_archive_date 并清理过期 KV 分片

Footer      → GET /_eo/site-stats
文章详情页  → GET /_eo/post-stats?slug=
统计面板    → GET /_eo/dashboard（今日 KV + /stats-archive 历史）
```

## 统计面板

访问 `/stats`，或点击 Footer 的「本站有 xxx 人来访过」进入。

- 概览卡片：累计访客、今日 PV/UV、本月 UV；月 UV 实时更新，跨日重复访客仍去重。
- 热门页面、来源、设备、省份/城市与国外国家统一按北京时间最近 30 天聚合（含今日），页面标明起止日期；文章阅读量保持累计口径。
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
| `STATS_ARCHIVE_TOKEN` | 归档必填 | 边缘函数与 Cloud Function 共用的归档令牌 |
| `STATS_ARCHIVE_URL` | 可选 | 桥接地址，默认同源 `/stats-archive` |
| `STATS_BLOB_STORE` | 可选 | Cloud Function 使用的 Blob 命名空间，默认 `stats` |

前端开关：

| 变量 | 默认 | 说明 |
|---|---|---|
| `NEXT_PUBLIC_ANALYTICS_ENABLED` | `true` | 设为 `false` 关闭上报与展示 |
| `NEXT_PUBLIC_ANALYTICS_DEV` | `false` | 本地开发是否上报，需要同时运行 `edgeone makers dev` |

### Cloud Function 桥接

Edge Functions 是 V8 运行时且不支持 npm，`@edgeone/pages-blob` 只能用于 Cloud Functions。因此归档拆成两步：

1. 边缘函数在 `archivePending` 中完成 KV 聚合，向 `/stats-archive` POST `{ date, daily, snapshot }`。
2. `cloud-functions/stats-archive/index.js` 校验 `x-stats-token`，用 Blob SDK 写入 `daily/`、`backups/`、`current.json`，并删除 3 天前的备份。

面板历史由 `GET /stats-archive?from=&to=` 一次取回日期范围内的 PV/UV 和完整聚合维度，合并今日 KV。每个日期优先读取 Blob，缺失或失败时读取仍保留的该日 KV，避免重复计数。读取失败通过 `errors` 返回；无法从 KV 恢复的日期进入面板 `historyStatus.unavailableDates`，前端提示历史统计不完整。对象不存在与读取失败分别处理。

`STATS_ARCHIVE_URL` 默认使用同源 `/stats-archive`。如果 Cloud Function 不在同一域名下，填完整 URL。

Maker 按 `cloud-functions/` 目录注册 Node.js 云函数，`functions/` 不是此入口的正确目录。归档入口必须为 `cloud-functions/stats-archive/index.js`，对应 URL 仍是 `/stats-archive`。官方路由约定见 https://makers.edgeone.link/document/node-functions 。

部署后可只读执行 `GET /stats-archive?from=YYYY-MM-DD&to=YYYY-MM-DD`，令牌放在 `x-stats-token` 请求头。该接口应返回 JSON；若返回 Next.js 的 HTML 404 页面，先检查部署产物是否包含云函数入口及路由，不要将其判断为 Blob 对象不存在。`/_eo/archive` 即使使用 GET 也会归档写入，不属于只读验证。

## 归档与保留

- 首次访问触发懒归档，不依赖定时任务；边缘函数只负责 KV 聚合，Blob 写入由 Cloud Function 完成。
- 自动分页扫描实际存在的 KV 日分片，从最早积压日期开始，每次最多归档 3 个日期；后续访问继续处理剩余日期，不再限制只能回补最近 3 天。首次启用同样会发现旧分片。
- Cloud Function 每次成功归档后删除 `backups/<date-3>.json`，保留最近 3 天备份。
- 只有桥接返回成功后才推进 `meta_archive_date`，补旧日期不会倒退水位；仅清理本次成功归档且已超过 KV 保留期的该日分片，失败日期保留等待重试。手动归档只接受已结束的自然日。
- 手动补归档（推荐把令牌放在请求头，避免出现在访问日志里）：

```bash
curl -H "x-stats-token: <STATS_ARCHIVE_TOKEN>" "https://<站点域名>/_eo/archive?date=2026-12-01"
```

也支持查询参数形式 `?token=<STATS_ARCHIVE_TOKEN>`，仅用于临时排障。

## 平台分工

EdgeOne Makers 的存储按运行时分工：

| 存储 | 运行时 | SDK |
|---|---|---|
| KV | Edge Functions only | 全局变量，无 npm |
| Blob | Cloud Functions | `@edgeone/pages-blob`（npm） |

因此归档采用“边缘函数 + Cloud Function”的组合：Edge Functions 负责 KV 计数与快照生成，Cloud Functions 负责 Blob 读写。不要尝试在 `edge-functions/` 中导入 `@edgeone/pages-blob`，否则包含归档代码的 `/_eo/dashboard` 与 `/_eo/track` 会返回 545。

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
5. 打开 `/stats`，确认归档日期出现在趋势里。
6. 重复调用归档接口，HLL 与每日数据不应重复放大。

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

### 归档返回 `archive_token_missing` 或 `blob_unavailable`

- `archive_token_missing`：边缘函数没有拿到 `STATS_ARCHIVE_TOKEN`，归档不会发起桥接请求。
- `blob_unavailable`：Cloud Function 初始化 Blob SDK 失败，检查 Cloud Function 是否运行在 Node 运行时、项目是否已关联并包含 `@edgeone/pages-blob`。
- `archive_bridge_http_<status>`：边缘函数调用 `/stats-archive` 返回非 2xx；检查 Cloud Function 日志、`STATS_ARCHIVE_URL` 与令牌是否一致。
- `archive_bridge_http_401`：预览域名需要 `eo_time` 鉴权时，同源桥接请求可能被拦截；把 `STATS_ARCHIVE_URL` 指向可访问的域名，或在生产环境验证。

### 面板只有最近几天

历史趋势由 Cloud Function 从 Blob 读取；桥接未配置、失败或某天尚未归档时，面板会退回仍保留的该日 KV 数据。先用只读桥接 GET 确认返回 JSON，再检查 `errors` 和 `historyStatus`；如需执行补归档，使用 `/_eo/archive`，它会产生写入。

### 上报成功但计数不变

`/_eo/track` 始终返回 204，KV 缺失或写入失败只会打到边缘函数日志（`analytics: STATS_KV binding is missing` / `analytics: record failed`），不会影响页面。

### 关于 Blob 存储

Blob 是 **Cloud Functions** 的能力，SDK `@edgeone/pages-blob` 依赖 Node 运行时；Edge Functions 是 V8 运行时且不支持 npm，不能直接加载。归档因此通过 `cloud-functions/stats-archive` 桥接：边缘函数只负责 KV 聚合与 HTTP 调用，Blob 读写全部在 Cloud Function 内完成。

### `/_eo/dashboard` 或 `/_eo/track` 返回 545

545 是 EdgeOne 对边缘函数执行失败返回的非标准状态。常见原因是函数包里加载了当前运行时不可用的依赖（例如 Node-only 的 npm 包）。检查最近的部署是否引入了 Blob SDK 或其他 Node 依赖；移除后重新部署。`/_eo/site-stats` 仍正常而这两个接口 545，通常说明问题只出在归档相关代码被打进了这两个函数的包。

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
node --test scripts/analytics-regression.test.mjs
pnpm exec vitest run src/utils/analytics/pageView.test.ts src/components/Common/Footer/Footer.test.tsx
pnpm lint
pnpm build
```

- 两个 smoke 脚本通过 data URL 导入边缘函数真实源码，分别验证 HLL/日期/路径与桥接请求体。
- `pnpm build` 验证前端类型与生产构建；边缘函数本身由 EdgeOne 在部署时打包。

## 已知限制

- KV 读改写不是原子操作，多边缘节点并发时可能少量少计。
- EdgeOne 的边缘函数日志仍在规划中，归档失败主要通过接口返回的诊断字段排查。
- 未在本地验证 Next.js 路由与 `/_eo/*` 的实际优先级；部署后需确认请求确实进入边缘函数。
- 归档依赖 Cloud Function 桥接；Cloud Function 或 Blob 不可用时，面板读取查询范围内仍保留的 KV 分片，数据保留在 KV 中等待重试。
- 桥接比直接写对象存储多一次网络往返；归档在 `waitUntil` 中执行，不阻塞页面响应。
- Cloud Function 的归档请求体限制为 2 MB，历史读取范围最多 31 天。
