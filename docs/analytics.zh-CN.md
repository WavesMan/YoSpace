# 访问统计

本文说明 YoSpace 的访问统计实现、部署配置与验证方式。

## 目标

- 全站页面统计 PV/UV。
- 文章详情页展示累计阅读量，中英文同 slug 文章共享计数。
- Footer 展示「本站有 xxx 人来访过」，使用 HLL 估算累计 UV，误差约 0.8%。
- 每日归档设计为 Blob；受 Edge Functions 运行时限制，当前版本归档暂时停用，仅保留 KV 中的近期趋势。
- 不记录原始 IP、完整 User-Agent 或单个访客的访问轨迹。

## 目录

```
edge-functions/_eo/
  _shared.js       # HLL 与 KV 聚合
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
      → 首次访问后触发懒归档（当前停用）
          → Blob daily/YYYY-MM-DD.json
          → Blob backups/YYYY-MM-DD.json
          → Blob current.json
          → 成功后才更新 meta_archive_date 并清理过期 KV 分片

Footer      → GET /_eo/site-stats
文章详情页  → GET /_eo/post-stats?slug=
统计面板    → GET /_eo/dashboard（今日 KV + 最近 3 天 KV 回退）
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

前端开关：

| 变量 | 默认 | 说明 |
|---|---|---|
| `NEXT_PUBLIC_ANALYTICS_ENABLED` | `true` | 设为 `false` 关闭上报与展示 |
| `NEXT_PUBLIC_ANALYTICS_DEV` | `false` | 本地开发是否上报，需要同时运行 `edgeone makers dev` |

### 归档（当前停用）

Edge Functions 是 V8 运行时且不支持 npm，`@edgeone/pages-blob` 只能用于 Cloud Functions。因此当前版本的边缘函数不加载 Blob SDK，手动归档返回：

```json
{ "ok": false, "error": "blob_unavailable" }
```

采集、Footer 与面板不依赖归档，仍可正常使用；历史趋势只能看到 KV 中最近的日分片。归档的键布局与保留策略保留在代码中，等待 Cloud Function 桥接或回退其他归档后端。

## 归档与保留

- 归档设计为首次访问触发懒归档；当前边缘函数未启用归档后端，`/_eo/archive` 返回 `blob_unavailable`。
- 启用后默认归档最近尚未归档的自然日，最多回补 3 天，并删除 `backups/<date-3>.json`，保留最近 3 天备份。
- KV 日分片目前不会自动清理；没有归档流程时它们会持续累积（每天 8 个小键），启用归档后再由归档流程清理。
- 手动触发（当前用于确认归档不可用）：

```bash
curl -H "x-stats-token: <STATS_ARCHIVE_TOKEN>" "https://<站点域名>/_eo/archive?date=2026-12-01"
```

也支持查询参数形式 `?token=<STATS_ARCHIVE_TOKEN>`，仅用于临时排障。

## 平台限制与后续方案

EdgeOne Makers 的存储按运行时分工：

| 存储 | 运行时 | SDK |
|---|---|---|
| KV | Edge Functions only | 全局变量，无 npm |
| Blob | Cloud Functions | `@edgeone/pages-blob`（npm） |

因此“只使用 Blob”无法在 `edge-functions/` 中实现。两条可行路径：

1. **Cloud Function 桥接（Blob-only）**：新增 `functions/stats-archive`，边缘函数把日快照 POST 过去，由 Node 运行时写入 Blob；面板历史通过同一个 Cloud Function 读取。需要额外端点、令牌和一次网络往返。
2. **回退 COS**：在边缘函数内用 Web Crypto 完成 v5 签名，已验证可在 Edge Functions 运行。

当前版本选择暂时停用归档，优先保证采集、Footer 与面板可用。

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
4. 手动调用归档接口，当前应返回 `{ "ok": false, "error": "blob_unavailable" }`；归档启用后才应出现 `daily/`、`backups/`、`current.json`。
5. 归档启用后重复调用，HLL 与每日数据不应重复放大。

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

### 面板只有最近几天

归档当前停用，面板只能读取 KV 中最近 3 天的回退数据。KV 日分片不会自动清理，更早的数据仍在 KV 里，但在归档启用前不会出现在趋势中。

### 上报成功但计数不变

`/_eo/track` 始终返回 204，KV 缺失或写入失败只会打到边缘函数日志（`analytics: STATS_KV binding is missing` / `analytics: record failed`），不会影响页面。

### 关于 Blob 存储

Blob 是 **Cloud Functions** 的能力，SDK `@edgeone/pages-blob` 依赖 Node 运行时；Edge Functions 是 V8 运行时且不支持 npm，不能直接加载。此前把 SDK 引入边缘函数会导致包含归档代码的 `/_eo/dashboard` 与 `/_eo/track` 返回 545，而只用到 KV 的 `/_eo/site-stats` 不受影响。当前版本已从边缘函数移除 Blob SDK，归档暂时停用。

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
pnpm exec vitest run src/utils/analytics/pageView.test.ts src/components/Common/Footer/Footer.test.tsx
pnpm lint
pnpm build
```

- 两个 smoke 脚本通过 data URL 导入边缘函数真实源码，分别验证 HLL/日期/路径与归档后端注入流程。
- `pnpm build` 验证前端类型与生产构建；边缘函数本身由 EdgeOne 在部署时打包。

## 已知限制

- KV 读改写不是原子操作，多边缘节点并发时可能少量少计。
- EdgeOne 的边缘函数日志仍在规划中，归档失败主要通过接口返回的诊断字段排查。
- 未在本地验证 Next.js 路由与 `/_eo/*` 的实际优先级；部署后需确认请求确实进入边缘函数。
- Edge Functions 是 V8 运行时且不支持 npm，Blob SDK 只能用于 Cloud Functions；当前边缘函数归档停用。
- 归档停用期间 KV 日分片不会自动清理，会持续累积（每天 8 个小键）。
- 归档启用需要 Cloud Function 桥接 Blob，或回退到可在边缘函数运行的其他归档后端。