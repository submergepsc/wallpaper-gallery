# 壁纸档案增强版与首页轮播开发设计文档

> **项目定位**：面向 `wallpaper-gallery`（[wallpaper.submergepsc.asia](https://wallpaper.submergepsc.asia/)）的功能增强与首页轮播系统设计，将 `folia-wallpaper-enhanced`（v0.7.3）的全部可迁移能力原生落地到 Cloudflare Workers + D1 + R2 Web 壁纸画廊，并专门重构首页轮播舞台与轮播设置体系。
>
> **文档版本**：v1.0.0 · 2026-12-11
>
> **基线仓库**：
> - 目标站点：`C:/Users/submergepsc/code/wallpaper-gallery`（Cloudflare Workers `hao-wallpaper-gallery` + D1 `hao-wallpaper-ratings` + R2 `https://r2.submergepsc.asia/`）
> - 能力参考：`C:/Users/submergepsc/code/folia-wallpaper-enhanced`（v0.7.3，MIT 协议）

## 目录

0. [当前基线与改造范围](#0-当前基线与改造范围)
1. [产品定位与 `folia-wallpaper-enhanced` 全量能力迁移矩阵](#1-产品定位与-folia-wallpaper-enhanced-全量能力迁移矩阵)
2. [关键架构决策（ADR）](#2-关键架构决策adr)
3. [专题设计：首页轮播舞台与轮播设置系统](#3-专题设计首页轮播舞台与轮播设置系统)
4. [拉黑、合集、画廊增强与批量管理设计](#4-拉黑合集画廊增强与批量管理设计)
5. [技术架构与代码目录规划](#5-技术架构与代码目录规划)
6. [数据模型、D1 迁移与 API 契约](#6-数据模型d1-迁移与-api-契约)
7. [核心调度、视觉与交互算法规范](#7-核心调度视觉与交互算法规范)
8. [性能、安全、隐私与无障碍规范](#8-性能安全隐私与无障碍规范)
9. [分阶段开发路线与里程碑](#9-分阶段开发路线与里程碑)
10. [测试矩阵与发布门禁](#10-测试矩阵与发布门禁)
11. [开发前待确认事项与参考基线](#11-开发前待确认事项与参考基线)

---

## 0. 当前基线与改造范围

### 0.1 现有站点盘点

| 维度 | 当前现状 | 对应文件 / 资源 |
| --- | --- | --- |
| 运行与托管 | Cloudflare Workers 托管静态资源 `./dist`，拦截 `/api/*` 优先进 Worker，自定义域名 `wallpaper.submergepsc.asia` | `wrangler.jsonc`、`worker/index.mjs` |
| 媒体存储与清单 | R2 公网域名 `https://r2.submergepsc.asia/`；离线脚本从本地镜像生成 WebP 缩略图与 `catalog.js`。当前共 **331** 条原始目录记录，按编号去重为 **257** 组独立壁纸（`anime_blue` 73、`anime_serial` 180、`black` 50、`eyes` 28），含 247 原片 MP4、321 轻量化预览 MP4、253 原图、10 预览图 | `scripts/build-catalog.py`、`dist/catalog.js`、`dist/assets/thumbs/` |
| 数据库与鉴权 | D1 数据库 `hao-wallpaper-ratings`（绑定 `WALLPAPER_DB`），含 `wallpaper_ratings`（1–5 星）与 `wallpaper_admin_auth`（SHA-256 一次性登录票据与 7 天会话）。管理员通过本机 Wrangler 启动器无密登录，使用 `__Host-wallpaper-admin` `HttpOnly; Secure; SameSite=Strict` Cookie | `migrations/0001_wallpaper_ratings.sql`、`scripts/admin-login.py`、`wallpaper-admin.cmd` |
| 首页 Hero | 硬编码单一精选 `featuredId = "18867243407887744"`，固定显示静态 `assets/featured.webp`，仅支持点击「播放精选」打开详情弹窗 | `dist/index.html`、`dist/gallery-order.mjs` |
| 画廊浏览与交互 | 4 主题筛选、关键词搜索（`/` 聚焦）、动态/静态切换、4 种排序（评分优先/精选/降序/升序）、24 组递增「加载更多」、250ms 悬停静音视频预播（已改编自 `folia-wallpaper-enhanced`）、浏览器本地收藏、`<dialog>` 详情弹窗（视频预览回退与原文件链接） | `dist/gallery.js`（602 行单体）、`dist/style.css` |
| 管理员能力 | 预览卡片底部及详情弹窗内直接打 1–5 星或清除评分，即时重排；公开 `/api/gallery-order` 只向访客返回排序 ID，不直接暴露评分明细 | `worker/index.mjs`、`dist/gallery.js` |

### 0.2 本次设计的核心目标

1. **完整承接 `folia-wallpaper-enhanced` 能力**：把此前在 Folia 桌面模组中验证成熟的**拉黑与恢复、手动合集、智能合集、标签与自定义标题、星级筛选、多选批量管理、响应式整行矩阵分页、单张壁纸精调、画面调色、5 种切图转场、前景氛围粒子、鼠标微视差、Ken Burns 静态运镜、FPS 上限、自动亮度可读性补偿、深夜柔和压暗、主题色联动、场景视觉预设、内置与自定义 GLSL 着色器、配置导入导出、运行诊断**系统性搬迁到 Web 端。
2. **专门设计首页轮播舞台与轮播设置体系**：将顶部静态 Hero 升级为支持动态视频、静态图片与 GLSL 着色器的**实时轮播舞台**，配套**全屏沉浸放映模式（Web 屏保）**与**右侧轮播设置抽屉**，支持丰富的片单源（高分精选 / 合集 / 智能合集 / 收藏 / 主题 / 自定义片单 / 全库）、多种轮换策略与触发方式、R2 公网带宽分级、四重智能暂停与无闪烁双缓冲切换。
3. **建立清晰的双层权限与数据归属模型**：保持站点“公开可读 + 本机 Wrangler 无密管理员”架构优势，让**管理员在 D1 维护全站默认策展态（评分、全站拉黑、官方合集、命名标签、单张构图焦点、默认首页轮播配置）**，同时让**任意未登录访客也能在浏览器本地自由收藏、拉黑、建合集、自定义轮播与调色**。

---

## 1. 产品定位与 `folia-wallpaper-enhanced` 全量能力迁移矩阵

### 1.1 产品原则

- **首屏仍轻快**：保持零打包原生 ESM 静态架构与 WebP 缩略图，Hero 优先静态首帧秒开，再按网络与性能策略渐进激活轮播与视频预览。
- **策展与自用兼顾**：管理员用于整理全站 R2 壁纸库（打分、拉黑劣质图、命名打标、编排推荐合集与首页展示），访客既能享受策展成果，又能按个人审美二次定制。
- **诚实适配 Web 边界**：不生搬硬套 Electron / Steam / 音乐播放器私有概念，把音乐驱动语义合理转化为 Web 轮播与视觉语义，对确实依赖本地宿主的桌面特性明确标明非目标。

### 1.2 全量功能迁移映射表（覆盖 `folia-wallpaper-enhanced` v0.1–v0.7.3）

| 能力域 | `folia-wallpaper-enhanced` 原功能 | `wallpaper-gallery` 迁移策略 | 优先级 | 数据归属（D1 / 本地） |
| --- | --- | --- | --- | --- |
| **拉黑与隐藏** | 单张拉黑并跳过、批量拉黑、「已拉黑 (N)」视图与恢复、`hiddenIds` 与「恢复隐藏 (N)」 | **完整迁移 + 升级双层作用域**：管理员全站拉黑（D1）+ 访客本地拉黑（localStorage）；所有拉黑提供 5 秒撤销 Toast，恢复后原评分/收藏/合集不丢 | P0 | D1（全站）+ 本地（个人） |
| **合集系统** | 手动合集（新建/加入/移出/删除）、智能合集（按来源/类型/标签/关键词/仅收藏/最低星级动态求值） | **完整迁移 + 扩展色相区间规则**：支持管理员全站官方合集与访客本地合集并存，均可直接用于画廊筛选与首页轮播池 | P0 | D1（官方）+ 本地（个人） |
| **元数据与评分** | 1–5 星评分、自定义标签、标题、主色相 `hue` | **完整迁移 + 离线预计算**：保留现有卡片/详情直评，新增批量评分、自定义标题（取代硬编码 `captions`）、自定义标签；`build-catalog.py` 离线写入 `hue`/`luma`/`palette`/`width`/`height` | P0 | D1（全站）+ 本地覆盖 |
| **画廊筛选与分页** | 关键词搜索、合集/来源/类型/星级/收藏/黑名单组合筛选、响应式整行矩阵分页（4/6/8/10 行） | **完整迁移**：在现有 4 主题筛选上补齐合集、全部/动态/静态/着色器、星级、仅收藏、已拉黑筛选；引入 `ResizeObserver` 整行矩阵分页（支持切换「加载更多」模式） | P0 | 本地视图偏好 |
| **多选批量操作** | 多选模式、全选当前/清空、加入已有或 `+ 新建合集…`、合集移出、批量打标签、批量拉黑/恢复、批量移除 | **完整迁移 + 新增批量评分/加入轮播队列**：管理员支持批量打星、清星、全站拉黑、加入官方合集；访客支持本地合集、本地标签、本地拉黑、加入本地轮播队列 | P0 | 按当前操作作用域 |
| **悬停预播** | 鼠标悬停视频卡片延迟静音预播、离开/切页自动释放 | **已迁移并保留**：优化与首页轮播互斥（悬停预播与 Hero 并发控制，省流模式可关） | 已有 | 本地偏好 |
| **轮播调度器** | 洗牌袋、色系匹配、确定性随机、顺序轮换；历史栈（上一张/下一张）；锁定当前；可解释命中原因 | **完整迁移 + 新增「评分加权随机」**：作为首页轮播引擎核心，保留历史栈（200 条）、锁定态与命中原因展示 | P0 | D1（全站默认）+ 本地覆盖 |
| **轮换触发器** | 自动轮换/固定单张；固定间隔（秒/分钟）、视频播完 N 遍、静图停留时长、每小时；暂停同步 | **完整迁移并 Web 化**：保留全部定时/媒体周期触发；以 `visibilitychange` + `IntersectionObserver` + 弹窗互斥 + `pauseOnHover` 替代播放器暂停同步 | P0 | D1（全站默认）+ 本地覆盖 |
| **首页轮播舞台** | （Web 站新增专题） | **全新核心设计**：Hero 顶部轮播舞台 + 胶片队列预览 + 全屏沉浸放映模式（Web 屏保 + 可选极简时钟）+ 右侧 5 页签轮播设置抽屉 | P0 | D1（全站默认）+ 本地覆盖 |
| **单张壁纸精调** | 适配模式（`cover`/`contain`/`blur-fill`）、焦点 `focusX/focusY`、独立压暗 `dimOffset`、视频倍速 `speed` | **完整迁移**：在 Hero 宽屏横幅、全屏放映与详情弹窗中统一生效，解决人物构图裁剪与过亮壁纸问题 | P1 | D1（全站默认）+ 本地覆盖 |
| **画面与调色** | 模糊、全局压暗、歌词区局部压暗、暗角、饱和度、对比度、色温偏移、胶片颗粒 | **完整迁移并语义适配**：「歌词区局部压暗」适配为「Hero 文案区 / 全屏时钟区局部压暗」（支持左侧/居中/底部） | P1 | 随轮播设置/预设 |
| **转场与氛围特效** | 5 种切图转场（淡入/缩放溶解/模糊溶解/轻推/无）、前景氛围粒子（雪/雨/浮尘）、鼠标微视差、Ken Burns 静态运镜 | **完整迁移**：作用于首页 Hero 轮播舞台与全屏沉浸模式，受 `prefers-reduced-motion` 与 FPS 上限约束 | P1 | 随轮播设置/预设 |
| **智能与性能** | FPS 上限（15/30/60）、自动亮度可读性补偿、深夜柔和压暗、主题取色跟随 | **完整迁移**：亮度与色板优先直接读构建期元数据；主题跟随动态微调站点 `--accent` 与 Hero 辉光，带 WCAG 对比度钳位与一键还原 | P1 | 本地/全站默认 |
| **场景视觉预设** | 保存一整套画面+转场+特效参数并一键套用/删除 | **完整迁移**：内置 4 套开箱预设 + 管理员全站预设 + 访客本地预设 | P1 | D1（全站）+ 本地（个人） |
| **GLSL 着色器** | 3 套内置 WebGL 着色器（极光/星云/海浪）+ 自定义 GLSL 片段着色器编辑器 | **完整迁移**：纳入统一壁纸库与首页轮播，默认平滑时间驱动（无音频时 `u_energy` 柔和呼吸），支持编译错误提示与降级 | P1 | D1（官方）+ 本地（个人） |
| **配置导入导出与诊断** | 脱敏 JSON 备份与合并/覆盖导入；运行状态诊断 | **完整迁移 + 跨项目互通**：支持导出 `wallpaper-gallery-config`，并兼容导入 `folia-wallpaper-enhanced-config` 中的视觉预设、自定义着色器、智能合集规则 | P2 | 本地导入 / 管理员导入 D1 |
| **快捷键与快捷操作** | 进度条换图按钮 + 5 个全局快捷键 | **Web 化改造**：Hero/全屏悬浮控制条 + 全站无冲突键盘快捷键（`Space` / `←` / `→` / `L` / `F` / `B` / `A` / `S` / `1-5` / `0` / `/` / `Esc`） | P1 | 前端运行时 |
| **时段情景规则** | 原歌曲/歌手/专辑绑定 + 歌曲时间轴 | **Web 语义重塑（P2）**：支持按本地时段（白天/傍晚/深夜）自动切换轮播合集与视觉预设 | P2 | 本地/全站默认 |
| **桌面/音乐宿主专属** | Steam/WE 扫描、`Scene`/`Web` 隔离 iframe、`weProperties`、本地目录 Watch Folder、磁盘失效重定位、Folia 歌曲绑定与歌词时钟、视频跟歌进度 | **明确划为非目标（不迁移）**：Web 浏览器无权限扫描本地 Steam/磁盘且无音乐播放器宿主；R2 资产更新仍由离线 `build-catalog.py` 完成（P3 可选评估纯前端拖入临时试播与需显式授权的浏览器音频频谱） | 非目标 | — |

---

## 2. 关键架构决策（ADR）

| 编号 | 决策 | 理由与代价 |
| --- | --- | --- |
| **ADR-01** | **双层状态合并模型（D1 全站策展层 + 浏览器本地覆盖层）** | 站点是公开画廊，但仅站点拥有者有本机 Wrangler 管理员凭据。双层合并让管理员维护权威默认态（D1），访客零登录即可使用拉黑、收藏、自建合集与个人轮播（`localStorage`）。**合并规则**：黑名单取并集（`adminBlacklist ∪ localBlacklist`）；元数据与轮播设置按 `localOverride > adminD1 > builtinDefault` 逐项覆盖，提供「恢复站点默认」按钮。 |
| **ADR-02** | **评分隐私策略可配置（默认延续 `order-only`）** | 现网策略明确要求访客只看到“评分优先”的排序结果，不暴露原始星级。为兼顾迁移后的“按星级筛选 / 智能合集最低星级 / 星级角标”，在 `site_settings` 中增加 `publicRatingVisibility` 策略位：`order-only`（默认，访客仅得排序顺序，星级筛选与角标仅管理员可见）、`tier-only`（访客可见 `≥3星 / ≥4星 / 5星` 筛选桶，不暴露精确逐条明细）或 `exact`（全站公开星级）。管理员态始终拥有完整读写权限。 |
| **ADR-03** | **保持零构建原生 ES Modules 架构，拆分 `dist/js/` 模块** | 现有站点无 npm 打包链路，直接由 Workers Assets 托管 `dist/`，部署简单且可复现。随着功能扩展，`dist/gallery.js`（602 行）若继续堆砌将难以维护；将其按职责拆分为原生 ESM 模块（`dist/js/*.mjs`），前端用 `<script type="module">` 直接加载，纯函数逻辑可直接由 Node 内置 `node --test` 运行，无需引入 Vite/Webpack。 |
| **ADR-04** | **R2 公网轮播采用分级画质与四重智能暂停** | R2 原片 `wallpapers/*.mp4` 单文件约 5–20 MB，而 `previews/*.mp4` 仅几十到几百 KB。如果首页 Hero 自动播原片，将迅速放大 R2/用户流量与首屏卡顿。因此 Hero 默认选用 `smart` 画质（小窗用 `preview-video`，进入全屏或手动切高清才拉 `wallpaper` 原片），并在页面后台、Hero 滚出视口、打开详情弹窗、开启省流/减动效时自动暂停媒体与动画循环。 |
| **ADR-05** | **`build-catalog.py` 离线预计算视觉特征** | 浏览器运行时对 R2 图片抽色/测亮容易受跨域 CORS 头配置影响且消耗首屏 CPU。由于所有壁纸的 WebP 缩略图本就由 `scripts/build-catalog.py` 通过 Pillow 生成，构建期顺带计算 `width`、`height`、`luma`（感知亮度 0–1）、`hue`（饱和加权主色相 0–359 或 `null`）、`palette`（3–5 主色 hex）写入 `catalog.js`，体积增幅极小（257 条约 +15 KB），前端可 0ms 完成自动亮度补偿、色系轮播和主题取色。 |
| **ADR-06** | **区分 L1 软拉黑与 L2 彻底隐藏的边界** | `dist/catalog.js` 目前是公开静态文件。若仅靠前端依据 D1 黑名单过滤（L1 软拉黑），普通访客完全看不到被拉黑壁纸且轮播绝不抽中，但直接抓取 `catalog.js` 仍可见原始编号。因此设计明确：**L1 软拉黑**由 D1 实时生效，支持随时恢复；若管理员希望连静态清单也彻底不暴露某条壁纸（**L2 彻底隐藏**），由 Worker 接管 `/api/catalog`（对匿名访客直接剔除管理员拉黑条目，仅管理员返回全量）或在本地 `build-catalog.py` 支持 `--exclude-file` 导出。推荐采用 **Worker 拦截 `/catalog.js`（或前端改拉 `/api/catalog`）** 兼顾实时性与隐私安全。 |
| **ADR-07** | **统一引导接口 `/api/gallery-state` 避免首屏请求瀑布** | 新增黑名单、合集、元数据、预设、轮播默认配置后，若拆成 6 个独立 GET 请求会显著拖慢首屏。提供单一聚合读接口 `GET /api/gallery-state`（与管理员 `GET /api/admin/state`），同时保留旧 `GET /api/gallery-order` 与 `GET /api/admin/ratings` 路由确保平滑过渡与零破坏升级。 |

---

## 3. 专题设计：首页轮播舞台与轮播设置系统

首页轮播是本次升级的核心亮点，也是承接 `folia-wallpaper-enhanced` 轮换调度、画面调色、转场特效、氛围粒子与着色器的主舞台。

### 3.1 舞台形态与交互布局

首页轮播支持 **两种主形态**（加一种可选背景延伸），共用同一套 `CarouselController` 与 `StageRenderer` 实例，切换形态不中断当前视频播放进度与轮播倒计时：

#### 形态一：首页顶部 Hero 轮播舞台（默认态）

升级现有 `<section class="hero">`，在保留品牌视觉辨识度的同时，让它真正“活”起来：

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ [顶部导航]  壁纸档案                 浏览壁纸  |  收藏  |  已拉黑(3)  | ⚙ 轮播设置 │
└──────────────────────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────────────────────┐
│  [舞台渲染层: 视频/静图/GLSL + 调色 + 视差 + 氛围粒子]       [🔒][♥][⊘][⛶][⚙] │
│                                                                              │
│  ─── 高分精选 · 洗牌袋                                                        │
│  桌面壁纸画廊                                                                │
│  当前：蓝色星环 · 动漫蓝调 · 动态（预览画质）                                  │
│                                                                              │
│  [ ◀ 上一张 ] [ ❚❚ 暂停 ] [ ▶ 下一张 ] [ 打开详情 ] [ ⛶ 全屏放映 ]            │
│                                                                              │
│  ┌─ 胶片队列预览（可折叠）────────────────────────────────────────────────┐    │
│  │ [历史]  [▶ 当前高亮]  [下一张(已预加载)]  [候选3]  [候选4]  [编辑队列…] │    │
│  └───────────────────────────────────────────────────────────────────────┘    │
│  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░░░░░░░░░░  距下次切换 18s (轮播进度条)      │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **左上角命中徽章**：动态显示真实选中原因（如 `高分精选 · 洗牌袋`、`合集：动漫蓝调`、`智能合集：★4+ 动态`、`已锁定`、`自定义队列 2/12`、`手动指定`），复刻 `folia-wallpaper-enhanced` 的“可解释调度”。
- **右上角快捷工具胶囊**：`锁定/解锁`、`收藏`、`拉黑并跳过`（带 5 秒撤销 Toast）、`画质切换（预览/高清）`、`全屏放映`、`轮播设置`。
- **底部轮播进度细条**：按当前触发方式展示倒计时进度（固定间隔/静图停留）或视频剩余循环次数（如 `第 1/2 遍`）；鼠标悬停 Hero 且开启 `pauseOnHover` 时进度条平滑暂停并高亮微提示。
- **可折叠胶片队列条**：默认收起保持界面克制，点击展开后显示「上一张 ← 当前 → 即将播放（接下来 6 张）」，支持直接点击跳转；当片单源为「自定义队列」时支持上移/下移/移除条目。

#### 形态二：全屏沉浸放映模式（Fullscreen / Ambient Cinema）

点击「全屏放映」（或快捷键 `F11`/按钮进入）后，舞台无缝扩展至全屏（优先原生 Fullscreen API，不支持时降级 `position: fixed; inset: 0; z-index: 100`）：

- **自动隐匿控制条**：鼠标或键盘静止 3 秒后，顶部状态栏与底部控制条淡出，进入纯享壁纸/屏保模式；移动鼠标或按键瞬间唤醒。
- **可选极简时钟与铭牌覆层**：开关控制显示 `HH:MM`、日期与当前壁纸名称（可选位置：`左下` / `居中` / `右上`），并自动联动**文字区局部压暗遮罩 + 自动亮度可读性补偿**，确保明亮壁纸下文字依然锐利。
- **全屏画质自动升档**：在 `smart` 画质策略下，进入全屏自动从 `preview-video` 无缝升级为 R2 `wallpaper` 原片 MP4（加载失败回退预览/静图）；退出全屏恢复省流策略。
- **实时边调边看**：全屏状态下点击 `⚙ 轮播设置`（或按 `S`），从右侧滑出半透明毛玻璃设置抽屉，实时拖动模糊/压暗/色温/颗粒/粒子/焦点滑块即可所见即所得地预览画面变化。

#### 可选形态三：整页微氛围底图延伸（默认关闭）

在设置中提供可选开关「延伸当前轮播氛围至整页背景」：仅将当前轮播壁纸的轻量低清缩略图/主色渐变以 `blur(48px) opacity(0.18)` 铺在 `body` 底层，不额外解码视频，零显著性能损耗。

### 3.2 首页轮播设置面板（Carousel Settings Drawer）

抽屉宽度桌面端 `400px`（右侧滑出，不遮挡主要画面），移动端 `100%` 宽（底部半屏/全屏抽屉）。所有修改**即时生效并防抖持久化**（本地覆盖默认即时落 `localStorage`；管理员可显式点击「保存为全站默认」同步至 D1）。

面板借鉴 `folia-wallpaper-enhanced` 成熟的 5 页签卡片结构，按使用频率组织：

#### 页签 1：当前播放与单张精调

| 模块 | 控件与交互 |
| --- | --- |
| 当前状态卡 | 当前壁纸缩略图、标题、主题、媒体类型、当前画质（`原片 MP4` / `预览 MP4` / `静态原图` / `WebGL 着色器`）、**命中原因**、历史位置（如 `历史第 5 条`） |
| 快捷控制行 | `上一张`、`暂停/继续`、`下一张`、`锁定/解锁`、`收藏`、`拉黑并跳过`、`打开详情` |
| 单张构图精调（仅影响当前壁纸，支持一键恢复默认） | 适配模式（`铺满裁剪 cover` / `完整显示 contain` / `竖图模糊填充 blur-fill`）、焦点 `X`（0–100%）、焦点 `Y`（0–100%，解决 Hero 裁剪切头问题）、独立压暗偏移（`-50% ~ +60%`）、视频独立倍速（`0.25x ~ 2.0x`） |
| 单张元信息（管理员可存 D1，访客可存本地） | 自定义标题输入、1–5 星评分条、自定义标签输入（逗号/空格分隔）、一键加入手动合集 / 加入自定义轮播队列 |

#### 页签 2：轮播片单与规则（首页轮播核心配置）

| 分组 | 配置项 | 可选值与默认推荐 |
| --- | --- | --- |
| **播放模式** | `carousel.mode` | `rotate`（自动轮播，默认）/ `fixed`（固定单张）/ `off`（关闭轮播，静态展示精选图） |
| **固定单张 ID** | `carousel.fixedWallpaperId` | 仅 `fixed` 模式生效；提供「使用当前壁纸」快捷按钮 |
| **片单来源** | `carousel.sourceType` + `sourceId` | `featured-top`（高分优先池，默认 Top 30 或 ≥4 星）/ `collection`（指定手动合集）/ `smart-collection`（指定智能合集）/ `favorites`（我的收藏）/ `theme`（指定 4 主题之一）/ `custom-queue`（自定义有序片单）/ `all`（全库可用项） |
| **自定义片单管理** | `carousel.customQueueIds` | 当选 `custom-queue` 时展开：显示有序缩略图清单，支持拖拽/上下按钮调序、删除、「从当前画廊筛选结果导入」、「清空」 |
| **媒体形态** | `carousel.mediaMode` | `auto`（动态优先，无视频回退静图，默认）/ `video-only`（仅动态）/ `image-only`（仅静态）/ `mixed-shader`（含 GLSL 着色器混播） |
| **画质与带宽** | `carousel.mediaQuality` | `smart`（默认：Hero 用 `preview-video`，全屏用 `wallpaper` 原片，弱网降静图）/ `hd`（始终原片/原图）/ `lite`（仅静图/WebP，不拉取 MP4） |
| **随机与排序策略** | `carousel.strategy` | `shuffle-bag`（洗牌袋，整轮不重复，默认）/ `weighted-rating`（按管理员评分加权随机）/ `color-match`（色系平滑接力或匹配选定目标色相）/ `deterministic`（确定性随机：支持「每日固定序列」或自定义种子）/ `sequential`（顺序轮播） |
| **色系匹配锚点** | `carousel.colorMatchMode` + `targetHue` | 仅 `color-match` 策略展示：`smooth-chain`（跟随上一张色相平滑游走，默认）/ `fixed-hue`（锁定色轮指定色相 0–359°） |
| **轮换触发方式** | `carousel.trigger` | `interval`（固定间隔，默认）/ `media`（视频播完 N 遍 + 静图停留时长）/ `hour`（每小时）/ `manual`（仅手动切换） |
| **触发参数** | `intervalValue` + `intervalUnit`<br>`videoPlayCount`<br>`imageDurationValue` + `imageDurationUnit` | 固定间隔：数值（1–1440）+ 单位（`秒 / 分钟`），默认 **30 秒**<br>视频次数：`1–20` 遍，默认 `2` 遍<br>静图停留：数值 + 单位（`秒 / 分钟`），默认 `20 秒` |
| **智能暂停与预加载** | `pauseOnHover`<br>`pauseWhenOffscreen`<br>`pauseWhenHidden`<br>`preloadNext` | 悬停 Hero 暂停倒计时（默认开）<br>滚出可视区暂停视频与计时（默认开）<br>标签页切后台暂停（默认开）<br>提前 4 秒预加载下一张（默认开） |
| **舞台辅助 UI** | `showProgressBar`<br>`showFilmstrip`<br>`cinemaClock` + `cinemaClockPos`<br>`extendPageBackdrop` | 底部轮播进度条（默认开）<br>默认展开胶片队列条（默认关）<br>全屏模式极简时钟与位置（默认开 · 左下）<br>整页微氛围背景延伸（默认关） |
| **双层同步动作** | 访客 / 管理员栏 | 访客显示「恢复站点默认配置」；管理员额外显示「**保存为全站默认轮播设置（写入 D1）**」与「当前配置与全站默认差异提示」 |

#### 页签 3：画面、转场与预设

| 分组卡片 | 参数项 | 范围与默认值 |
| --- | --- | --- |
| **画面与调色** | 全局适配 `fit` | `cover`（默认）/ `contain` / `blur-fill` |
| | 模糊度 `blurPx` | `0–40 px`（默认 `0`） |
| | 全局压暗 `dim` | `0–90%`（默认 `20%`） |
| | 文案/时钟区局部压暗 `textBandDim` + `textBandPos` | `0–80%`（默认 `35%`）· 位置 `left`（适配 Hero 左侧文案）/ `center` / `bottom` |
| | 暗角 `vignette` | `0–100%`（默认 `25%`） |
| | 饱和度 `saturation` | `0–200%`（默认 `100%`） |
| | 对比度 `contrast` | `50–180%`（默认 `100%`） |
| | 冷暖色温 `temperature` | `-100 ~ +100`（默认 `0`） |
| | 胶片颗粒 `filmGrain` | `0–100%`（默认 `0`） |
| **动态与氛围特效** | 切图转场 `transition` + `transitionMs` | `fade`（默认）/ `zoom-fade` / `blur-fade` / `slide-up` / `none`；时长 `200–800 ms`（默认 `360 ms`） |
| | 前景氛围粒子 `atmosphere` | `none`（默认）/ `snow`（微雪缓落）/ `rain`（细雨斜织）/ `dust`（浮尘星光） |
| | 鼠标微视差 `parallaxStrength` | `0–100`（默认 `0`，带自动过扫描防黑边） |
| | 静态图运镜 `kenBurns` | 开关（默认关；开启后静图 1.0→1.07 缓慢推拉平移） |
| **场景视觉预设** | 内置预设 + 自定义预设 | 内置 4 套：**默认通透**、**暗夜影院**（压暗 38% + 暗角 45% + 缩放溶解）、**雨夜蓝调**（冷色温 -24 + 细雨粒子 + 模糊溶解）、**胶片暖雾**（暖色温 +22 + 颗粒 28% + Ken Burns）。支持输入名称一键保存当前整套调色与特效、点击套用、删除；管理员可标记为「全站公开预设」 |

#### 页签 4：智能、性能与主题联动

- **渲染帧率上限 (`fpsLimit`)**：`15 FPS（省电）` / `30 FPS（推荐，默认）` / `60 FPS（流畅）`，统一节流 Canvas 粒子、WebGL 着色器、视差阻尼与 Ken Burns 更新。
- **自动亮度可读性补偿 (`autoReadability`)**：默认开启。读取当前壁纸 `luma`（优先构建期预计算，缺失则 32×32 离屏采样），当 `luma > 0.32` 时自动叠加 `min(55, (luma - 0.32) * 80)%` 的文案区压暗补偿，保证浅色壁纸下文字可读性。
- **深夜时段柔和压暗 (`nightSoftDim`)**：默认关闭。开启后 19:00–07:00 柔和压暗 `+8%`，22:00–06:00 压暗 `+18%`。
- **站点主题色联动 (`themeFollow`)**：`off`（默认暗紫 `#c9c4ff`）/ `wallpaper`（从当前轮播壁纸 `palette` 中挑选高饱和主色，经 HSL 亮度钳位确保对 `#101116` 底色对比度 ≥ 4.5:1 后写入 `--accent` / `--accent-strong` CSS 变量，关闭立即还原）。
- **时段情景规则（P2）**：可选启用白天（07:00–19:00）与夜间（19:00–07:00）分别绑定不同的轮播片单与场景视觉预设。

#### 页签 5：GLSL 着色器、导入导出与诊断

- **GLSL 着色器管理**：展示 3 套内置着色器（`极光流影 · Aurora`、`声波星云 · Nebula`、`霓虹海浪 · Neon Ocean`）及用户/管理员自定义着色器，支持立即在 Hero 试播、新建/编辑 GLSL 片段代码（内置语法编译测试与错误行回显）、删除。
- **配置导出与导入**：
  - 导出脱敏 JSON（格式 `wallpaper-gallery-config`，含个人/管理员预设、合集、智能合集、标签、黑名单、单张精调、轮播设置、自定义着色器，绝不包含任何管理员 Cookie 或凭据）。
  - 导入支持「合并导入」与「覆盖导入」，并**内置兼容转换器识别 `folia-wallpaper-enhanced-config`（schemaVersion 2/3）**：自动提取其中的 `presets`、`customShaders`、`smartCollections`（过滤本地/WE 特有条件）与视觉参数，实现两套项目间的平滑迁移！
- **运行诊断**：展示当前轮播状态机状态、活跃媒体 URL 类型（预览/原片/着色器）、降级日志（最近 20 条）、壁纸库统计（总计/可见/全站黑名单/本地黑名单/着色器）、`localStorage` 已用字节数、D1 同步修订号 `revision`、浏览器能力（WebGL / Fullscreen / SaveData / ReducedMotion）及「重置本地偏好」按钮。

### 3.3 渲染图层栈与状态机

#### 图层栈（从底到顶）

```text
z-6  Hero 文案 / 快捷控制条 / 胶片队列 / 全屏时钟与浮层（独立可交互层）
z-5  前景氛围粒子 Canvas（snow / rain / dust，pointer-events: none）
z-4  暗角遮罩 + 文案/时钟区局部渐变遮罩（vignette + textBandOverlay）
z-3  胶片颗粒 + 色温混合层 + 全局压暗层（grain + temp + dim，含自动亮度与深夜补偿）
z-2  双缓冲舞台容器 Stage（CSS filter: blur/saturate/contrast + transform: 视差/过扫描/KenBurns）
       ├── 新层 Layer B（就绪后触发 5 种转场之一淡入）
       └── 旧层 Layer A（转场结束后立即 releaseVideo / WebGL loseContext 并移出 DOM）
z-1  安全兜底底色（#101a31 / featured.webp 静态首帧）
```

#### 轮播渲染状态机

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Loading: "init / select"
  Loading --> Active: "media ready"
  Loading --> Fallback: "timeout or decode error"
  Loading --> Idle: "abort / dispose"
  Active --> Paused: "user pause / hidden / offscreen / viewer open"
  Paused --> Active: "resume and visible"
  Active --> Switching: "timer / video ended / manual next"
  Paused --> Switching: "manual next or prev"
  Switching --> Active: "new ready -> crossfade -> dispose old"
  Switching --> Paused: "new ready while paused"
  Switching --> Active: "new failed -> fallback or skip, keep old"
  Fallback --> Switching: "next candidate"
  Fallback --> Idle: "mode off"
```

#### 并发防竞态与降级链

- **Generation Token + AbortController**：每次触发切换递增 `generation`，旧加载流程一旦检测到 `token !== generation` 或 `signal.aborted`，必须立即释放已创建的 `<video>`（`pause(); removeAttribute('src'); load(); remove()`）或 WebGL 上下文，绝不覆盖新结果。
- **单槽位预加载**：距离定时切换前 4 秒（或视频最后 1 遍过半时），预先向调度器 `peekNext()` 拿到候选 ID 并预加载海报/元数据（`preload="metadata"`，若为 `preview-video` 则轻量缓冲）；任何筛选、黑名单、策略变化立即作废预加载槽。
- **多层降级链**：
  1. `wallpaper`（高清原片 MP4）超时（10s）或解码失败 → 降级 `preview-video`（轻量化 MP4）
  2. `preview-video` 失败 → 降级静态 `image`（R2 原图）
  3. 静态 `image` 失败 → 降级 `cover`（同源 WebP 缩略图）
  4. `shader` WebGL 编译/上下文丢失 → 降级同源 `assets/featured.webp` 静态底图并记录诊断错误
  5. 当前若已有正常画面且新目标全链路失败 → **保留旧画面不黑屏**，记录单次失败并自动尝试池中下一张（连续失败超过 3 张进入静态安全兜底，防止死循环）。

---

## 4. 拉黑、合集、画廊增强与批量管理设计

### 4.1 双层拉黑（Blacklist）完整体验

1. **四处快捷入口**：
   - 预览卡片右上角/底部悬浮操作组：「拉黑」（图标按钮，避免日常浏览过于刺眼，hover/聚焦清晰显示）
   - 详情弹窗 `<dialog>` 工具栏：「拉黑并下一张」（或快捷键 `B`）
   - 首页 Hero 轮播快捷条 / 全屏控制条：「拉黑并跳过」
   - 多选批量模式操作条：「批量拉黑」
2. **防误触与可逆性**：
   - 点击拉黑无需烦人确认弹窗，立即从当前列表/轮播无缝移除并切到下一张，同时在右下角弹出 5 秒状态条：`已拉黑「xxx」 — [撤销]`。
   - **数据无损**：拉黑不会删除该壁纸的已有评分、收藏、标签或合集成员关系；移出黑名单后一切原样恢复。
3. **管理员全站拉黑 vs 访客本地拉黑**：
   - 未登录访客执行拉黑 → 写入 `localBlacklist`（仅本浏览器生效）。
   - 管理员登录态执行拉黑 → 默认写入 D1 `wallpaper_blacklist`（全站生效，所有访客不可见、不进入默认轮播），同时操作提示明确写明「已全站拉黑」；在设置/黑名单视图可清晰区分「全站黑名单 (D1)」与「本地黑名单」两栏并支持逐条或批量恢复。
4. **「已拉黑 (N)」专属视图**：
   - 顶部筛选栏提供 `已拉黑 (N)` 切换按钮（借鉴 `folia-wallpaper-enhanced`）。进入后只展示被拉黑的壁纸，每张卡片直接提供「恢复」主按钮；进入多选模式时底部「批量拉黑」自动切换为「批量移出黑名单」。
   - 当全站某筛选条件因全被拉黑而结果为空时，空状态区主动提示「另有 N 张壁纸位于黑名单中」并提供一键跳转查看入口（吸取 `folia-wallpaper-enhanced` v0.7.2 经验）。

### 4.2 手动合集与智能合集

- **手动合集 (`Collection`)**：
  - 支持命名、可选简介、有序壁纸 ID 列表；管理员创建的公开合集带「官方」角标，所有访客均可浏览和用作首页轮播池；访客可在本地自由创建/编辑个人合集，或将官方合集「复制为本地合集」二次编辑。
  - 在画廊筛选栏选中某个手动合集时：卡片直接显示「移出」快捷按钮，多选条显示「从当前合集移出」，并新增「**设为首页轮播片单**」一键按钮。
- **智能合集 (`SmartCollection`)**：
  - 规则组合（全部条件取逻辑与，自动排除黑名单）：
    - `themes: string[]`（主题多选：动漫蓝调/动漫合集/暗色系/眼眸，留空不限）
    - `mediaTypes: Array<'video' | 'image' | 'shader'>`（类型多选，留空不限）
    - `tags: string[]`（必须同时包含的自定义标签）
    - `query: string`（标题/编号/标签关键词）
    - `onlyFavorites: boolean`（仅收藏）
    - `minRating: 0 | 3 | 4 | 5`（最低星级；当访客侧评分不可见时，管理员创建的公开智能合集仍可由 Worker 服务端求值下发命中 ID 列表，或按 `ADR-02` 策略处理）
    - `huePreset?: 'any' | 'cool' | 'warm' | 'blue' | 'purple' | 'dark'`（色系/明暗快捷筛选，利用构建期预计算的 `hue` 与 `luma`！）
  - 内置 3 个开箱即用的只读推荐智能合集：`✦ 高分精选`（评分优先 Top 30）、`✦ 深夜护眼`（`luma <= 0.35`）、`✦ 蓝色星河`（冷蓝紫主色相 `190°–275°`）。

### 4.3 画廊工具栏、矩阵分页与多选批量管理

1. **工具栏升级**（保留桌面清爽与移动端折行适配）：
   - 第一行：主题芯片（`全部`、`动漫蓝调`、`动漫合集`、`暗色系`、`眼眸`）+ 搜索框（`/` 聚焦，支持搜索标题、自定义标签、主题、编号）。
   - 第二行：合集下拉（`全部合集` / `📁 手动合集 (N)` / `✦ 智能合集 (N)`）、媒体类型（`全部` / `动态壁纸` / `静态壁纸` / `GLSL 着色器`）、星级筛选（按权限显示：`全部星级` / `★3+` / `★4+` / `仅 ★5` / `未评分`）、排序（`评分优先` / `精选排序` / `编号降序` / `编号升序` / `色相顺序`）、快捷开关（`仅收藏`、`已拉黑 (N)`、`多选`）。
2. **响应式整行矩阵分页（支持切回加载更多）**：
   - 迁移 `folia-wallpaper-enhanced` 的整行对齐算法：利用 `ResizeObserver` 监听 `.wall-grid` 实际列数 `gridCols`（桌面 4 列 / 中屏 3 列 / 移动 2 列，或宽屏自适应），提供 `4 / 6 / 8 / 10 行/页` 下拉选择器（动态显示 `16/24/32/40 张/页`），保证每页都是完整矩阵不留残缺尾行。
   - 同时保留「加载更多」模式作为可选偏好（`paginationMode: 'matrix' | 'load-more'`），默认采用矩阵整行分页并记住用户选择。
3. **多选批量模式（Batch Mode）**：
   - 点击「多选」后在工具栏下方展开粘性批量操作栏：
     - 计数与选择：`已选 M / N 项`、`全选本页`、`全选当前筛选`、`清空选择`
     - 归类动作：选择已有手动合集或 `+ 新建合集…`（内联输入框，回车创建并加入）、`从当前合集移出`（查看合集时出现）
     - 标签动作：输入框（逗号/空格分隔）+ `批量打标签`
     - 轮播动作：`批量加入首页轮播队列`
     - 评分动作（管理员专属）：`批量设为 1–5 星` / `批量清除评分`
     - 黑名单动作：`批量拉黑`（在已拉黑视图切换为 `批量移出黑名单`）
4. **卡片与详情弹窗增强**：
   - 卡片角标：左上角媒体类型，右上角星级角标（管理员态或按公开策略显示 `★5`）+ `轮播中` 紫光角标 + 多选复选框。
   - 卡片底部：保留管理员 1–5 星直接快评与清除条（沿用刚上线的快捷交互，不回退体验！），新增悬停/紧凑快捷按钮：`设为首页背景`、`收藏`、`拉黑`。
   - 详情弹窗 `<dialog>`：保留动态/静态切换、原文件直链与管理员评分；新增单张精调折叠区（焦点预览、标签编辑、标题重命名）、`设为首页轮播当前`、`拉黑并下一张`、`收藏` 按钮，并支持键盘快捷键 `1–5` 评分、`0` 清星、`F` 收藏、`B` 拉黑并下一张、`←/→` 上下一组。

---

## 5. 技术架构与代码目录规划

### 5.1 系统逻辑架构

```mermaid
flowchart TD
  subgraph LocalBuild["本地构建与管理脚本 (Windows)"]
    SRC["本地壁纸镜像 E:/media/hao_wallpaper_export"] --> BUILD["scripts/build-catalog.py"]
    BUILD --> THUMBS["dist/assets/thumbs/*.webp"]
    BUILD --> CAT["dist/catalog.js (含 w/h/luma/hue/palette)"]
    ADMINCMD["wallpaper-admin.cmd / scripts/admin-login.py"] -->|"Wrangler D1 一次性票据"| D1
  end

  subgraph Edge["Cloudflare Edge (wallpaper.submergepsc.asia)"]
    WORKER["worker/index.mjs + worker/handlers/*"]
    ASSETS["Workers Static Assets (./dist)"]
    D1[("Cloudflare D1 WALLPAPER_DB")]
    R2[("Cloudflare R2 r2.submergepsc.asia")]
    WORKER <--> D1
    WORKER --> ASSETS
  end

  subgraph Browser["浏览器 SPA (零构建原生 ESM)"]
    STORE["StateStore (D1策展层 + localStorage本地层合并)"]
    SCHED["CarouselScheduler & Timer (洗牌/加权/色系/历史)"]
    STAGE["StageRenderer (双缓冲视频/静图/GLSL + 调色 + 粒子 + 视差)"]
    DRAWER["CarouselSettingsDrawer (5页签设置抽屉)"]
    GALLERY["GalleryView (多条件筛选 + 矩阵分页 + 批量操作)"]
    VIEWER["ViewerDialog (原片预览 + 单张编辑 + 快捷键)"]
    STORE --> SCHED
    STORE --> GALLERY
    STORE --> DRAWER
    STORE --> VIEWER
    SCHED --> STAGE
    DRAWER --> STAGE
    GALLERY --> VIEWER
  end

  Browser <-->|"/api/gallery-state & /api/admin/*"| WORKER
  STAGE -->|"preview-video / wallpaper / image"| R2
  VIEWER -->|"原片 / 原图"| R2
```

### 5.2 建议目录结构

```text
wallpaper-gallery/
├── wrangler.jsonc
├── README.md
├── docs/
│   └── DEVELOPMENT.md                   # 本开发设计文档
├── migrations/
│   ├── 0001_wallpaper_ratings.sql       # 现有迁移（严禁修改）
│   └── 0002_enhanced_curation.sql       # 新增：黑名单、元数据、合集、智能合集、预设、着色器、站点设置
├── scripts/
│   ├── admin-login.py                   # 现有无密登录脚本
│   └── build-catalog.py                 # 扩展：离线计算 width/height/luma/hue/palette
├── worker/
│   ├── index.mjs                        # Worker 入口与路由分发
│   ├── auth.mjs                         # 会话鉴权、ticket 核验、Origin 与请求体保护
│   ├── schema.mjs                       # 与前端共享/一致的输入白名单校验器
│   ├── catalog.mjs                      # 静态目录加载与按管理员黑名单裁剪（L2 选项）
│   └── handlers/
│       ├── public-state.mjs             # GET /api/gallery-order, GET /api/gallery-state
│       └── admin-curation.mjs           # /api/admin/* 评分、黑名单、元数据、合集、轮播默认、预设、着色器
├── dist/
│   ├── index.html                       # 语义化壳层 + Hero 舞台骨架 + 设置抽屉/弹窗模板
│   ├── style.css                        # 拆分或分节样式（Hero、抽屉、全屏模式、批量栏、矩阵网格）
│   ├── catalog.js                       # 构建产物
│   ├── gallery-order.mjs                # 兼容保留默认精选排序
│   ├── gallery.js                       # 轻量入口（引导加载 dist/js/app.mjs，保持 HTML 入口稳定）
│   └── js/
│       ├── shared/
│       │   ├── schema.mjs               # 纯函数：数据清洗、智能合集求值、配置导入导出与 Folia 兼容转换
│       │   ├── scheduler.mjs            # 纯函数：洗牌袋/评分加权/色系/确定性/顺序调度 + 历史栈
│       │   ├── rotation-timer.mjs       # 纯函数：定时/媒体次数/每小时触发 + 四重暂停累计
│       │   └── visual-profile.mjs       # 纯函数：亮度补偿、深夜压暗、环形色相距离、WCAG 主题色钳位
│       ├── state/
│       │   ├── api-client.mjs           # /api/gallery-state 与 /api/admin/* 通信封装
│       │   ├── local-store.mjs          # localStorage schema v1 读写、旧 favorites 迁移、跨标签同步
│       │   └── store.mjs                # 双层状态合并器、乐观更新、撤销栈与事件派发
│       ├── carousel/
│       │   ├── stage-renderer.mjs       # 双缓冲图层栈、5 种转场、单张精调、调色、视差、Ken Burns
│       │   ├── atmosphere-layer.mjs     # Canvas 2D 氛围粒子（雪/雨/浮尘）
│       │   ├── shader-renderer.mjs      # WebGL 内置 3 套 + 自定义 GLSL 渲染器
│       │   ├── theme-follow.mjs         # 站点 CSS 变量主题色动态联动与还原
│       │   └── carousel-controller.mjs  # 衔接调度器、计时器、预加载、全屏放映与 Hero 控制栏
│       ├── gallery/
│       │   ├── filter-engine.mjs        # 多条件筛选、排序与色相排序
│       │   ├── batch-bar.mjs            # 多选批量操作条
│       │   └── gallery-view.mjs         # 卡片渲染、矩阵整行分页、悬停预播、卡片快评与拉黑
│       ├── ui/
│       │   ├── settings-drawer.mjs      # 5 页签首页轮播设置抽屉
│       │   ├── viewer-dialog.mjs        # 详情预览弹窗、单张编辑与快捷键
│       │   ├── toast.mjs                # 带撤销按钮的非阻塞状态提示
│       │   └── shortcuts.mjs            # 全局无冲突键盘快捷键路由
│       └── app.mjs                      # 应用组装与生命周期协调
└── tests/
    ├── unit/
    │   ├── schema.test.mjs              # 清洗、智能合集、Folia 配置导入转换测试
    │   ├── scheduler.test.mjs           # 调度优先级、洗牌袋、加权、色系、确定性、空池回退
    │   ├── rotation-timer.test.mjs      # 间隔、视频次数、四重暂停
    │   └── visual-profile.test.mjs      # 亮度补偿、深夜压暗、WCAG 对比度钳位
    └── worker/
        └── api-contract.test.mjs        # Worker 路由、鉴权拦截、黑名单过滤、批量写入契约测试
```

### 5.3 模块边界约定

| 模块 | 核心职责 | 禁止越界 |
| --- | --- | --- |
| `js/shared/*` | 纯函数算法，零 DOM / 零浏览器 API 依赖，可在 Node 与 Worker 复用 | 不访问 `window`、`document`、`localStorage`、`fetch` |
| `state/store.mjs` | 唯一状态真源，负责 D1 层与本地层合并、乐观更新与失败回滚 | 不直接操作 DOM 节点或媒体元素 |
| `carousel/stage-renderer.mjs` | 媒体挂载、双缓冲切换、滤镜/粒子/视差/着色器与资源彻底释放 | 不决定“下一张选谁”，不调用业务 API |
| `gallery/gallery-view.mjs` | 列表渲染、分页、多选交互与事件上报 | 不直接写入 `localStorage` 或绕过 `store` 发请求 |
| `worker/*` | 鉴权、输入白名单校验、D1 事务、脱敏输出 | 不返回敏感字段、不执行非参数化 SQL |

---

## 6. 数据模型、D1 迁移与 API 契约

### 6.1 Cloudflare D1 增量迁移（`migrations/0002_enhanced_curation.sql`）

严格保留 `0001_wallpaper_ratings.sql` 不动，新增迁移脚本：

```sql
-- 1. 全站黑名单（管理员维护，访客默认不可见且永不进入默认轮播）
CREATE TABLE wallpaper_blacklist (
  wallpaper_id TEXT PRIMARY KEY NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 2. 壁纸扩展元数据与单张默认精调（标题、自定义标签、构图焦点、独立压暗、倍速）
CREATE TABLE wallpaper_meta (
  wallpaper_id TEXT PRIMARY KEY NOT NULL,
  title TEXT,
  custom_tags_json TEXT NOT NULL DEFAULT '[]',
  fit TEXT CHECK (fit IS NULL OR fit IN ('cover', 'contain', 'blur-fill')),
  focus_x REAL CHECK (focus_x IS NULL OR (focus_x >= 0 AND focus_x <= 100)),
  focus_y REAL CHECK (focus_y IS NULL OR (focus_y >= 0 AND focus_y <= 100)),
  dim_offset REAL CHECK (dim_offset IS NULL OR (dim_offset >= -50 AND dim_offset <= 60)),
  speed REAL CHECK (speed IS NULL OR (speed >= 0.25 AND speed <= 2.0)),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 3. 手动合集（官方策展合集）
CREATE TABLE wallpaper_collections (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  wallpaper_ids_json TEXT NOT NULL DEFAULT '[]',
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 4. 智能合集（规则动态求值）
CREATE TABLE wallpaper_smart_collections (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  rules_json TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 5. 场景视觉预设
CREATE TABLE wallpaper_presets (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  config_json TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 6. 自定义 GLSL 着色器
CREATE TABLE wallpaper_custom_shaders (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  fragment_source TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 7. 站点级配置键值（首页默认轮播配置、公开隐私策略、全局修订号）
CREATE TABLE site_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

INSERT OR IGNORE INTO site_settings (key, value_json) VALUES
  ('state_revision', '1'),
  ('public_policy', '{"ratingVisibility":"order-only","catalogBlacklistFilter":true}');
```

> **设计要点**：
> - 每次管理员写操作在同一个 `db.batch()` 事务内同步递增 `site_settings.state_revision`，方便前端检测版本变化。
> - `wallpaper_ratings` 原表继续作为评分唯一权威表，零数据迁移风险。

### 6.2 离线构建清单扩展（`dist/catalog.js`）

`scripts/build-catalog.py` 在生成 WebP 缩略图时顺带输出每条壁纸的静态视觉特征，保持原有字段完全向后兼容：

```ts
interface CatalogEntryRaw {
  key: string;             // "anime_blue/17373333406600576"
  id: string;              // "17373333406600576"
  collection: string;      // "anime_blue" | "anime_serial" | "black" | "eyes"
  cover: string;           // "assets/thumbs/anime_blue/17373333406600576.webp"
  assets: Array<{
    path: string;
    kind: 'image' | 'wallpaper' | 'preview-image' | 'preview-video';
    bytes: number;
  }>;
  // 新增可选视觉特征（旧构建缺失时前端平滑降级）
  visual?: {
    w: number;             // 缩略图或原图宽度
    h: number;             // 高度
    luma: number;          // 0..1 感知亮度（保留 3 位小数）
    hue: number | null;    // 0..359 饱和加权主色相，灰阶为 null
    palette: string[];     // 最多 4 个主色 hex，如 ["#1a3560", "#5888e8"]
  };
}
```

### 6.3 核心契约与浏览器本地存储 Schema（`localStorage`）

统一键名：`wallpaper-archive:state:v1`。首次读取时若发现旧键 `wallpaper-archive:favorites`，自动无损合并进 `favorites` 并保留旧键不破坏回退。

```ts
interface LocalUserState {
  schemaVersion: 1;
  updatedAt: number;
  favorites: string[];                        // 个人收藏 wallpaperId[]
  localBlacklist: string[];                   // 个人本地黑名单 wallpaperId[]
  localCollections: ManualCollection[];       // 个人手动合集
  localSmartCollections: SmartCollection[];   // 个人智能合集
  localMeta: Record<string, {                 // 个人标题/标签覆盖
    title?: string;
    customTags?: string[];
  }>;
  localPerWallpaper: Record<string, PerWallpaperTuning>;
  localPresets: VisualPreset[];
  localShaders: CustomShader[];
  carouselOverride: Partial<CarouselConfig> | null; // null 表示完全跟随站点默认
  history: string[];                          // 最近轮播浏览历史（上限 200 条）
  galleryPrefs: {
    paginationMode: 'matrix' | 'load-more';
    rowsPerPage: 4 | 6 | 8 | 10;
    defaultMedia: 'all' | 'video' | 'image' | 'shader';
    defaultSort: 'rating' | 'featured' | 'desc' | 'asc' | 'hue';
    hoverPreview: boolean;
  };
}

interface PerWallpaperTuning {
  fit: 'cover' | 'contain' | 'blur-fill';
  focusX: number;         // 0..100
  focusY: number;         // 0..100
  dimOffset: number;      // -50..60
  speed: number;          // 0.25..2.0
}

interface SmartCollectionRules {
  themes: string[];
  mediaTypes: Array<'video' | 'image' | 'shader'>;
  tags: string[];
  query: string;
  onlyFavorites: boolean;
  minRating: 0 | 3 | 4 | 5;
  huePreset: 'any' | 'cool' | 'warm' | 'blue' | 'purple' | 'dark';
}

interface CarouselConfig {
  mode: 'rotate' | 'fixed' | 'off';
  fixedWallpaperId: string;
  sourceType: 'featured-top' | 'collection' | 'smart-collection' | 'favorites' | 'theme' | 'custom-queue' | 'all';
  sourceId: string;                 // 合集ID / 智能合集ID / 主题slug / topN 数值字符串
  customQueueIds: string[];
  mediaMode: 'auto' | 'video-only' | 'image-only' | 'mixed-shader';
  mediaQuality: 'smart' | 'hd' | 'lite';
  strategy: 'shuffle-bag' | 'weighted-rating' | 'color-match' | 'deterministic' | 'sequential';
  colorMatchMode: 'smooth-chain' | 'fixed-hue';
  targetHue: number;                // 0..359
  deterministicSeed: string;        // 'daily' 或自定义字符串
  trigger: 'interval' | 'media' | 'hour' | 'manual';
  intervalValue: number;            // 1..1440
  intervalUnit: 'seconds' | 'minutes';
  videoPlayCount: number;           // 1..20
  imageDurationValue: number;       // 1..1440
  imageDurationUnit: 'seconds' | 'minutes';
  pauseOnHover: boolean;
  pauseWhenOffscreen: boolean;
  pauseWhenHidden: boolean;
  preloadNext: boolean;
  showProgressBar: boolean;
  showFilmstrip: boolean;
  cinemaClock: boolean;
  cinemaClockPos: 'bottom-left' | 'center' | 'top-right';
  extendPageBackdrop: boolean;
  visual: VisualParams;
  smart: {
    fpsLimit: 15 | 30 | 60;
    autoReadability: boolean;
    nightSoftDim: boolean;
    themeFollow: 'off' | 'wallpaper';
  };
}

interface VisualParams {
  fit: 'cover' | 'contain' | 'blur-fill';
  blurPx: number;                   // 0..40
  dim: number;                      // 0..90
  textBandDim: number;              // 0..80
  textBandPos: 'left' | 'center' | 'bottom';
  vignette: number;                 // 0..100
  saturation: number;               // 0..200
  contrast: number;                 // 50..180
  temperature: number;              // -100..100
  filmGrain: number;                // 0..100
  transition: 'fade' | 'zoom-fade' | 'blur-fade' | 'slide-up' | 'none';
  transitionMs: number;             // 200..800
  atmosphere: 'none' | 'snow' | 'rain' | 'dust';
  parallaxStrength: number;         // 0..100
  kenBurns: boolean;
}
```

### 6.4 Worker REST API 契约

所有 `/api/*` 响应默认带 `Cache-Control: private, no-store` 与 `X-Content-Type-Options: nosniff`。除登录入口（仅允许 `http://127.0.0.1:<port>` Origin）外，所有 `/api/admin/*` 写接口均严格校验：
1. 有效 `__Host-wallpaper-admin` 会话 Cookie；
2. `Origin === url.origin`；
3. `Content-Type: application/json`；
4. 请求体体积上限（普通接口 ≤ 16 KB，批量/导入/着色器接口 ≤ 128 KB）。

| 方法与路径 | 权限 | 请求体 / 说明 | 返回体摘要 |
| --- | --- | --- | --- |
| `GET /api/gallery-order` | 公开（向后兼容） | 无 | `{ order: string[] }`（已自动剔除管理员黑名单项） |
| `GET /api/gallery-state` | 公开 | 无；单次首屏引导 | `{ revision, order, excludedIds?, publicPolicy, ratingTiers?, ratings?, meta, collections, smartCollections, presets, shaders, carouselDefault }`（按 `publicPolicy.ratingVisibility` 决定是否包含 `ratingTiers` 或 `ratings`；默认仅返回 `order`） |
| `GET /api/catalog`（L2 可选） | 公开/管理员 | 替代或由 Worker 拦截 `/catalog.js` | 访客获取已剔除管理员黑名单的目录；管理员获取完整目录 |
| `GET /api/admin/state` | 管理员 | 无（未登录返回 `{ admin: false }`） | `{ admin: true, revision, ratings, blacklist, meta, collections, smartCollections, presets, shaders, carouselDefault, publicPolicy, order }` |
| `GET /api/admin/ratings` | 管理员（兼容） | 无 | `{ admin: true, ratings }` 或 `{ admin: false }` |
| `POST /api/admin/login` | 本机票据 | `ticket=<64hex>` | `303` 跳转并种下 7 天 Cookie（沿用现有实现） |
| `POST /api/admin/logout` | 管理员 | 无 | `204` 并撤销 D1 会话与 Cookie（沿用现有实现） |
| `PUT /api/admin/ratings` | 管理员 | `{ id, score: 1..5 \| null }` | `{ admin: true, revision, ratings, order }` |
| `POST /api/admin/ratings/batch` | 管理员 | `{ ids: string[], score: 1..5 \| null }`（上限 500 条） | `{ admin: true, revision, updated, ratings, order }` |
| `PUT /api/admin/blacklist` | 管理员 | `{ id, blacklisted: boolean, reason?: string }` | `{ admin: true, revision, blacklist, order }` |
| `POST /api/admin/blacklist/batch` | 管理员 | `{ ids: string[], blacklisted: boolean }`（上限 500 条） | `{ admin: true, revision, updated, blacklist, order }` |
| `PUT /api/admin/meta` | 管理员 | `{ id, title?, customTags?, tuning?: PerWallpaperTuning \| null }` | `{ admin: true, revision, meta }` |
| `POST /api/admin/meta/batch` | 管理员 | `{ ids: string[], addTags?: string[], removeTags?: string[] }` | `{ admin: true, revision, updated, meta }` |
| `PUT /api/admin/collections` | 管理员 | `{ id?, name, description?, wallpaperIds, isPublic? }` | `{ admin: true, revision, collection, collections }` |
| `POST /api/admin/collections/:id/items` | 管理员 | `{ action: 'add' \| 'remove', ids: string[] }` | `{ admin: true, revision, collection, collections }` |
| `DELETE /api/admin/collections/:id` | 管理员 | 无 | `{ admin: true, revision, collections }` |
| `PUT /api/admin/smart-collections` | 管理员 | `{ id?, name, rules, isPublic? }` | `{ admin: true, revision, smartCollection, smartCollections }` |
| `DELETE /api/admin/smart-collections/:id` | 管理员 | 无 | `{ admin: true, revision, smartCollections }` |
| `PUT /api/admin/carousel-default` | 管理员 | `CarouselConfig`（白名单校验） | `{ admin: true, revision, carouselDefault }` |
| `PUT /api/admin/presets` | 管理员 | `{ id?, name, config, isPublic? }` | `{ admin: true, revision, preset, presets }` |
| `DELETE /api/admin/presets/:id` | 管理员 | 无 | `{ admin: true, revision, presets }` |
| `PUT /api/admin/shaders` | 管理员 | `{ id?, title, fragmentSource, isPublic? }`（源码 ≤ 16 KB） | `{ admin: true, revision, shader, shaders }` |
| `DELETE /api/admin/shaders/:id` | 管理员 | 无 | `{ admin: true, revision, shaders }` |
| `PUT /api/admin/policy` | 管理员 | `{ ratingVisibility, catalogBlacklistFilter }` | `{ admin: true, revision, publicPolicy }` |
| `POST /api/admin/import` | 管理员 | `{ mode: 'merge' \| 'replace', payload }` | `{ admin: true, revision, summary }` |

---

## 7. 核心调度、视觉与交互算法规范

### 7.1 首页轮播调度优先级（`dist/js/shared/scheduler.mjs`）

完整沿用并扩展 `folia-wallpaper-enhanced/mod/src/shared/scheduler.mjs` 的可解释纯函数设计：

1. **手动锁定 (`lockedId`)**：只要未被拉黑且存在可用媒体，始终保持锁定；若锁定壁纸刚被拉黑，自动解锁并提示。
2. **手动固定 / 临时指定 (`mode === 'fixed'` 或画廊点击「设为首页展示」)**：即时生效并入历史栈。
3. **当前轮播池解析 (`resolvePool`)**：
   - 先过滤：剔除 `effectiveBlacklist`（全站 ∪ 本地）与不满足 `carousel.mediaMode` 的壁纸。
   - 再按 `sourceType` 取子集：`featured-top`（取排序前 N 或 ≥4 星）、`collection`、`smart-collection`、`favorites`、`theme`、`custom-queue`、`all`。
   - 若指定池为空（例如全被拉黑或收藏为空），**优雅回退至全库可用项**，并在 `reason` 中标明 `fallback:all`；若全库也为空则回退 `featured.webp` 安全静态封面，绝不死循环。
4. **策略选图 (`pickFromPool`)**：
   - `shuffle-bag`：Fisher-Yates 洗牌袋，池成员变化时过滤失效项；新洗牌时避免袋顶等于当前 `avoidId` 防止连续重复。
   - `weighted-rating`：根据管理员评分（或访客可见的排序分位）分配权重：`5★ = 8`，`4★ = 5`，`3★ = 3`，`2★ = 1.5`，`1★ = 1`，`未评 = 2`（访客 `order-only` 模式下按 `order` 排名分段赋权：前 15% 权重 6、15–40% 权重 3.5、其余 1.5），在保持不连播同一张的前提下按权重抽样。
   - `color-match`：按 `circularHueDist(h1, h2) = min(|Δ|, 360 - |Δ|)` 选取距目标色相最近的 Top 4 候选（排除当前项），保证视觉色温平稳过渡。
   - `deterministic`：固定候选排序 + FNV-1a 哈希 `fnv1a(seed + '|' + poolKey + '|' + turn)`，`seed === 'daily'` 时取本地日期 `YYYY-MM-DD`。
   - `sequential`：严格按当前队列/评分顺序推进游标。
5. **导航历史栈**：保留最近 200 条非重复 ID，支持 `previous()` 与 `nextFromHistory()`，自动跳过后来被拉黑的条目。

### 7.2 轮换计时与四重暂停融合（`dist/js/shared/rotation-timer.mjs`）

将 `folia-wallpaper-enhanced/mod/src/client/rotation.mjs` 的时间累计器适配为 Web 暂停掩码：

```text
isPaused = userPaused
        || (pauseWhenHidden && document.hidden)
        || (pauseWhenOffscreen && !heroInViewport && !isFullscreen)
        || viewerDialogOpen
        || (pauseOnHover && pointerInHeroControls)
```

- 只有在 `!isPaused && mode === 'rotate' && trigger !== 'manual'` 时累计有效经过时间 `elapsed`；暂停期间不偷扣倒计时。
- `trigger === 'media'` 时：视频关闭原生 `loop`，监听 `ended` 事件累计播放次数，达到 `videoPlayCount` 触发下一张，未达到则从 `0` 重播；若当前为静态图或着色器，则按 `imageDurationValue/Unit` 定时切换。
- `prefers-reduced-motion: reduce` 生效时，默认将首次加载行为设为暂停自动轮播与关闭视差/Ken Burns/粒子（用户若主动点击播放或开启开关则尊重用户显式操作）。

### 7.3 色彩提取与 WCAG 主题色保护（`dist/js/shared/visual-profile.mjs`）

- **离线优先**：直接读取 `entry.visual.luma`、`entry.visual.hue`、`entry.visual.palette`。
- **在线兜底**：若旧清单缺少 `visual`，对同源 `entry.cover`（WebP 缩略图，无跨域风险！）使用 32×32 离屏 Canvas 计算并缓存于内存 Map。
- **主题色对比度钳位**：跟随壁纸取色应用到 `--accent` 时，将候选主色转 HSL，强制 lightness 落在 `[0.72, 0.86]`、saturation 落在 `[0.45, 0.85]`，验证相对暗底 `#101116` 的 WCAG 对比度 ≥ 4.5:1，失败则回退默认 `#c9c4ff`，确保按钮文字与焦点环始终清晰。

### 7.4 全局键盘快捷键路由

当焦点位于 `input / textarea / select / [contenteditable]` 时全部放行原生输入；`<dialog>` 打开时由弹窗接管；其余按如下路由生效：

| 快捷键 | 普通画廊页 | 详情弹窗 (`<dialog>`) | 全屏沉浸放映模式 |
| --- | --- | --- | --- |
| `/` | 聚焦搜索框（沿用） | — | — |
| `Space` | —（避免抢占页面滚动） | 播放/暂停视频（原生） | 暂停 / 继续轮播 |
| `←` / `→` | — | 上一组 / 下一组（沿用） | 上一张 / 下一张轮播 |
| `L` | — | — | 锁定 / 解锁当前壁纸 |
| `F` | — | 收藏 / 取消收藏 | 收藏 / 取消收藏 |
| `B` | — | 拉黑并切下一组 | 拉黑并跳过到下一张 |
| `A` | — | — | 循环切换氛围粒子（关→雪→雨→浮尘） |
| `S` | 打开 / 关闭轮播设置抽屉 | — | 打开 / 关闭轮播设置抽屉 |
| `1`–`5` / `0` | — | 管理员快捷打 1–5 星 / 清除 | 管理员快捷打 1–5 星 / 清除 |
| `Esc` | 关闭抽屉 / 退出多选模式 | 关闭弹窗（原生） | 优先关闭抽屉，再退出全屏 |

---

## 8. 性能、安全、隐私与无障碍规范

### 8.1 性能预算

| 指标 | 目标上限 | 保障措施 |
| --- | --- | --- |
| 首屏 LCP | 与现有静态版持平（无退化） | Hero 初始 HTML 保留 `assets/featured.webp` `fetchpriority="high"`；首屏同步渲染画廊，待 `/api/gallery-state` 返回后再无闪烁激活轮播视频 |
| 同时解码视频数 | 正常 ≤ 1，转场切换瞬间 ≤ 2；悬停预播开启时临时暂停 Hero 视频 | 单一媒体协调器严格释放旧 `<video>`（`pause + removeAttribute('src') + load`） |
| CPU / GPU 空闲占用 | 页面切后台 / Hero 滚出视口 / 打开弹窗时动画帧循环 0 唤醒 | 统一 `requestAnimationFrame` 调度器按 `fpsLimit`（15/30/60）节流，暂停时彻底取消 rAF |
| 筛选与智能合集计算 | 257 条 < 5 ms；10,000 条合成压测 p95 < 100 ms | 预归一化检索串 + `Set` 查表 + 搜索输入防抖 |
| 内存与上下文泄漏 | 连续切换 100 次壁纸（含视频与 GLSL）无活跃视频节点/WebGL 上下文增长 | `dispose()` 幂等清理 + `WEBGL_lose_context` 显式释放 |
| `localStorage` 体积 | 写入前校验序列化 ≤ 512 KB | 历史栈上限 200 条、自定义着色器单条 ≤ 16 KB、写失败平滑降级会话内存态并提示 |

### 8.2 安全与威胁模型

| 风险面 | 必须落实的防护 |
| --- | --- |
| **管理员写接口越权 / CSRF** | 全部 `/api/admin/*` 写接口校验 D1 未过期会话摘要 + `Origin === url.origin` + `Content-Type: application/json`；Cookie 保持 `__Host-` 前缀、`HttpOnly; Secure; SameSite=Strict` |
| **XSS（标题 / 标签 / 合集名 / 导入 JSON）** | 全前端严格使用 `textContent` 与 DOM API 构建节点，禁止任何 `innerHTML` 拼接用户输入或服务端文本；导入 JSON 经 `schema.mjs` 逐字段类型与长度清洗 |
| **恶意或死循环自定义 GLSL** | 片段源码长度上限 16 KB；编译前校验仅声明允许的 uniform，拒绝超大循环/异常编译；捕获 `webglcontextlost`，连续渲染耗时超阈值时自动暂停并回退静态图 |
| **D1 写入膨胀与非法数据** | SQLite `STRICT` + `CHECK` 约束；全部 SQL 使用参数化 `.bind()`；单次批量操作上限 500 条；全站合集 ≤ 50、智能合集 ≤ 30、预设 ≤ 30、自定义着色器 ≤ 20 |
| **隐私与静态清单暴露** | 按 `ADR-02` 默认仅向访客暴露排序结果不暴露评分；按 `ADR-06` 明确区分 L1 软拉黑与 L2 Worker 动态裁剪目录 |

### 8.3 无障碍与响应式适配

- 所有新增按钮、星级组、抽屉标签页、轮播控制条提供完整 `aria-label`、`aria-pressed`、`aria-expanded`、`role="tablist"` 与 `:focus-visible` 焦点环。
- 抽屉与弹窗打开/关闭正确恢复触发焦点；状态 Toast 与轮播切图提供 `role="status"`（切图自动播报采用 `aria-live="off"` 或节流避免高频打扰读屏器）。
- 移动端（`≤ 710px`）：轮播设置改为底部抽屉，支持左右滑动切换轮播壁纸；Hero 快捷操作折叠次要按钮防止拥挤；默认 `mediaQuality` 遵循 `navigator.connection?.saveData` 自动降级静图。

---

## 9. 分阶段开发路线与里程碑

阶段按依赖逐层推进，每个里程碑均可独立部署上线并完整回滚：

### M0 — 前端模块化重构、构建增强与测试底座（前置地基）

- [ ] **M0.1** 将 `dist/gallery.js` 无行为变更地拆分为 `dist/js/` 原生 ESM 模块结构，保持现有首页、卡片直评、详情弹窗与管理员登录 100% 回归通过。
- [ ] **M0.2** 扩展 `scripts/build-catalog.py`，离线计算并写入 `visual: { w, h, luma, hue, palette }`（向下兼容现有字段），重新生成 `dist/catalog.js` 并核对增量体积。
- [ ] **M0.3** 编写 `migrations/0002_enhanced_curation.sql`，在本地 `wrangler d1 migrations apply WALLPAPER_DB --local` 验证迁移幂等性与约束。
- [ ] **M0.4** 搭建 `tests/unit/`（使用 Node 内置 `node --test`，零额外框架依赖）与 Worker 契约测试骨架。

**退出条件**：零视觉/功能回归，`catalog.js` 包含视觉特征，本地 D1 新表就绪，自动化测试可一键运行。

### M1 — 拉黑体系、合集增强与画廊批量管理（P0）

- [ ] **M1.1** 实现 `worker/handlers/public-state.mjs` 与 `worker/handlers/admin-curation.mjs`：上线 `GET /api/gallery-state`、`GET /api/admin/state`、黑名单、元数据（标题/标签）、手动合集、智能合集及批量评分/打标/拉黑接口；保持 `/api/gallery-order` 与 `/api/admin/ratings` 兼容。
- [ ] **M1.2** 实现 `state/local-store.mjs` 与 `state/store.mjs`：完成旧 `favorites` 无损迁移、D1 全站层与本地覆盖层合并、撤销 Toast 机制。
- [ ] **M1.3** 落地双层拉黑全流程（卡片/详情/批量拉黑、5 秒撤销、「已拉黑 (N)」视图与单张/批量恢复）。
- [ ] **M1.4** 落地手动合集 & 智能合集（含 3 套内置智能合集）、自定义标题与标签编辑、扩展工具栏筛选（合集/类型/星级/收藏/已拉黑/色相排序）。
- [ ] **M1.5** 落地响应式整行矩阵分页（`ResizeObserver` + 4/6/8/10 行切换，保留「加载更多」模式开关）与多选批量操作条（加合集/新建合集/移出合集/批量打标/批量评分/批量拉黑恢复）。

**退出条件**：管理员可一站式完成评分、拉黑、命名打标、建合集与批量整理；访客不登录也能本地拉黑、收藏与建合集，全站拉黑对访客生效。

### M2 — 首页轮播舞台与轮播设置系统（P0 核心）

- [ ] **M2.1** 移植并扩展纯函数 `scheduler.mjs`（洗牌袋 / 评分加权 / 色系匹配 / 确定性 / 顺序 / 历史栈 / 空池回退）与 `rotation-timer.mjs`（固定间隔秒分 / 视频播完 N 遍 / 静图停留 / 每小时 / 四重暂停）。
- [ ] **M2.2** 将首页 `<section class="hero">` 升级为双缓冲 `StageRenderer` 轮播舞台，实现 R2 分级画质（`smart`/`hd`/`lite`）、单槽位预加载、Generation Token 防竞态与多层降级链。
- [ ] **M2.3** 实现 Hero 命中原因胶囊、快捷控制条（上一张/暂停/下一张/锁定/收藏/拉黑跳过/详情/全屏/设置）、底部倒计时进度条与可折叠胶片队列条。
- [ ] **M2.4** 实现右侧 5 页签「首页轮播设置」抽屉（优先落地页签 1、2 的全部功能）及管理员「保存为全站默认轮播配置」/ 访客「恢复站点默认」闭环。
- [ ] **M2.5** 实现从画廊卡片、合集视图与批量栏一键「设为首页背景 / 设为轮播片单 / 加入自定义轮播队列」。

**退出条件**：首页可稳定按多策略自动轮播 R2 动态与静态壁纸，切后台/滚出视口/开弹窗正确暂停，连续快切无竞态无泄漏，管理员配置可作为全站默认下发。

### M3 — 全屏沉浸放映、视觉特效链、预设与 GLSL 着色器（P1）

- [ ] **M3.1** 实现全屏沉浸放映模式（Fullscreen API + 降级满屏层、3 秒自动隐匿控制条、极简时钟覆层、全屏画质自动升档、全套键盘快捷键）。
- [ ] **M3.2** 实现单张壁纸精调（`cover`/`contain`/`blur-fill`、焦点 X/Y、独立压暗偏移、视频倍速）并在 Hero、全屏与详情页同步生效。
- [ ] **M3.3** 实现完整画面调色链（模糊、压暗、文案/时钟局部遮罩、暗角、饱和度、对比度、色温、胶片颗粒）、5 种切图转场、前景氛围粒子（雪/雨/浮尘）、鼠标微视差（含过扫描防黑边）与静态图 Ken Burns 运镜。
- [ ] **M3.4** 实现智能与性能控制（15/30/60 FPS 上限、自动亮度可读性补偿、深夜柔和压暗、WCAG 钳位主题色跟随）及场景视觉预设（4 套内置 + 自定义保存/套用/删除）。
- [ ] **M3.5** 移植 3 套内置 GLSL 着色器（极光/星云/海浪）与自定义 GLSL 片段着色器编辑器，纳入统一画廊与首页轮播。

**退出条件**：视觉特效、转场、粒子、预设与 GLSL 着色器均可在 Hero 与全屏下实时调参、流畅运行且卸载/关闭无 GPU 与内存残留。

### M4 — 生态互通、诊断与高阶增强（P2）

- [ ] **M4.1** 实现脱敏 JSON 配置导入导出与 `folia-wallpaper-enhanced-config` 通用配置兼容导入器。
- [ ] **M4.2** 实现设置抽屉第 5 页签「运行诊断」面板（渲染状态、降级日志、存储用量、浏览器能力与一键重置）。
- [ ] **M4.3** 实现白天/深夜时段情景规则（自动切换轮播池与视觉预设）。
- [ ] **M4.4**（P3 可选评估）纯前端拖入本地图/视频临时试播、需用户显式授权的浏览器 Web Audio 频谱驱动 GLSL 着色器。

---

## 10. 测试矩阵与发布门禁

### 10.1 自动化与手工测试矩阵

| 测试 ID | 场景 | 预期结果 | 测试层级 |
| --- | --- | --- | --- |
| **T-01** | 旧版 `localStorage` 收藏无损迁移 | 含旧 `collection/id` 格式的 `wallpaper-archive:favorites` 自动迁入 `state:v1` 且去重 | 单元 |
| **T-02** | 双层黑名单隔离与合并 | 管理员拉黑项访客不可见且不入轮播；访客本地拉黑仅本机生效；恢复后原评分/收藏/合集完好 | 集成 / E2E |
| **T-03** | 空轮播池 / 全员拉黑 / 锁定项被拉黑 | 自动解除失效锁定并平滑回退全库或 `featured.webp`，绝无死循环或白屏 | 单元 / E2E |
| **T-04** | 洗牌袋、评分加权与确定性调度 | 洗牌袋整轮不重复；加权高分分布符合预期；同日期/种子确定性结果 100% 可复现 | 单元 |
| **T-05** | 连续快切 A → B → C（B 最晚就绪） | 仅渲染 C，B 的 `<video>` / WebGL 上下文立即销毁且不覆盖舞台 | 集成 |
| **T-06** | R2 媒体加载失败降级链 | `wallpaper` 失败切 `preview-video`，再失败切 `image` → `cover`，当前正常背景不被黑屏覆盖 | E2E |
| **T-07** | 四重智能暂停与有效计时 | 切后台、Hero 滚出视口、打开详情弹窗、悬停控制区时暂停视频/rAF 且不扣减倒计时 | 单元 / E2E |
| **T-08** | 媒体周期触发（视频 N 遍 + 静图停留） | 视频播满 N 遍才切下一张；切换设置后计数清零；静图按配置秒/分切换 | 单元 |
| **T-09** | 单张精调与 `blur-fill` 构图 | 焦点 X/Y 与压暗偏移即时更新；恢复默认归零；管理员保存后刷新保持 | E2E |
| **T-10** | GLSL 着色器编译错误与上下文丢失 | 错误语法提示具体错误，不破坏当前舞台并自动回退安全图；切出后释放 WebGL Context | 集成 / E2E |
| **T-11** | 自动亮度补偿与主题色 WCAG 钳位 | 高亮壁纸自动加重文案局部遮罩；主题联动色对比度 ≥ 4.5:1；关闭联动完全还原原主题 | 单元 / E2E |
| **T-12** | 响应式矩阵整行分页与窗口缩放 | `ResizeObserver` 列数变化后自动对齐 `4/6/8/10 行` 整行矩阵，切换模式并刷新后保留偏好 | E2E |
| **T-13** | 多选批量操作闭环 | 批量新建合集并加入、合集移出、批量打标签、批量评分、批量拉黑/恢复全部原子生效 | 集成 / E2E |
| **T-14** | 权限、CSRF 与 XSS 安全防线 | 匿名调 `/api/admin/*` 返回 401；跨源 `Origin` 写请求返回 403；恶意 `<script>` 标题/标签纯文本转义 | Worker / E2E |
| **T-15** | 100 次连续轮播与 10,000 条压测 | 连续切图 100 次无活跃 `<video>` 残留与内存单调飙升；1 万条筛选/智能合集 p95 < 100 ms | 性能 |
| **T-16** | `prefers-reduced-motion` 与移动端 | 开启减动效默认静默；`≤ 710px` 底部抽屉、触摸滑切与省流降级正常 | E2E |
| **T-17** | `folia-wallpaper-enhanced` 配置互导 | 导入 `folia-wallpaper-enhanced` 导出 JSON 成功提取预设、着色器与兼容智能合集，忽略桌面私有项 | 单元 |
| **T-18** | D1 线上迁移与向后兼容 | 现有 `wallpaper_ratings` 数据零丢失；旧 `/api/gallery-order` 与 `/api/admin/ratings` 保持兼容 | 集成 |

### 10.2 本地验证与 Cloudflare 发布门禁

```powershell
# 1. 重新构建带视觉特征的目录清单（如需更新媒体特征）
python -X utf8 .\scripts\build-catalog.py --source 'E:\media\hao_wallpaper_export'

# 2. 运行纯函数与 Worker 契约测试
node --test tests/unit/*.test.mjs tests/worker/*.test.mjs

# 3. 本地应用 D1 迁移并启动预览验收
wrangler d1 migrations apply WALLPAPER_DB --local
wrangler dev

# 4. 生产发布（先迁移 D1，再部署 Worker 与静态资源）
wrangler d1 migrations apply WALLPAPER_DB --remote
wrangler deploy
```

发布门禁核查项：
- [ ] `node --test` 全量通过；本地浏览器完整验收匿名访客与管理员双视角。
- [ ] `wrangler d1 migrations apply WALLPAPER_DB --remote` 执行成功且旧评分数据核对一致。
- [ ] 线上验证自定义域名 `https://wallpaper.submergepsc.asia/` 100% 路由至新版本，`/api/gallery-state` 脱敏策略符合配置，匿名调用 `/api/admin/*` 严密拦截。

---

## 11. 开发前待确认事项与参考基线

在启动 M0/M1 编码前，建议最终拍板以下 5 项产品策略（若无异议，将直接按「建议默认」推进）：

| 编号 | 待确认问题 | 建议默认决策 | 备选方案 |
| --- | --- | --- | --- |
| **Q1** | **访客侧评分可见性**：星级筛选与卡片 `★5` 角标是否向普通访客公开？ | 沿用现状默认 `order-only`（仅管理员可见精确星级与星级筛选，访客享受评分优先排序与管理员策展智能合集），并在后台提供一键切换为 `tier-only` / `exact` 的策略开关 | 直接默认对访客公开星级角标与 `★3+/★4+/★5` 筛选 |
| **Q2** | **管理员全站拉黑的隐藏级别**：是否需要从静态 `catalog.js` 层面彻底对访客隐匿？ | 推荐启用 **L2 Worker 动态裁剪**（通过 `/api/catalog` 或拦截 `/catalog.js` 按登录态输出，同时配合短缓存）——既实时可恢复，又彻底不向访客暴露被拉黑条目 | 采用 L1 软拉黑（静态 `catalog.js` 原样托管，前端依据 `excludedIds` 隐藏），实现更简单且可完全命中静态 CDN 缓存 |
| **Q3** | **首页 Hero 首次打开默认轮播行为**：默认自动播轻量化视频，还是默认静态图轮播？ | 默认开启自动轮播（30 秒固定间隔 + `featured-top` 高分池 + `smart` 轻量化 `preview-video`），同时尊重 `prefers-reduced-motion` 与弱网 `saveData` 自动降级静图 | 默认仅静态图轮播，由用户手动开启 Hero 动态视频播放 |
| **Q4** | **画廊默认分页方式**：切换为 `folia-wallpaper-enhanced` 的矩阵整行分页，还是保持现有「加载更多」？ | 默认切换为 **响应式整行矩阵分页（6 行/页，桌面 24 张/页）**，并在视图设置中保留一键切回「加载更多」模式 | 默认保持「加载更多」，矩阵分页作为可选切换项 |
| **Q5** | **是否保留全屏沉浸模式的极简时钟覆层与整页微氛围背景？** | 全屏时钟默认开启（可关，适合当桌面副屏/休息屏保）；整页微氛围背景默认关闭（可开，避免喧宾夺主） | 两者均默认关闭 |

### 参考基线

- 目标站点仓库：`C:/Users/submergepsc/code/wallpaper-gallery`（基于提交 `9664060` 及本地卡片直评与 D1 评分改动）
- 增强版参考仓库：`C:/Users/submergepsc/code/folia-wallpaper-enhanced`（v0.7.3，核心参考模块：`mod/src/shared/schema.cjs`、`mod/src/shared/schema.mjs`、`mod/src/shared/scheduler.mjs`、`mod/src/client/rotation.mjs`、`mod/src/client/renderer-host.mjs`、`mod/src/client/atmosphere-layer.mjs`、`mod/src/client/shader-renderer.mjs`、`mod/src/client/visual-profile.mjs`、`mod/src/client/theme-follow.mjs`、`mod/src/client/gallery-view.mjs` 与原 `folia-wallpaper-development.md`）
