# 壁纸档案 V2 全站结构重设计与全功能开发文档

> **项目定位**：面向 `wallpaper-gallery`（[wallpaper.submergepsc.asia](https://wallpaper.submergepsc.asia/)）的 V2 全站架构重构与全功能工程规范。以「**极简高清放映 + 纯净画廊浏览 + 清晰云端/本机数据边界 + 站长专属云端工作台**」重塑网站结构，完整承接 `folia-wallpaper-enhanced`（v0.7.3）全部可迁移能力，并从底层预留未来多用户登录系统的标准拓展接口（登录功能本身本期不实现）。
>
> **文档版本**：v2.0.0 · 2026-12-11（原 V1 设计文档归档于 `docs/archive/DEVELOPMENT_V1.md`）
>
> **现网与代码基线**：
> - 目标仓库：`C:/Users/submergepsc/code/wallpaper-gallery`
> - 生产运行环境：Cloudflare Workers（`hao-wallpaper-gallery`）+ Static Assets（`./dist`）+ Cloudflare D1（`hao-wallpaper-ratings`，已执行 `0001_wallpaper_ratings.sql` 与 `0002_enhanced_curation.sql`，存有 247 条既有评分）+ Cloudflare R2（`https://r2.submergepsc.asia/`）
> - 媒体规模：331 条原始目录条目，去重后 257 组壁纸（4 主题：`anime_blue` 73、`anime_serial` 180、`black` 50、`eyes` 28），均已在 V1 阶段具备构建期视觉特征 `visual: { w, h, luma, hue, palette }`
> - 功能参考：`C:/Users/submergepsc/code/folia-wallpaper-enhanced`（v0.7.3，MIT 协议）

## 目录

0. [重构背景、V1 痛点审计与设计铁律](#0-重构背景v1-痛点审计与设计铁律)
1. [全站信息架构（IA）、多视图路由与权限可见性矩阵](#1-全站信息架构ia多视图路由与权限可见性矩阵)
2. [统一数据归属与双层存储架构（云端 D1 vs 本机 localStorage）](#2-统一数据归属与双层存储架构云端-d1-vs-本机-localstorage)
3. [视图一：`#/stage` 首页放映台与全屏沉浸模式](#3-视图一stage-首页放映台与全屏沉浸模式)
4. [视图二：`#/library` 壁纸库（浏览、检索、卡片与分页）](#4-视图二library-壁纸库浏览检索卡片与分页)
5. [视图三：`#/collections` 合集、收藏与屏蔽中心](#5-视图三collections-合集收藏与屏蔽中心)
6. [视图四：`#/studio` 站长工作台与键盘快速评审台](#6-视图四studio-站长工作台与键盘快速评审台)
7. [全局浮层：沉浸详情弹窗与 5 页签放映设置抽屉](#7-全局浮层沉浸详情弹窗与-5-页签放映设置抽屉)
8. [视觉合成管线、设计系统、快捷键与响应式规范](#8-视觉合成管线设计系统快捷键与响应式规范)
9. [前端零构建模块化架构与目录规划](#9-前端零构建模块化架构与目录规划)
10. [数据库增量迁移（0003）与全量 REST API 契约](#10-数据库增量迁移0003与全量-rest-api-契约)
11. [未来登录系统拓展接口预留（仅设计契约，本期不实现）](#11-未来登录系统拓展接口预留仅设计契约本期不实现)
12. [性能预算、安全威胁模型与故障降级矩阵](#12-性能预算安全威胁模型与故障降级矩阵)
13. [从 V1 平滑演进至 V2 的分阶段路线与验收测试矩阵](#13-从-v1-平滑演进至-v2-的分阶段路线与验收测试矩阵)

---

## 0. 重构背景、V1 痛点审计与设计铁律

### 0.1 现网 V1 问题全面审计

V1 虽然快速把 `folia-wallpaper-enhanced` 的大多数功能搬上了 Web，但在真实线上使用中暴露了 6 个结构性体验问题：

| 编号 | 现网痛点 | 根因定位 | V2 结构性解法 |
| --- | --- | --- | --- |
| **P1** | **存储归属割裂且反直觉** | 收藏永远只写 `localStorage`（哪怕管理员登录了也不进 D1）；拉黑/合集登录后写 D1、未登录写本地；轮播设置登录后改动仍写本地，必须额外点「保存为全站默认」才进 D1 | 确立 **「所见即所存」统一存储契约**：管理员登录后，收藏、个人屏蔽、评分、全站黑名单、合集、标题标签、单张精调、个人轮播配置全部自动实时同步 D1；并以 `user_id` 多租户结构兼容未来用户登录 |
| **P2** | **公私界面混杂，访客体验怪异** | 未登录访客一进站就看到「新建合集」「已拉黑 (2)」「多选」「批量打标」「拉黑并跳过」「队列」等重型管理控件，且没有任何云端/本机状态提示 | **公私分域 + 渐进披露**：访客界面回归极简高颜值欣赏与放映站，轻量的本机偏好收纳清晰并显式标注「仅本机」；所有重型管理/批处理/运维入口集中到管理员专属 `#/studio` 工作台，并对管理员提供「纯净浏览 / 策展模式」一键切换 |
| **P3** | **首页放映区被遮挡且画质偏糊** | 顶部 Hero 面积偏小、左侧残留硕大营销标题「桌面壁纸画廊 / 浏览四个主题…」、底部被超宽黑色控制栏和 11 张横向队列条压住大半画面，且默认播放模糊的 `preview-video` | `#/stage` 升级为 **全视口无遮挡高清放映舞台**：移除营销占位大字，默认直接播高清原片 MP4（静图垫底秒开淡入），底部极简浮胶囊 3 秒自动隐匿，胶片队列默认收起按需从底缘滑出 |
| **P4** | **单页垂直堆叠、三排工具栏拥挤** | 顶部导航只有 2 个链接，画廊上方却硬塞三排共十几个下拉框和按钮，卡片上又堆满操作图标 | 拆分为 **4 个职责单一的顶层视图**（`放映台` / `壁纸库` / `合集与收藏` / `工作台`）；壁纸库压缩为 **单排主筛选栏 + 可展开高级筛选浮层**；收藏/合集/黑名单拥有独立拼贴页 |
| **P5** | **高频整理效率仍有瓶颈** | 卡片底部直评虽比点开详情快，但面对 257+ 张壁纸逐张筛选、看大图动态效果、打星、拉黑、打标仍需反复点击 | 在 `#/studio` 新增 **键盘流「快速评审台（Quick Triage Deck）」**：大图高清放映待审/未评分壁纸，单手 `1–5` 打星自动下一张、`B` 全站拉黑、`F` 收藏、`Z` 撤销 |
| **P6** | **未给未来多用户登录预留清晰边界** | Worker 中 `isAdmin(request, db)` 返回布尔值且数据库未区分「个人云端数据」与「全站策展数据」 | 抽离 `AuthPrincipal` 能力鉴权模型、拆分 `/api/me/*`（个人云端同步）与 `/api/admin/*`（全站策展）、新建个人云端表统一带 `user_id` 主键、前端抽象 `AuthClient` 与 `<div id="auth-slot">`，为未来接入多用户登录铺平道路 |

### 0.2 V2 五大设计铁律

1. **画面至上**：壁纸本身永远是视觉绝对主角；放映台默认无大字遮挡、无常驻厚重队列栏，高分辨率原片优先，弱网无感降级。
2. **所见即所存**：任何状态改动在 UI 上都明确传达「云端同步 (D1)」或「仅本机浏览器」；已登录站长的全部个人与策展数据（含收藏与轮播设置）100% 进云端，绝不出现“部分进云端、部分丢缓存”的分裂感。
3. **公私分域**：公开访客看到的是干净、克制、零心理负担的壁纸画廊与放映站；站长登录后平滑解锁个人云端同步、策展开关与专属 `#/studio` 工作台。
4. **渐进披露**：高频核心动作（播/停/切、搜索、主题、收藏、全屏）1 步可达；中频能力（高级筛选、合集、单张精调、放映调色）收进清晰二级浮层/视图；低频运维（批量整理、着色器代码、策略、导入导出、诊断）归入工作台。
5. **零破坏演进**：严禁修改 `0001_wallpaper_ratings.sql` 与 `0002_enhanced_curation.sql`，所有生产 D1 既有评分、黑名单、合集与浏览器旧 `localStorage` 数据均 100% 无损继承。

---

## 1. 全站信息架构（IA）、多视图路由与权限可见性矩阵

### 1.1 顶层站点地图与 SPA 路由

全站采用 **Hash 路由（`#/...`）**（无需 Cloudflare Workers 改写所有前端 SPA 子路径的 404 回退，天然兼容静态托管、浏览器前进/后退与链接分享，且兼容旧锚点 `#top` / `#wallpapers` 自动重定向）：

```mermaid
flowchart TD
  APP["壁纸档案 SPA (wallpaper.submergepsc.asia)"] --> NAV["全局顶部导航栏 (固定/放映态自动通透)"]
  NAV --> V1["#/stage (默认 /) 首页放映台"]
  NAV --> V2["#/library 壁纸库"]
  NAV --> V3["#/collections 合集与收藏"]
  NAV --> V4["#/studio 站长工作台 (仅 owner 可见)"]

  APP --> O1["全局浮层 1：ViewerLightbox 沉浸详情与单张精调"]
  APP --> O2["全局浮层 2：SettingsDrawer 5页签放映设置抽屉"]
  APP --> O3["全局浮层 3：TriageDeck 键盘快速评审台 (仅 owner)"]
  APP --> O4["全局提示：LocalMergeBanner 本机合并向导 + UndoToast"]

  V1 -->|"全屏按键"| FS["Fullscreen Cinema 全屏沉浸模式"]
  V2 -->|"点击卡片"| O1
  V3 -->|"整组放映"| V1
  V3 -->|"浏览成员"| V2
  V4 -->|"打开快速评审"| O3
```

#### 路由规范表

| 路由路径 | 对应视图 | 支持的查询参数 | 权限要求 |
| --- | --- | --- | --- |
| `/` 或 `#/stage` | 首页放映台（默认入口） | `?id=<wallpaperId>`（直达指定壁纸放映）、`?list=<listId>`（指定合集放映）、`?cinema=1`（进入沉浸态） | 所有人 |
| `#/library` | 壁纸库（画廊主列表） | `?theme=<slug>&media=<video\|image\|shader\|all>&sort=<rating\|featured\|desc\|asc\|hue>&list=<listId>&hue=<preset>&stars=<3\|4\|5\|0>&q=<keyword>&page=<n>` | 所有人（`stars` 受公开策略约束） |
| `#/collections` | 合集、收藏与屏蔽中心 | `?tab=<favorites\|lists\|hidden>` | 所有人 |
| `#/studio` | 站长工作台 | `?tab=<overview\|triage\|batch\|carousel\|shaders\|policy>` | 仅 `owner`（未登录访问自动跳 `#/library` 并轻提示） |
| `#wallpapers`（旧兼容） | 自动重定向至 `#/library` | — | 兼容旧版链接与登录跳转 |
| `#top`（旧兼容） | 自动重定向至 `#/stage` | — | 兼容旧版链接 |

### 1.2 全局顶部导航栏设计

导航栏高度 `56px`。在 `#/stage` 视图下采用**顶部通透渐变悬浮**（背景无硬边框，鼠标离开且全屏时自动隐藏），在 `#/library`、`#/collections`、`#/studio` 视图下采用**深色毛玻璃吸顶（`sticky top: 0`）**。

```text
【访客态（未登录）顶部导航】
┌──────────────────────────────────────────────────────────────────────────────┐
│ [图标] 壁纸档案      放映台   壁纸库   合集与收藏          [访客·本机存储] [⚙] │
└──────────────────────────────────────────────────────────────────────────────┘

【站长态（已登录）顶部导航】
┌──────────────────────────────────────────────────────────────────────────────┐
│ [图标] 壁纸档案   放映台  壁纸库  合集与收藏  工作台    [策展:开] [站长·云端 ▾] │
└──────────────────────────────────────────────────────────────────────────────┘
  点击 [站长·云端 ▾] 弹出紧凑账号菜单：
  ├── 状态：云端已同步 (D1 · r42) · 会话剩余 6 天
  ├── 切换策展模式（卡片直评与快捷拉黑）
  ├── 合并本机暂存数据（仅检测到本机残留时显示）
  ├── 放映设置 (S)
  ├── 预留槽位：账号与设备会话（未来登录扩展）
  └── 退出管理
```

- **彻底告别顶栏空荡与下方挤爆**：4 个清晰一级入口把全站信息自然分流，右上角 `#auth-slot` 一眼看清当前是「访客 · 本机存储」还是「站长 · 云端同步」。
- **策展模式开关（`curationMode`）**：站长专属一键开关（默认登录态开启，偏好同步到云端）。关闭时壁纸库卡片立刻还原为极简纯净欣赏样式，无星星按钮与管理徽章干扰；打开时立即恢复卡片底部 1–5 星直评、快捷全站拉黑与多选入口。

### 1.3 访客态 vs 站长态功能可见性与交互矩阵

| 功能模块 | 访客态（`guest`） | 站长态（`owner`） |
| --- | --- | --- |
| `#/stage` 高清放映、全屏、时钟、切图、队列 | 完全可用 | 完全可用 |
| 放映设置抽屉（规则/调色/转场/粒子/预设/着色器） | 完全可用（修改写本机 `localStorage`，顶部显式标明「偏好存本机」） | 完全可用（修改自动写 D1 个人云端配置，并提供「一键发布为全站访客默认」） |
| 收藏（心形按钮） | 可用（标明「本机收藏」，存 `localStorage`） | 可用（**自动同步至 D1 `user_favorites`**，跨设备同步） |
| 拉黑 / 隐藏壁纸 | 折叠在「更多 `···`」菜单中，文案严格写作 **「在此浏览器隐藏」**（存 `localStorage`，不出现“全站拉黑”字样） | 策展模式卡片与放映条直接提供 **「全站拉黑」**（写 D1 `wallpaper_blacklist`，全站裁剪）；在屏蔽中心亦可查看/清理本机隐藏 |
| 壁纸库主栏筛选（主题/类型/排序/搜索） | 单排极简主栏完全可用 | 完全可用 |
| 高级筛选（合集/色系/分页模式/行数） | 收纳于主栏右侧「筛选」弹出面板 | 同左，且额外解锁「星级筛选（3+/4+/5★/未评分）」 |
| 卡片底部 1–5 星直接评分 | **不显示**（除非站长将策略改为 `exact` 才展示只读星级角标） | 策展模式开启时显示可点击 1–5 星 + 清除条；纯净模式隐藏 |
| 多选批量整理栏 | **壁纸库默认不显示**（避免干扰普通访客；如需批量建本机合集可在合集页进入） | 策展模式开启时可一键展开，或在 `#/studio` 批量工作台使用 |
| 手动合集 / 智能合集 | 可浏览官方公开合集与推荐智能合集、一键整组放映、复制到本机或新建「本机合集」（均在 `#/collections` 内） | 可新建/编辑/删除官方公开合集、站长私有合集与智能合集（全部存 D1） |
| 标题、标签与单张构图精调 | 详情弹窗内可展开「本机微调」临时调整（存 `localStorage`） | 详情弹窗与工作台直接修改并**同步写 D1 `wallpaper_meta`**（全站生效） |
| 自定义 GLSL 着色器与场景预设 | 可试播官方与内置项；可在设置抽屉第 5 页签创建本机预设/着色器 | 可创建/发布官方公开预设与着色器（存 D1） |
| `#/studio` 工作台 & 快速评审台 & 站点策略 | **完全隐藏，不可访问** | 完全开放 |

---

## 2. 统一数据归属与双层存储架构（云端 D1 vs 本机 localStorage）

本节彻底解决 V1「不知道改动存到哪了」的根本痛点。

### 2.1 全量 14 类数据存储真源矩阵

| 数据项 | 访客态（`guest`）真源 | 站长态（`owner`）真源 | 未来普通登录用户（`user` 预留）真源 | 对其他访客是否可见 |
| --- | --- | --- | --- | --- |
| **1. 个人收藏** | `localStorage` (`favorites`) | **D1 `user_favorites` (`user_id='owner'`)** | D1 `user_favorites` (`user_id=<uid>`) | 默认否；站长可在策略中开启「公开站长收藏合集」 |
| **2. 全站黑名单（下架）** | 不可写（被 Worker 静默过滤） | **D1 `wallpaper_blacklist`** | 不可写 | 生效（全站访客目录裁剪隐藏） |
| **3. 个人屏蔽/隐藏** | `localStorage` (`localHidden`) | **D1 `user_hidden` (`user_id='owner'`)**（可选） | D1 `user_hidden` (`user_id=<uid>`) | 否（仅本人） |
| **4. 1–5 星评分** | 不可写（默认仅得排序） | **D1 `wallpaper_ratings`** | 不可写（或未来扩展个人评分） | 按 `public_policy.ratingVisibility` 控制（默认 `order-only`） |
| **5. 壁纸标题与标签** | `localStorage` (`localMeta`) | **D1 `wallpaper_meta`** | 未来可扩展 `user_meta` | 站长所写全站公开 |
| **6. 单张构图精调** | `localStorage` (`localTuning`) | **D1 `wallpaper_meta`**（`fit/focus/dim/speed`） | `user_preferences` | 站长所写作为全站默认构图 |
| **7. 官方手动/智能合集** | 只读（可复制到本机） | **D1 `wallpaper_collections` / `wallpaper_smart_collections`** | 只读 | `is_public=1` 公开，`0` 仅站长 |
| **8. 个人手动/智能合集** | `localStorage` | 站长直接用 D1 合集（标记 `is_public=0` 即私有） | 未来 `user_collections` | 否 |
| **9. 站长个人放映配置** | — | **D1 `user_preferences` (`key='carousel_config'`)**（改完自动防抖同步！） | D1 `user_preferences` (`key='carousel_config'`) | 否 |
| **10. 全站默认放映配置** | 只读（作为初始值） | **D1 `site_settings` (`key='carousel_default'`)**（显式点击「发布为全站默认」） | 只读 | 是（所有访客初始默认） |
| **11. 访客本机放映覆盖** | `localStorage` (`carouselOverride`) | 登录态优先用云端 `owner` 配置，不再读写 `carouselOverride` | 优先用云端 `user_preferences` | 否 |
| **12. 场景预设与 GLSL** | `localStorage`（本机新建） | **D1 `wallpaper_presets` / `wallpaper_custom_shaders`** | 未来用户表或本地 | `is_public=1` 公开 |
| **13. 视图偏好（分页/行数/策展开关）** | `localStorage` (`galleryPrefs`) | **D1 `user_preferences` (`key='gallery_prefs'`)**（防抖同步） | D1 `user_preferences` | 否 |
| **14. 轮播浏览历史栈（200 条）** | `localStorage` (`history`) | `localStorage`（轻量会话态，避免频繁写 D1 浪费行写入额度） | `localStorage` | 否 |

> **关键设计收益**：站长只要登录了账号，无论是点心形收藏、点全站拉黑、改轮播间隔和调色、建合集还是切分页行数，**100% 自动同步到 Cloudflare D1**！换一台电脑打开 `wallpaper.submergepsc.asia` 登录后，收藏、偏好、轮播配置、合集、评分、黑名单全部原封不动还原。

### 2.2 站长个人放映配置 vs 全站默认放映配置的双轨机制

彻底消除 V1「改了轮播设置换台电脑就没了 / 不小心改坏了全站访客视图」的两难：

1. **自动同步轨（站长个人配置）**：站长在放映设置抽屉里任意拖动滑块、换片单、换转场或开氛围粒子，经 `600ms` 防抖后自动调用 `PUT /api/me/preferences` 写入 `user_preferences (user_id='owner', key='carousel_config')`。顶部徽章短闪「已同步云端」。
2. **显式发布轨（全站默认配置）**：设置抽屉底栏与 `#/studio` 提供「**发布为全站默认**」按钮（调用 `PUT /api/admin/carousel-default`）。前端实时对比 `ownerCarouselConfig` 与 `siteCarouselDefault` 的差异字段数，显示角标如「有 3 项未发布至全站」；点击后全站访客即刻获得这套新默认配置。

### 2.3 首次登录「本机暂存 → 云端 D1」无损合并向导

当站长在某台新浏览器未登录时先点过几个收藏、隐藏或建过本地合集，随后通过 `wallpaper-admin.cmd` 登录成功：

1. 前端对比本机 `localStorage` (`wallpaper-archive:state:v2`) 是否包含非空的 `favorites`、`localHidden`、`localCollections`、`localSmartCollections`、`localPresets`、`localShaders`。
2. 若检测到非空数据，在顶部导航栏下方平滑滑出一条一次性非阻塞横幅（`AuthSyncBanner`）：
   - 文案：`检测到此浏览器有未同步的本机数据（收藏 5 项、本机隐藏 2 项、本机合集 1 个），是否合并到你的云端 D1 账户？`
   - 按钮 1：**「查看并合并到云端」** → 打开合并预览弹窗（可勾选要合并的类别；其中“本机隐藏”可自选合并为「个人云端隐藏」或「全站黑名单」），确认后调用 `POST /api/me/sync-local` 一次性写入 D1，成功后自动清理本机已合并项并打上 `mergedRevision` 标记，不再重复打扰。
   - 按钮 2：**「忽略并保留本机」** → 收起横幅，本会话不再提示；随时可在右上角账号菜单中重新触发。

### 2.4 合并优先级、串行写队列与会话失效保护

- **访客态合并顺序**：`localStorage 覆盖 > D1 全站默认 > 代码内置默认`。
- **站长态合并顺序**：`D1 个人配置 (user_preferences) > D1 全站默认 (site_settings) > 代码内置默认`（彻底不再混用散落的 `localStorage` 覆盖，消除多源冲突）。
- **串行写队列与乐观更新**：客户端所有对 `/api/me/*` 与 `/api/admin/*` 的写请求进入单一 `#writes` Promise 串行队列，防乱序覆盖；高频按钮（收藏、打星）先即时更新 UI（乐观态），若请求失败则精确回滚并弹出错误 Toast。
- **401 会话过期保护**：若 7 天 Cookie 失效导致写接口返回 `401`，立即回滚未落库乐观状态、切换回 `guest` 视图、重新拉取公开目录（防止已拉黑项残留在内存中），并在 Toast 中提示「管理员会话已过期，请重新双击本机 `wallpaper-admin.cmd` 登录」。

---

## 3. 视图一：`#/stage` 首页放映台与全屏沉浸模式

### 3.1 页面布局重构（无遮挡全视口舞台）

彻底废除 V1 “半截横幅 + 硕大营销标题 + 厚重底部队列条”的布局。`#/stage` 采用**全视口沉浸式放映画布**：

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ [壁纸档案]     [● 放映台]   壁纸库   合集与收藏  (工作台)    [状态徽章] [⚙]   │ ← 56px 通透悬浮顶栏
│                                                                              │
│                                                                              │
│                        100% 无遮挡高清壁纸放映画布                            │
│               (原片 MP4 / 静图 / WebGL 着色器 + 调色 + 视差 + 粒子)           │
│                                                                              │
│                                                                              │
│                                                                              │
│ ┌─ 极简铭牌（左下，可点开详情）─┐                  ┌─ 画质微标（右上/隐藏）─┐ │
│ │ 蓝色星环 · 动漫蓝调           │                  │ 4K 原片 · 自动轮播    │ │
│ │ 高分精选 · 洗牌袋             │                  └──────────────────────┘ │
│ └──────────────────────────────┘                                            │
│           ┌──────────────────────────────────────────────────────┐          │
│           │  ‹  ❚❚  ›  |  ♥  |  队列  设置  ⛶全屏  ··· (锁/拉黑) │          │ ← 精致磨砂胶囊（3s 自动隐匿）
│           └──────────────────────────────────────────────────────┘          │
│ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ │ ← 2px 细进度条贴底
└──────────────────────────────────────────────────────────────────────────────┘
```

#### 核心尺寸与细节规范

- **舞台高度**：桌面端 `height: 100dvh`（顶栏绝对定位透明叠加于顶部，带柔和向下渐变阴影保证导航字清晰）；移动端 `height: 100dvh` 支持竖图 `blur-fill` 优雅自适应。
- **无多余大字**：移除 `<h1>桌面壁纸画廊</h1>` 与「浏览四个主题的动态与静态壁纸」营销文案（仅保留 `sr-only` 无障碍标题），释放 90%+ 纯净画面区域！
- **自动隐匿机制**：
  - 无论在普通放映台还是全屏沉浸模式，只要打开「自动隐匿控制栏」（全屏强制开启，首页放映台默认 4 秒无鼠标移动后自动淡出至极低透明或完全隐藏，鼠标轻移或触屏轻点瞬间唤醒），让打开首页就像置身无干扰壁纸屏保。
- **快捷下滑进入壁纸库（可选交互）**：在非全屏的 `#/stage` 视图底部右侧提供轻巧的 `浏览壁纸库 →` 按钮（直接路由切到 `#/library`，零滚动卡顿）。

### 3.2 底部胶片队列抽屉（按需滑出，绝不常驻挡画）

- 默认**完全收起**。
- 点击底栏「队列」按钮（或按快捷键 `Q`），从舞台底部向上平滑展开高度 `128px` 的半透明毛玻璃胶片条：
  - 展示：**上一张（历史）** + **当前高亮（带紫光边框）** + **接下来预排的 20–40 张缩略图**（下一个已预加载项带微小 `已缓冲` 圆点）。
  - 支持鼠标滚轮横向滚动、左右箭步翻页按钮、点击任意缩略图立即切播。
  - 当轮播片单源为「自定义队列」时，每张缩略图右上角浮现 `←` / `→` / `×` 调整顺序与移除按钮，并提供「清空队列」「从当前壁纸库筛选导入」入口。
  - 按 `Esc`、再次点击「队列」或点击舞台空白处立即收起。

### 3.3 全屏沉浸放映模式（Web 屏保增强）

点击 `⛶ 全屏`（或按 `Shift+F` / 双击画面空白处可选触发）：

1. 优先调用原生 `stageEl.requestFullscreen()`，浏览器不支持时无感降级为 `position: fixed; inset: 0; z-index: 900`。
2. **鼠标静止 3 秒后同时隐藏控制胶囊与鼠标光标（`cursor: none`）**，任何移动或按键立即恢复。
3. **极简时钟与铭牌覆层**（可在设置开关）：
   - 显示大号等宽数字 `HH:MM`（`font-variant-numeric: tabular-nums`）、日期星期与低调壁纸标题。
   - 位置可选：`左下`（默认）/ `居中` / `右上`；支持 `24 小时制` / `12 小时制`。
   - 自动联动**文字区局部压暗遮罩 + 自动亮度可读性补偿**，高亮画面下文字依然清晰锐利。
4. **屏幕防休眠（Wake Lock API）**：新增可选开关 `preventSleep`（默认全屏时自动开启），通过 `navigator.wakeLock.request('screen')` 防止挂机当副屏屏保时系统息屏；退出全屏或切后台自动 `release()`。

### 3.4 媒体画质与 R2 带宽策略（原片优先 + 秒开垫底）

针对 V1 “默认播糊预览 MP4 体验不佳”的反馈，V2 重构画质挡位：

| 画质挡位 | 适用场景 | 加载顺序（多层降级链） |
| --- | --- | --- |
| **`hd`（高清原片，V2 默认）** | 桌面常规网络下的首页放映台与全屏沉浸 | 1. 立即用同源 `cover.webp` / R2 `image` 作静态首帧垫底（0ms 出图）<br>2. 并行加载 R2 `wallpaper` 原片 MP4，首帧就绪后 240ms 平滑淡入覆盖<br>3. 失败/10s 超时 → 自动降级 `preview-video` → 再失败降级 `original-image` → `cover.webp` |
| **`smart`（智能均衡）** | 适合流量受限或中等带宽 | 非全屏用 `preview-video`，进入全屏自动升档 `wallpaper` 原片 |
| **`lite`（极速省流）** | 移动端蜂窝弱网 / `navigator.connection.saveData` / `2g`/`slow-2g` 自动触发 | 仅加载静态 `original-image`（或 `cover.webp`），零 MP4 视频流量 |

> **画廊卡片悬停预播独立于放映台画质**：在 `#/library` 中悬停视频卡片始终使用轻量 `preview-video`（几十 KB），保证快速浏览瞬开不卡顿。

### 3.5 轮播调度引擎、计时器与防竞态规范

沿用并升级 V1 已验证通过的纯函数核心：

- **7 类片单来源 (`sourceType`)**：
  1. `featured-top`（评分优先池：Top 10 / 20 / 30 / 50，站长额外可选「4 星及以上」或「仅 5 星」）
  2. `collection`（任意官方或个人手动合集）
  3. `smart-collection`（内置推荐或自定义智能合集）
  4. `favorites`（我的收藏：站长读 D1 `user_favorites`，访客读本机收藏）
  5. `theme`（4 个主题之一）
  6. `custom-queue`（自定义有序片单）
  7. `all`（全库可用项，自动排除黑名单与个人隐藏）
- **5 种随机/排序策略 (`strategy`)**：
  - `shuffle-bag`（Fisher-Yates 洗牌袋，整轮不重复，默认）
  - `weighted-rating`（按评分/排名分位加权随机：`5★=8, 4★=5, 3★=3, 2★=1.5, 1★=1, 未评=2`；访客 `order-only` 下按排名分位 `Top15%=6, 15-40%=3.5, 其余=1.5`，拒绝连续重复）
  - `color-match`（环形色相距离 `min(|Δ|, 360-|Δ|)` 取最近 Top 4 候选，支持「跟随当前色相平滑游走」或「锁定目标色相 0–359°」）
  - `deterministic`（FNV-1a 确定性序列，支持 `daily` 每日固定片单或自定义种子）
  - `sequential`（顺序轮播）
- **4 种轮换触发 (`trigger`)**：
  - `interval`（固定间隔 1–1440，支持秒/分钟，默认 `30 秒`）
  - `media`（视频完整播完 `N` 遍 [1–20] + 静图/着色器停留 `T` 秒/分钟）
  - `hour`（每小时自动切换）
  - `manual`（仅手动切换）
- **四重智能暂停融合**：
  - 用户主动暂停 / 页面切后台（`visibilitychange`） / 当前处于非放映台视图（`route !== 'stage'`） / 打开详情弹窗或设置抽屉 / 悬停在控制胶囊上（`pauseOnHover`）→ 自动停止计时、暂停视频与 `requestAnimationFrame`，恢复后无缝续播不扣减剩余时间。
- **Generation Token 防竞态 + 单槽位预加载**：
  - 任何切换递增 `generation`，取消过时异步加载并立即 `releaseVideo` / `WEBGL_lose_context`。
  - 定时剩余 `≤ 4s` 或视频最后一循环过半时，提前缓冲下一张候选壁纸（单槽位，任何规则变化立即释放旧预加载）。

---

## 4. 视图二：`#/library` 壁纸库（浏览、检索、卡片与分页）

### 4.1 极简筛选区重构（告别三排拥挤工具栏）

将 V1 的三排 14 个控件精炼为 **「一行主栏 + 一个按需展开的高级筛选浮层」**：

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ 动态壁纸 · 247 组                              [🔍 搜索标题、标签、主题或编号  /] │
├──────────────────────────────────────────────────────────────────────────────┤
│ [全部] [动漫蓝调] [动漫合集] [暗色系] [眼眸]   [动态 ▾] [评分优先 ▾] [筛选(1) ▾] │
└──────────────────────────────────────────────────────────────────────────────┘
  点击 [筛选 ▾] 弹出整洁的网格面板（Popover）：
  ├── 合集筛选：全部 / 我的收藏 / 推荐智能合集 / 官方合集 / 本机合集
  ├── 色系与明暗：全部 / 冷色 / 暖色 / 蓝调 / 紫调 / 深色护眼
  ├── 星级筛选（仅管理员或公开星级策略时显示）：全部 / ≥3★ / ≥4★ / 仅5★ / 未评分
  ├── 分页模式：整行矩阵分页 / 加载更多；每页行数：4 / 6 / 8 / 10 行
  ├── 悬停静音预播：开 / 关
  └── [重置全部筛选]
```

- **激活态筛选标签回显**：当高级筛选中有非默认项生效时，在主栏右侧以紧凑小胶囊显示（如 `合集：蓝调精选 ×` `仅 5★ ×`），点击 `×` 单项清除，一目了然又零拥挤。
- **URL Query 双向同步**：所有筛选条件与页码自动同步到 URL Hash 查询串（例如 `#/library?theme=anime_blue&media=video&page=2`），刷新页面不丢位置，且可直接复制链接分享某组筛选结果！

### 4.2 卡片组件双模式设计（纯净欣赏 vs 站长策展）

#### 模式 A：纯净欣赏卡片（访客默认 & 站长关闭策展模式时）

```text
┌─────────────────────────────┐
│ [动态]              [★5*]   │  ← 16:10 封面，250ms 悬停静音播放 preview-video
│                             │    (*仅管理员或公开策略显示星级角标)
│        壁纸预览画面          │    hover 时右下轻现 [▶放映] [···] 两个微按钮
│                             │
├─────────────────────────────┤
│ 蓝色星环                [♥] │  ← 一行标题 + 一行主题/标签（超长省略），仅留心形收藏
│ 动漫蓝调 · 星环              │
└─────────────────────────────┘
```

- **极度干净**：默认态下卡片外部没有任何刺眼的「拉黑」「多选框」「设为首页」大按钮；hover 封面时在画面右下角柔和浮现「推送放映」与「更多 `···`（打开原文件 / 加入合集 / 在此浏览器隐藏）」。
- 当前正在首页放映台播放的壁纸，卡片边框带有低调紫光外晕与右上角 `放映中` 小标。

#### 模式 B：站长策展卡片（站长开启顶栏「策展:开」时）

在纯净卡片基础上平滑展开高效整理控件（不丢失 V1 刚获好评的卡片底部直评体验）：
- 左上角出现多选复选框（支持 `Shift+Click` 连续区间多选！）。
- 卡片底部展开单行紧凑策展条：`★ ★ ★ ★ ★`（点击即存 D1 并可选「即时重排 / 延迟重排」防列表跳动！）+ `清星` + `全站拉黑` 图标按钮（带 5 秒撤销 Toast）。
- 当勾选 ≥ 1 张卡片时，底部浮出**吸底悬浮批量操作栏**（不再把批量栏硬插在网格上方导致整页跳动！）：显示已选数量、`全选本页`、`全选结果`、`清空`、`批量评分`、`批量打标签`、`加入/新建合集`、`移出合集`、`加入轮播队列`、`批量全站拉黑`。

> **细节体验升级（防卡片打分瞬间跳走）**：站长在「评分优先」排序下连续给卡片打分时，默认保持当前页卡片原位不动并在顶部轻提示 `已更新评分，[重新排序]`，或允许开启「打分后立即重排」偏好——避免刚给第 3 张打完分，第 4 张瞬间瞬移导致误点！

### 4.3 响应式整行矩阵分页与空状态引导

- 沿用 `ResizeObserver` 精确测算当前列数 `cols`（桌面宽屏 4 列、中屏 3 列、手机 2 列），`pageSize = rowsPerPage × cols`（4/6/8/10 行可选），保证每页矩阵完整无缺口。
- 保留「加载更多」模式可随时在筛选面板切换。
- 空状态智能判断：
  - 若因全站黑名单或本机隐藏导致某筛选为空 → 明确提示「另有 N 张壁纸已被屏蔽/隐藏」并给直达 `#/collections?tab=hidden` 链接；
  - 若因筛选条件过严 → 给出一键「重置筛选」按钮。

---

## 5. 视图三：`#/collections` 合集、收藏与屏蔽中心

将原本藏在下拉框和杂乱按钮里的「收藏」「手动合集」「智能合集」「已拉黑/已隐藏」独立升级为一个清爽的**片单中心页面**，顶部提供 3 个清晰子页签：

### 5.1 子页签一：`我的收藏`（`?tab=favorites`）

- 顶部清晰展示**存储来源徽章**：
  - 站长态：`云端收藏 (D1) · 共 N 张` + 快捷操作：`▶ 整组放映`、`在壁纸库浏览`、`导出为手动合集`、`公开状态提示（私密 / 已公开为站长推荐）`。
  - 访客态：`本机收藏（仅当前浏览器）· 共 N 张` + 快捷操作：`▶ 整组放映`、`导出 JSON 备份`。
- 下方直接以矩阵画廊网格展示全部收藏壁纸，支持一键取消收藏与打开详情。

### 5.2 子页签二：`合集与智能合集`（`?tab=lists`）

- **4 宫格拼贴封面卡片墙**：每个合集卡片自动取其前 4 张可见壁纸的 WebP 缩略图组成 2×2 拼贴封面（不足 4 张用第 1 张全幅展示，空合集显示优雅占位图）。
- 清晰分组展示：
  1. **系统推荐智能合集（只读内置 3 套）**：`✦ 高分精选 Top 30`、`✦ 深夜护眼（亮度 ≤ 0.35）`、`✦ 蓝色星河（190°–275°）`。
  2. **官方策展合集（D1）**：含管理员创建的公开手动合集与智能合集（管理员态额外带 `私有` 徽章显示私有合集）。每张卡片支持：`▶ 整组放映`、`打开浏览`、访客可点「复制为本机合集」、站长可直接编辑/删除。
  3. **本机合集（仅访客态或站长未合并残留时显示）**：明确带 `本机` 徽章，支持新建、编辑、删除与整组放映。
- **合集编辑器弹窗**：
  - 手动合集：名称（≤ 80 字）、简介（≤ 240 字）、公开/私有开关（仅站长）、成员可视化列表（支持移除与拖拽调序）。
  - 智能合集：名称、规则组合（主题多选 + 媒体类型多选 + 标签必须包含 + 关键词 + 色系预设 + 仅收藏 + 最低星级 [仅管理员]），弹窗底部**实时显示当前命中壁纸数量与前 4 张缩略图预览**！

### 5.3 子页签三：`屏蔽与黑名单`（`?tab=hidden`）

- **访客态**：页签名为「本机已隐藏 (N)」，页面顶部明确说明「以下壁纸仅在当前浏览器中隐藏，不影响其他人；清除浏览器数据后将重置」。支持单张「恢复显示」与一键「全部恢复」。
- **站长态**：清晰拆分为两块：
  1. **全站黑名单（Cloudflare D1）**：全站访客不可见、Worker 自动从 `/catalog.js` 裁剪。每张卡片显示拉黑原因（可选备注）与拉黑时间，支持单张「移出全站黑名单」、多选「批量恢复」。
  2. **个人云端隐藏（D1 `user_hidden`） / 本机残留隐藏**：分别清晰列出，支持一键恢复或升级为全站拉黑。

---

## 6. 视图四：`#/studio` 站长工作台与键盘快速评审台

仅当 `principal.capabilities.curateSite === true`（管理员登录态）时出现在顶栏与路由中，匿名访客完全不可见。内部按 6 个专业子面板组织：

### 6.1 `overview` — 概览仪表盘
- **统计卡片**：总壁纸数（257）、已评分占比（如 `247 / 257 · 96.1%`）、未评分待审数（一键跳转快速评审台）、站长云端收藏数、全站黑名单数、官方合集/智能合集数、预设/着色器数。
- **星级分布条形图**：纯 CSS 绘制 5★ / 4★ / 3★ / 2★ / 1★ / 未评分 数量与占比条，点击任意星级直接跳 `#/library?stars=5` 筛选。
- **云端同步与会话卡片**：当前 D1 `state_revision`、管理员会话剩余有效期、公开策略摘要、「立即重新拉取云端状态」与「检查本机待合并数据」。

### 6.2 `triage` — 键盘快速评审台（Quick Triage Deck，效率核心！）
专门解决站长整理上百张壁纸的痛点：
- **评审队列筛选**：默认加载「全部未评分壁纸」，可切换为「全部壁纸」「按主题」「1–2 星低分复核」「尚无自定义标题」。
- **极简大图舞台**：居中大画幅直接播高清原片 MP4（或静态原图），左侧显示主题/分辨率/大小/当前评分/标签，底部显示进度条（如 `待审队列 12 / 38`）。
- **单手盲操快捷键**：
  - `1`–`5`：立即写入 D1 对应星级并自动滑入下一张（带 180ms 流畅切换）
  - `0`：清除评分
  - `B`：立即加入全站黑名单（D1）并滑入下一张
  - `F`：切换云端收藏（不跳过）
  - `←` / `→`：回到上一张 / 跳过下一张
  - `Space`：暂停/播放当前视频
  - `T`：聚焦快捷行内编辑框（改标题、逗号输入标签，回车保存）
  - `Z`：撤销上一次评分或拉黑操作（调用反向 API 恢复 D1 状态）

### 6.3 `batch` — 批量策展工作台
- 面向重度整理场景的表格/紧凑网格双视图，支持按条件筛选后一键全选（单次上限 500 条），集中执行：批量设为 1–5 星 / 清星、批量新增或移除标签、批量归入/移出手动合集、批量加入全站轮播队列、批量全站拉黑或恢复。

### 6.4 `carousel` — 全站默认放映发布器
- 左右对照表清晰展示 **「站长当前个人配置（D1 `user_preferences`）」** vs **「全站访客当前默认（D1 `site_settings.carousel_default`）」** 的每一项差异（高亮变动项）。
- 提供三个清晰动作：
  - **「将我的当前配置发布为全站默认」**
  - **「将我的个人配置还原为全站默认」**
  - **「将全站默认重置为出厂推荐」**

### 6.5 `shaders` — GLSL 着色器工坊与视觉预设管理
- 左右分栏：左侧等宽代码编辑器编写 GLSL 片段着色器（内置 uniform 文档提示：`u_time`, `u_resolution`, `u_energy`, `u_accent`），右侧实时 WebGL 预览画布 + 编译错误精确行号提示；支持保存为官方公开/私有着色器并加入壁纸库。
- 下方管理 4 套内置预设与所有云端自定义场景预设（编辑名称、公开性、预览与删除）。

### 6.6 `policy` — 站点公开策略、备份导入与诊断
- **公开隐私策略开关**（写入 D1 `site_settings.public_policy`）：
  1. **访客评分可见性**：`order-only`（仅排序，默认推荐）/ `tier-only`（公开 `≥3★ / ≥4★ / 5★` 分桶筛选）/ `exact`（公开精确星级角标与筛选）。
  2. **目录黑名单裁剪（L2）**：`catalogBlacklistFilter`（默认开启，Worker 对访客完全剔除全站黑名单条目）。
  3. **公开站长收藏**：`showOwnerFavorites`（默认关闭；开启后访客可在合集页看到只读「站长收藏」合集并整组放映）。
- **脱敏配置导出 / 导入**：
  - 导出 `wallpaper-gallery-config` v2 JSON（不含任何 Cookie/Token/会话摘要）。
  - 导入支持「合并」与「覆盖」，并**保留 `folia-wallpaper-enhanced-config`（schemaVersion 2/3）兼容转换器**，自动迁移预设、自定义着色器与兼容规则的智能合集。
- **系统诊断面板**：D1 修订号、媒体降级日志（最近 30 条）、浏览器 WebGL / Fullscreen / WakeLock / SaveData 能力检测、本机 `localStorage` 字节数与一键清空本机缓存。

---

## 7. 全局浮层：沉浸详情弹窗与 5 页签放映设置抽屉

### 7.1 沉浸详情弹窗（`ViewerLightbox`）

点击壁纸库或合集页的任意壁纸卡片打开（原生 `<dialog>` 模态层）：

- **主视觉区**：大画幅 `object-fit: contain` 媒体舞台（最高占 `68dvh`），支持底部无缝切换媒体形态（`动态原片` / `动态预览` / `静态原图` / `GLSL 着色器`），加载失败按降级链回退并给出明确提示。
- **信息与操作条**：
  - 左侧：标题、主题标签、分辨率（`w×h`）、文件格式与体积、主色调 4 色小圆点（悬停显示 hex 色值）、感知亮度值。
  - 右侧快捷按钮：`▶ 立即在放映台播放`、`收藏`、`打开/下载原文件`、`上一组 / 下一组`、`关闭`。
- **可折叠「精调与策展」右侧栏（默认折叠保持纯净，点击「编辑/精调」滑出）**：
  - **可视化构图焦点选择器**：显示当前壁纸缩略图与 16:9 裁剪示意框，支持鼠标/手指直接拖拽十字准星设置 `focusX`（0–100%）与 `focusY`（0–100%），实时预览 Hero 裁剪效果，避免人物头部被裁！
  - 单张精调项：适配模式（`cover` / `contain` / `blur-fill`）、独立压暗偏移（`-50% ~ +60%`）、视频倍速（`0.25x ~ 2.0x`）、一键恢复默认。
  - 策展信息：标题重命名、标签编辑、加入手动合集、1–5 星评分（管理员）、拉黑/隐藏并自动跳下一组。
  - 存储去向小标签：站长显示「修改自动保存至云端 D1」，访客显示「微调仅保存于当前浏览器」。

### 7.2 放映设置抽屉（`SettingsDrawer`）全参数规格

在任意视图按 `S` 或点击「轮播设置」从右侧滑出（桌面端 `420px` 毛玻璃面板，移动端底部 82vh 抽屉），**边调边看、实时生效**。顶部显式展示同步状态栏（`访客 · 本机保存` 或 `站长 · 自动同步云端 D1`）。

#### 页签 1：当前播放与单张精调
- 当前壁纸封面、标题、主题、实际加载画质（原片 MP4 / 预览 MP4 / 静态原图 / 封面 / GLSL）、命中原因、历史栈位置。
- 快捷控制：`上一张`、`暂停/继续`、`下一张`、`锁定/解锁`、`收藏`、`拉黑/隐藏并跳过`、`打开详情`、`固定为首页`、`加入自定义队列`。
- 单张构图精调（含焦点 `X/Y` 滑块或可视化框、适配模式、压暗偏移、倍速、重置）。

#### 页签 2：片单与轮播规则

| 字段路径 | 控件类型 | 取值与范围 | V2 默认值 | 联动规则 |
| --- | --- | --- | --- | --- |
| `mode` | 分段单选 | `rotate`（自动轮播）/ `fixed`（固定单张）/ `off`（静态封面） | `rotate` | `off` 禁用下方规则；`fixed` 显示固定壁纸提示 |
| `sourceType` | 下拉 | `featured-top` / `collection` / `smart-collection` / `favorites` / `theme` / `custom-queue` / `all` | `featured-top` | 切换时动态更新 `sourceId` 下拉选项 |
| `sourceId` | 下拉 | 按 `sourceType` 联动（`10/20/30/50/gte4/eq5`、合集列表、主题列表等） | `"30"` | `favorites` / `all` / `custom-queue` 时隐藏 |
| `customQueueIds` | 有序队列编辑器 | 最多 500 项，支持上移/下移/删除/从壁纸库导入/清空 | `[]` | `sourceType === 'custom-queue'` 时展开 |
| `mediaMode` | 下拉 | `auto` / `video-only` / `image-only` / `mixed-shader` | `auto` | — |
| `mediaQuality` | 下拉 | `hd`（高清原片）/ `smart`（小窗预览全屏原片）/ `lite`（纯静图省流） | `hd` | 检测到 `saveData` 时提示已自动降级 |
| `strategy` | 下拉 | `shuffle-bag` / `weighted-rating` / `color-match` / `deterministic` / `sequential` | `shuffle-bag` | — |
| `colorMatchMode` + `targetHue` | 下拉 + 色轮滑块 | `smooth-chain` / `fixed-hue`；`0–359°` | `smooth-chain` / `220` | 仅 `strategy === 'color-match'` 时显示 |
| `deterministicSeed` | 文本输入 | `daily` 或任意 ≤ 80 字符 | `"daily"` | 仅 `strategy === 'deterministic'` 时显示 |
| `trigger` | 下拉 | `interval` / `media` / `hour` / `manual` | `interval` | 控制下方参数显隐 |
| `intervalValue` + `intervalUnit` | 数字 + 单位 | `1–1440`；`seconds` / `minutes` | `30` + `seconds` | 仅 `trigger === 'interval'` |
| `videoPlayCount` | 数字 | `1–20` 遍 | `2` | 仅 `trigger === 'media'` |
| `imageDurationValue` + `Unit` | 数字 + 单位 | `1–1440`；`seconds` / `minutes` | `20` + `seconds` | 仅 `trigger === 'media'` |
| `pauseOnHover` / `pauseWhenHidden` / `preloadNext` | 开关 ×3 | `boolean` | `true` / `true` / `true` | — |
| `autoHideControls` | 开关 | 放映台无操作 4 秒自动隐匿底栏 | `true` | 全屏模式下强制生效 |
| `showProgressBar` | 开关 | 舞台底缘 2px 进度细条 | `true` | — |
| `cinemaClock` + `cinemaClockPos` + `clockFormat` | 开关 + 下拉 ×2 | `bottom-left` / `center` / `top-right`；`24h` / `12h` | `true` / `bottom-left` / `24h` | 全屏模式生效 |
| `preventSleep` | 开关 | 全屏放映时申请 Wake Lock 防息屏 | `true` | 浏览器不支持时灰置并标注 |
| `extendPageBackdrop` | 开关 | 在壁纸库/合集页底层延伸微弱氛围色光 | `false` | — |

#### 页签 3：画面、转场与预设

| 字段路径 | 范围 / 选项 | 步长 | 默认值 |
| --- | --- | --- | --- |
| `visual.fit` | `cover` / `contain` / `blur-fill` | — | `cover`（竖图在横屏下自动建议 `blur-fill`） |
| `visual.blurPx` | `0–40 px` | `1` | `0` |
| `visual.dim` | `0–90%` | `1` | `10` |
| `visual.textBandDim` + `textBandPos` | `0–80%`；`bottom` / `left` / `center` | `1` | `24` + `bottom` |
| `visual.vignette` | `0–100%` | `1` | `18` |
| `visual.saturation` | `0–200%` | `5` | `100` |
| `visual.contrast` | `50–180%` | `5` | `100` |
| `visual.temperature` | `-100 ~ +100` | `2` | `0` |
| `visual.filmGrain` | `0–100%` | `2` | `0` |
| `visual.transition` + `transitionMs` | `fade` / `zoom-fade` / `blur-fade` / `slide-up` / `none`；`200–800 ms` | `20` | `fade` / `360` |
| `visual.atmosphere` | `none` / `snow` / `rain` / `dust` | — | `none` |
| `visual.parallaxStrength` | `0–100` | `5` | `0` |
| `visual.kenBurns` | `boolean` | — | `false` |
| **场景视觉预设卡片** | 4 套内置（默认通透 / 暗夜影院 / 雨夜蓝调 / 胶片暖雾）+ 云端/本机预设一键应用、命名保存、覆盖、删除 | — | — |

#### 页签 4：智能、时段情景与主题联动
- `smart.fpsLimit`：`15 / 30 / 60`（默认 `30`）
- `smart.autoReadability`：自动亮度可读性补偿（默认 `true`）
- `smart.nightSoftDim`：深夜时段柔和压暗（默认 `false`）
- `smart.themeFollow`：`off` / `wallpaper`（WCAG ≥ 4.5:1 对比度钳位，默认 `off`）
- `scenes`（白天/夜晚自动情景）：开关、`dayStart`（0–23，默认 7）、`nightStart`（0–23，默认 19）、白天/夜晚各自绑定的片单源与视觉预设。

#### 页签 5：着色器、存储状态与备份诊断
- 顶部**存储状态卡片**：明确列出当前身份、数据落盘位置（云端 D1 vs 本机 `localStorage`）、云端修订号 / 本机字节占比、一键「合并本机数据到云端」（站长可见）。
- 3 套内置 GLSL 着色器一键试播 + 快速新建/试播入口（站长可跳转 `#/studio?tab=shaders` 使用大屏代码工坊）。
- 脱敏 JSON 导出 / 导入（支持 `wallpaper-gallery-config` v1/v2 与 `folia-wallpaper-enhanced-config` 兼容迁移）与运行诊断日志。

---

## 8. 视觉合成管线、设计系统、快捷键与响应式规范

### 8.1 视觉合成管线与数学公式

放映台渲染器 `StageRenderer` 按严格 Z-Index 顺序合成 7 层：

```text
z-7  全屏时钟覆层 / 放映控制胶囊 / 底部胶片抽屉（交互与文字层）
z-6  前景氛围粒子 Canvas 2D（snow: 60 粒 / rain: 75 粒 / dust: 45 粒，pointer-events: none）
z-5  暗角遮罩 + 文案/时钟区局部渐变遮罩（vignette + textBandOverlay）
z-4  胶片颗粒 SVG 噪点层（mix-blend-mode: overlay，opacity = filmGrain / 100 * 0.42）
z-3  冷暖色温混合层（mix-blend-mode: soft-light）+ 全局压暗层（dimOverlay）
z-2  双缓冲舞台容器 Stage（CSS filter + transform，承载当前层与退场层）
       ├── Front Layer（新层：image / video / blur-fill / WebGL shader）
       └── Outgoing Layer（旧层：转场 transitionMs 结束后立即 dispose）
z-1  静态兜底底色（#0c0e14 + 首屏 featured.webp 占位）
```

关键计算公式（统一存放于 `dist/js/shared/visual-profile.mjs`）：
1. **有效压暗叠加与钳位**：
   - 自动亮度补偿：`autoDimExtra = autoReadability && luma > 0.32 ? Math.min(55, Math.round((luma - 0.32) * 80)) : 0`
   - 深夜柔和压暗：`nightDimExtra = !nightSoftDim ? 0 : (h >= 22 || h < 6 ? 18 : (h >= 19 || h < 7 ? 8 : 0))`
   - 最终总压暗：`effectiveDim = clamp(visual.dim + (tuning.dimOffset ?? 0) + autoDimExtra + nightDimExtra, 0, 92)`
2. **过扫描防黑边（Overscan）**：
   - `blurOverscan = blurPx > 0 ? Math.min(0.12, blurPx * 0.004) : 0`
   - `parallaxOverscan = parallaxStrength > 0 ? (parallaxStrength / 100) * 0.065 : 0`
   - `kenBurnsExtra = kenBurns && isImage ? (0.035 + 0.035 * Math.sin(phase)) : 0`
   - `scale = 1 + blurOverscan + parallaxOverscan + kenBurnsExtra`
   - 视差阻尼：`pointer += (target - pointer) * Math.min(1, dtSec * 8)`，暂停/移动端/减动效强制归零。
3. **5 种切图转场**：
   - `fade`：`opacity 0 → 1`
   - `zoom-fade`：`opacity 0 → 1` + `scale(1.06) → scale(1)`
   - `blur-fade`：`opacity 0 → 1` + `blur(14px) → blur(0)`
   - `slide-up`：`opacity 0 → 1` + `translate3d(0, 3.5%, 0) → translate3d(0, 0, 0)`
   - `none`：立即切换，0ms 延迟。
4. **WCAG 主题色钳位**：
   - 从当前壁纸 `visual.palette` 提取最饱和主色 → 转 HSL → 钳位 `S ∈ [0.45, 0.85]`、`L ∈ [0.74, 0.86]` → 计算对暗色底 `#101116` 的相对亮度对比度；若 `< 4.5`，按步长 `+0.03` 提升 `L` 至 `≥ 4.5`（失败回退 `#c9c4ff`），写入 `--accent` 与 `--accent-strong`。

### 8.2 视觉设计系统（Design Tokens）

| Token | 默认值 | 用途 |
| --- | --- | --- |
| `--bg` / `--bg-elevated` | `#0d0f15` / `#151822` | 页面底色与卡片/导航表面 |
| `--surface-glass` | `rgba(18, 21, 31, 0.72)` + `backdrop-filter: blur(16px)` | 放映控制胶囊、胶片条、设置抽屉、弹出筛选器 |
| `--line` / `--line-strong` | `rgba(255,255,255,0.09)` / `rgba(255,255,255,0.18)` | 柔和边框与焦点态 |
| `--text` / `--muted` | `#f4f4fa` / `#a4a8bc` | 主文本与次要信息 |
| `--accent` / `--accent-strong` | `#c9c4ff` / `#b2a6ff` | 主交互色（支持壁纸主题联动） |
| `--cloud-badge` / `--local-badge` | `#7ee7c4`（翡翠青）/ `#f6c47e`（暖琥珀） | 明确区分「云端 D1 同步」与「本机浏览器存储」状态微标 |
| `--danger` | `#f87171` | 全站拉黑、删除、清空等破坏性操作 |
| **Z-Index 层级表** | `10` 吸顶导航、`20` 底部批量条、`30` 筛选弹出层、`50` Toast、`100` 顶层模态/抽屉（`<dialog>` 使用原生 Top Layer）、`900` 降级全屏层 | 严禁任意写 `9999` 破坏层叠 |

### 8.3 全站无冲突键盘快捷键矩阵

当焦点位于 `input` / `textarea` / `select` / `[contenteditable]` 时，仅 `Esc` 可用于退出焦点，其余字母/数字键一律放行原生输入：

| 按键 | `#/stage` 放映台 / 全屏 | `#/library` 壁纸库 | `ViewerLightbox` 详情弹窗 | `#/studio` 快速评审台 |
| --- | --- | --- | --- | --- |
| `Space` | 暂停 / 继续轮播 | 原生滚动 | 视频播放/暂停 | 暂停 / 继续视频 |
| `←` / `→` | 上一张 / 下一张 | — | 上一组 / 下一组 | 上一张 / 跳过下一张 |
| `Q` | 展开 / 收起胶片队列 | — | — | — |
| `S` | 打开 / 关闭放映设置抽屉 | 打开 / 关闭放映设置抽屉 | — | — |
| `F` | 收藏 / 取消收藏 | — | 收藏 / 取消收藏 | 收藏 / 取消收藏 |
| `Shift+F` | 进入 / 退出全屏放映 | — | — | — |
| `L` | 锁定 / 解锁当前壁纸 | — | — | — |
| `B` | 拉黑/隐藏并跳过 | — | 拉黑/隐藏并跳下一组 | 全站拉黑并自动下一张 |
| `A` | 循环切换氛围粒子 | — | — | — |
| `/` | 跳转壁纸库并聚焦搜索 | 聚焦搜索框 | — | — |
| `1`–`5` / `0` | 全屏且站长态快捷打星/清星 | — | 站长快捷打星/清星 | 站长打星并自动下一张 / 清星 |
| `T` | — | — | 展开精调与标签栏 | 聚焦行内标题/标签输入 |
| `Z` | — | — | — | 撤销上一次评审动作 |
| `Esc` | 依次关闭抽屉 → 队列 → 退出全屏 | 关闭筛选浮层 / 清空多选 | 关闭详情弹窗 | 退出当前评审编辑框 |

### 8.4 移动端与触控手势规范（`≤ 710px`）

- 顶部导航精简为品牌图标 + 右上角状态/设置按钮，底部固定紧凑 4 格标签栏（`放映台` / `壁纸库` / `合集` / 站长态 `工作台`），适配安全区 `env(safe-area-inset-bottom)`。
- 放映台支持**左右滑动手势**（水平位移 `> 48px` 且大于垂直位移 1.5 倍触发上/下一张）、**单击画面**切换控制胶囊显隐、**双击画面**快速收藏（带中心心形轻动效）。
- 放映设置抽屉与筛选弹出层在移动端统一切换为**底部圆角抽屉（Bottom Sheet）**，单手拇指可达。
- 移动弱网与 `prefers-reduced-motion: reduce` 自动降低默认动效、禁用视差与粒子，并给出可手动覆写的温和提示。

---

## 9. 前端零构建模块化架构与目录规划

### 9.1 前后端逻辑架构

```mermaid
flowchart TD
  subgraph LocalTools["本机离线与管理脚本"]
    BUILD["scripts/build-catalog.py (离线视觉特征 w/h/luma/hue/palette)"]
    LOGIN["wallpaper-admin.cmd / scripts/admin-login.py (Wrangler 一次性票据)"]
  end

  subgraph Edge["Cloudflare Edge (wallpaper.submergepsc.asia)"]
    WORKER["worker/index.mjs"]
    AUTH["worker/auth.mjs (resolvePrincipal -> AuthPrincipal)"]
    PUB["worker/handlers/public-state.mjs (公开状态 + L2 目录裁剪)"]
    ME["worker/handlers/me-sync.mjs (/api/me/* 个人云端同步)"]
    ADMIN["worker/handlers/admin-curation.mjs (/api/admin/* 全站策展)"]
    AUTHAPI["worker/handlers/auth-routes.mjs (/api/auth/* + 未来登录扩展点)"]
    D1[("Cloudflare D1 WALLPAPER_DB (0001 + 0002 + 0003)")]
    ASSETS["Workers Static Assets (./dist)"]
    R2[("Cloudflare R2 r2.submergepsc.asia")]

    WORKER --> AUTH
    WORKER --> PUB
    WORKER --> ME
    WORKER --> ADMIN
    WORKER --> AUTHAPI
    WORKER --> ASSETS
    AUTH <--> D1
    PUB <--> D1
    ME <--> D1
    ADMIN <--> D1
    AUTHAPI <--> D1
  end

  subgraph Browser["浏览器 SPA (零构建原生 ESM)"]
    ROUTER["router.mjs (Hash + Query 路由)"]
    AUTHCLIENT["state/auth.mjs (AuthClient 适配层 + #auth-slot)"]
    STORE["state/store.mjs (云端/本机双层状态机 + 合并向导)"]
    V_STAGE["views/stage-view.mjs (#/stage 放映台)"]
    V_LIB["views/library-view.mjs (#/library 壁纸库)"]
    V_COL["views/collections-view.mjs (#/collections 合集与收藏)"]
    V_STUDIO["views/studio-view.mjs (#/studio 站长工作台 + 快速评审台)"]
    OVERLAY["ui/ (ViewerLightbox + SettingsDrawer + Toast + Shortcuts)"]

    ROUTER --> V_STAGE
    ROUTER --> V_LIB
    ROUTER --> V_COL
    ROUTER --> V_STUDIO
    AUTHCLIENT --> STORE
    STORE --> V_STAGE
    STORE --> V_LIB
    STORE --> V_COL
    STORE --> V_STUDIO
    STORE --> OVERLAY
  end

  Browser <-->|"/api/auth/* /api/gallery-state /api/me/* /api/admin/*"| WORKER
  V_STAGE -->|"原片 MP4 / 原图"| R2
  V_LIB -->|"悬停 preview-video"| R2
  OVERLAY -->|"原片 / 原图"| R2
  LOGIN -->|"写入 D1 ticket"| D1
```

### 9.2 目标目录结构（基于现有 V1 平滑演进）

```text
wallpaper-gallery/
├── wrangler.jsonc
├── README.md
├── docs/
│   ├── DEVELOPMENT.md                     # 本 V2 权威开发设计文档
│   └── archive/
│       └── DEVELOPMENT_V1.md              # V1 历史归档
├── migrations/
│   ├── 0001_wallpaper_ratings.sql         # 已有生产迁移（不可修改）
│   ├── 0002_enhanced_curation.sql         # 已有生产迁移（不可修改）
│   └── 0003_site_v2_sync.sql              # V2 新增：user_favorites / user_hidden / user_preferences
├── scripts/
│   ├── admin-login.py
│   └── build-catalog.py
├── worker/
│   ├── index.mjs                          # 顶层路由分发与统一异常处理
│   ├── auth.mjs                           # resolvePrincipal()、Cookie 签发/注销、能力校验、未来 Provider 注册表
│   ├── http.mjs                           # JSON/体积限制/Origin/no-store 响应工具
│   ├── catalog.json                       # 构建生成的服务端目录副本
│   └── handlers/
│       ├── auth-routes.mjs                # GET /api/auth/session, POST /api/auth/logout, 预留 501 扩展槽
│       ├── public-state.mjs               # GET /catalog.js, /api/catalog, /api/gallery-order, /api/gallery-state
│       ├── me-sync.mjs                    # /api/me/*（收藏、个人隐藏、个人轮播与画廊偏好、本机合并导入）
│       ├── admin-curation.mjs             # /api/admin/*（评分、全站黑名单、元数据、合集、预设、着色器、全站默认、策略）
│       └── import-curation.mjs            # 全量配置导入事务与 Folia 格式兼容
├── dist/
│   ├── index.html                         # 精简语义壳层 + 4 视图挂载容器 + 顶栏 #auth-slot + 浮层骨架
│   ├── gallery.js                         # 入口引导（import ./js/app.mjs）
│   ├── catalog.js                         # Worker 动态拦截输出
│   ├── gallery-order.mjs                  # 默认精选序列
│   ├── styles/
│   │   ├── tokens.css                     # Design Tokens、字体、颜色、毛玻璃与响应式断点
│   │   ├── shell.css                      # 顶栏、底部移动导航、视图切换过渡、状态徽章、Toast
│   │   ├── stage.css                      # 全视口放映台、控制胶囊、胶片抽屉、全屏时钟与设置抽屉
│   │   ├── library.css                    # 单排筛选栏、弹出筛选器、双模式卡片、悬浮批量条、详情弹窗
│   │   ├── collections.css                # 4 宫格合集拼贴卡片墙、收藏与黑名单中心
│   │   └── studio.css                     # 站长工作台仪表盘、快速评审台、着色器代码工坊
│   └── js/
│       ├── app.mjs                        # 根组装：AuthClient + GalleryStore + Router + Shortcuts
│       ├── router.mjs                     # Hash 路由解析、Query 同步、权限守卫与旧锚点重定向
│       ├── shared/                        # 纯函数层（Node / Worker / 浏览器三端共享，零 DOM 依赖）
│       │   ├── schema.mjs                 # 数据清洗、默认值、V2 策略与范围常量
│       │   ├── catalog.mjs                # 目录去重索引与 URL 构造
│       │   ├── collections.mjs            # 智能合集规则求值、色相匹配、4 宫格封面选取
│       │   ├── scheduler.mjs              # 洗牌袋/评分加权/色系/确定性/顺序调度 + 200 条历史栈
│       │   ├── rotation-timer.mjs         # 定时/媒体周期/每小时计时器 + 暂停累计
│       │   ├── media-plan.mjs             # 原片优先/智能/省流媒体计划与 4 级降级链
│       │   ├── visual-profile.mjs         # 压暗合成公式、过扫描、WCAG 主题色钳位、4 套内置预设
│       │   ├── builtin-shaders.mjs        # 3 套内置 GLSL 着色器
│       │   ├── shader-source.mjs          # GLSL 安全与语法前置校验
│       │   └── media.mjs                  # `<video>` 彻底销毁工具
│       ├── state/
│       │   ├── api.mjs                    # fetch 封装与错误对象
│       │   ├── auth.mjs                   # AuthClient（会话拉取、能力判断、登录扩展点适配）
│       │   ├── local-store.mjs            # localStorage v2 读写、v0/v1 无损迁移、跨标签 storage 同步
│       │   ├── store.mjs                  # 统一真源：云端/本机分层合并、串行写队列、乐观回滚、本机合并检测
│       │   └── config-transfer.mjs        # v2 导入导出 + folia-wallpaper-enhanced 兼容转换
│       ├── carousel/
│       │   ├── stage-renderer.mjs         # 7 层视觉合成器、双缓冲切换、粒子、视差、Ken Burns、主题跟随
│       │   ├── shader-renderer.mjs        # WebGL 编译、帧率节流与上下文释放
│       │   ├── controller.mjs             # 放映台主控、胶片队列、全屏 + Wake Lock、手势与暂停协调
│       │   ├── settings.mjs               # 5 页签放映设置抽屉主控
│       │   ├── settings-fields.mjs        # 表单控件与可视化构图焦点选择器组件
│       │   └── settings-library.mjs       # 第 5 页签着色器试播、备份导入导出与诊断
│       ├── views/
│       │   ├── nav-shell.mjs              # 顶部导航、移动底栏、#auth-slot 账号菜单、本机合并横幅
│       │   ├── stage-view.mjs             # #/stage 视图生命周期包装
│       │   ├── library-view.mjs           # #/library 极简主栏、高级筛选浮层、卡片网格、分页与批量条
│       │   ├── collections-view.mjs       # #/collections 收藏/合集拼贴/屏蔽中心与合集编辑器
│       │   ├── studio-view.mjs            # #/studio 站长工作台（概览/批量/发布/着色器/策略）
│       │   └── triage-deck.mjs            # #/studio 键盘流快速评审台
│       └── ui/
│           ├── viewer-dialog.mjs          # 全局沉浸详情弹窗与可折叠单张精调侧栏
│           ├── toast.mjs                  # 可撤销通知条
│           └── shortcuts.mjs              # 分上下文全局快捷键路由器
└── tests/
    ├── unit/                              # Node 内置测试：schema/catalog/scheduler/timer/visual/config-transfer
    └── worker/                            # Worker 路由、AuthPrincipal、/api/me/*、/api/admin/*、0003 迁移契约测试
```

---

## 10. 数据库增量迁移（0003）与全量 REST API 契约

### 10.1 D1 增量迁移脚本：`migrations/0003_site_v2_sync.sql`

> **铁律**：`0001_wallpaper_ratings.sql` 与 `0002_enhanced_curation.sql` 已部署至生产 D1，**严禁修改**。本迁移严格采用增量 `CREATE TABLE IF NOT EXISTS`，且所有个人云端表从第一天起自带 `user_id` 复合主键（V2 站长写入 `'owner'`），彻底兼容未来多用户登录扩展！

```sql
-- V2 增量迁移：站长及未来登录用户的个人云端同步表（多租户预留 user_id）

-- 1. 个人云端收藏表（V2 站长使用 user_id = 'owner'，未来登录用户使用各自 UUID）
CREATE TABLE IF NOT EXISTS user_favorites (
  user_id TEXT NOT NULL,
  wallpaper_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, wallpaper_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_user_favorites_user_time
  ON user_favorites (user_id, created_at DESC);

-- 2. 个人云端隐藏/屏蔽表（区分于全站下架表 wallpaper_blacklist，仅影响本人）
CREATE TABLE IF NOT EXISTS user_hidden (
  user_id TEXT NOT NULL,
  wallpaper_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, wallpaper_id)
) STRICT;

-- 3. 个人云端偏好键值表
--    支持 key: 'carousel_config' | 'gallery_prefs' | 'per_wallpaper_tuning'
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, key)
) STRICT;

-- 4. 扩展 site_settings 公开策略默认值（保留已有值不覆盖，未写入的新字段在代码层 merge 默认值）
INSERT OR IGNORE INTO site_settings (key, value_json) VALUES
  ('public_policy', '{"ratingVisibility":"order-only","catalogBlacklistFilter":true,"showOwnerFavorites":false}');
```

### 10.2 浏览器 `localStorage` Schema v2

统一键名：`wallpaper-archive:state:v2`。启动时按如下顺序自动无损升级：
1. 若无 `state:v2`，先读取 `wallpaper-archive:state:v1`（V1 完整结构）与 `wallpaper-archive:favorites`（V0 旧结构）并去重合并为 v2 写入，原旧键不删除以支持回退。
2. 字段精简清晰：

```ts
interface LocalStateV2 {
  schemaVersion: 2;
  updatedAt: number;
  mergedToCloudAt: number | null;              // 最近一次合并到云端 D1 的时间戳
  favorites: string[];                         // 访客本机收藏
  localHidden: string[];                       // 访客本机隐藏（由 v1.localBlacklist 迁移）
  localCollections: ManualCollection[];        // 访客本机手动合集
  localSmartCollections: SmartCollection[];    // 访客本机智能合集
  localMeta: Record<string, { title?: string; customTags?: string[] }>;
  localTuning: Record<string, PerWallpaperTuning>;
  localPresets: VisualPreset[];
  localShaders: CustomShader[];
  carouselOverride: Partial<CarouselConfig> | null;
  galleryPrefs: GalleryPrefsV2;
  history: string[];                           // 最近轮播浏览历史（上限 200 条）
}

interface GalleryPrefsV2 {
  paginationMode: 'matrix' | 'load-more';
  rowsPerPage: 4 | 6 | 8 | 10;
  defaultMedia: 'all' | 'video' | 'image' | 'shader';
  defaultSort: 'rating' | 'featured' | 'desc' | 'asc' | 'hue';
  hoverPreview: boolean;
  curationMode: boolean;                       // 站长策展模式开关（默认 true）
  reorderOnRate: boolean;                      // 卡片打星后是否立即重排（默认 false 防跳动）
}
```

### 10.3 全量 REST API 契约（分 4 个清晰命名空间）

所有 `/api/*` 默认响应头：`Cache-Control: private, no-store`、`X-Content-Type-Options: nosniff`。除登录票据入口仅允许 `http://127.0.0.1:<port>` Origin 外，所有非 `GET` 写接口均强制校验 `Origin === url.origin` 与 `Content-Type: application/json`。

#### A. 认证与会话命名空间 `/api/auth/*`（兼保留旧登录路径）

| 端点 | 鉴权 | 说明与响应 |
| --- | --- | --- |
| `GET /api/auth/session` | 公开 | 返回脱敏身份对象：`{ principal: AuthPrincipal, providers: [] }`（访客返回 `authenticated: false, role: "guest"`；站长返回 `authenticated: true, userId: "owner", role: "owner", sessionExpiresAt, capabilities`；`providers` 为未来启用的登录方式数组，V2 返回 `[]`） |
| `POST /api/admin/login` | 本机票据 | 保持现有 `wallpaper-admin.cmd` 无密登录完全兼容，签发 `__Host-wallpaper-admin` 7 天 Cookie 并 `303` 重定向至 `/#/stage` |
| `POST /api/auth/logout`<br>`POST /api/admin/logout` | 已登录 | 撤销当前 D1 会话记录并清除 Cookie，返回 `204` |

#### B. 公开只读命名空间（无需登录）

| 端点 | 说明与响应 |
| --- | --- |
| `GET /catalog.js` & `GET /api/catalog` | 若 `public_policy.catalogBlacklistFilter === true` 且非管理员，自动剔除 D1 `wallpaper_blacklist` 条目；管理员获取全量目录 |
| `GET /api/gallery-order` | 保留向后兼容，返回 `{ order: string[] }` |
| `GET /api/gallery-state` | 公开引导全量包：`{ revision, publicPolicy, order, ratingTiers?, ratings?, meta, collections, smartCollections, ownerFavorites?, presets, shaders, carouselDefault }`。按 `publicPolicy` 严格脱敏：`ratingVisibility === 'order-only'` 时不下发 `ratings` / `ratingTiers`；`showOwnerFavorites === true` 时附加公开只读的 `ownerFavorites` 列表 |

#### C. 个人云端同步命名空间 `/api/me/*`（要求 `capabilities.cloudSyncPersonal === true`）

> **设计亮点**：V2 本期站长（`user_id='owner'`）即刻享受全部 `/api/me/*` 个人云端同步；未来普通用户登录后（`role='user'`）无需修改任何一行 API，直接天然拥有同款个人云端同步！

| 端点 | 请求体（体积上限） | 返回体 |
| --- | --- | --- |
| `GET /api/me/state` | 无 | `{ userId, favorites: string[], hidden: string[], carouselConfig: CarouselConfig \| null, galleryPrefs: GalleryPrefsV2 \| null }` |
| `PUT /api/me/favorites` | `{ id: string, favorite: boolean }`（4 KB） | `{ favorites: string[] }` |
| `POST /api/me/favorites/batch` | `{ ids: string[], favorite: boolean }`（≤500 条，64 KB） | `{ updated, favorites: string[] }` |
| `PUT /api/me/hidden` | `{ id: string, hidden: boolean }`（4 KB） | `{ hidden: string[] }` |
| `POST /api/me/hidden/batch` | `{ ids: string[], hidden: boolean }`（≤500 条，64 KB） | `{ updated, hidden: string[] }` |
| `PUT /api/me/preferences` | `{ key: 'carousel_config' \| 'gallery_prefs', value: object \| null }`（32 KB，`null` 表示清除覆盖还原全站默认） | `{ key, value }` |
| `POST /api/me/sync-local` | `{ favorites?: string[], hidden?: string[], promoteHiddenToGlobal?: boolean, collections?: [], smartCollections?: [], presets?: [], shaders?: [] }`（128 KB） | 单事务合并本机暂存数据进云端（`promoteHiddenToGlobal` 仅 `curateSite` 允许），返回合并汇总 `{ merged: { favorites, hidden, globalBlacklist, collections, ... }, meState, adminState? }` |

#### D. 站长全站策展命名空间 `/api/admin/*`（要求 `capabilities.curateSite === true`）

| 端点 | 说明（沿用并增强 V1） |
| --- | --- |
| `GET /api/admin/state` | 一次性返回站长完整引导态：`{ admin: true, principal, catalog, me: MeState, revision, ratings, blacklist, meta, collections, smartCollections, presets, shaders, carouselDefault, publicPolicy, order }`（与旧版字段完全向下兼容） |
| `GET /api/admin/ratings` | 向后兼容保留 |
| `PUT /api/admin/ratings` & `POST /api/admin/ratings/batch` | 单张/批量 1–5 星或清星 |
| `PUT /api/admin/blacklist` & `POST /api/admin/blacklist/batch` | 单张/批量全站黑名单拉黑或恢复 |
| `PUT /api/admin/meta` & `POST /api/admin/meta/batch` | 单张标题、标签、单张精调 / 批量增删标签 |
| `PUT /api/admin/collections` / `DELETE /api/admin/collections/:id` / `POST /api/admin/collections/:id/items` | 官方/私有手动合集管理 |
| `PUT /api/admin/smart-collections` / `DELETE /api/admin/smart-collections/:id` | 官方/私有智能合集管理 |
| `PUT /api/admin/presets` / `DELETE /api/admin/presets/:id` | 官方/私有场景视觉预设管理 |
| `PUT /api/admin/shaders` / `DELETE /api/admin/shaders/:id` | 官方/私有自定义 GLSL 着色器管理 |
| `PUT /api/admin/carousel-default` | 发布站长配置为全站访客默认放映配置 |
| `PUT /api/admin/policy` | 更新 `public_policy`（`ratingVisibility`: `order-only \| tier-only \| exact`、`catalogBlacklistFilter`: `boolean`、`showOwnerFavorites`: `boolean`） |
| `POST /api/admin/import` | 管理员批量导入脱敏 JSON（支持 `wallpaper-gallery-config` 与 `folia-wallpaper-enhanced-config`） |

---

## 11. 未来登录系统拓展接口预留（仅设计契约，本期不实现）

> **明确范围声明**：本节所有多用户登录、注册、OAuth、Passkey、跨设备配对码及 `0004` 数据库表**均属于未来扩展规划，V2 本期不编写登录表单、不注册认证路由处理器、不执行 `0004` 迁移**。V2 本期仅完成以下 4 个零成本“插座级”预留，确保将来接入登录功能时无需重构现有业务：

### 11.1 本期需要落实的 4 个“插座级”预留点（成本极低，收益巨大）

1. **Worker 侧统一主体解析 `resolvePrincipal(request, env)`（`worker/auth.mjs`）**：
   - 将所有路由鉴权从裸布尔 `isAdmin()` 升级为解析 `AuthPrincipal` 对象，并按 `principal.capabilities`（`cloudSyncPersonal` / `curateSite` / `managePolicy`）做权限判断。
   - 预留 `AuthProviderRegistry` 链式解析顺序：先查未来多用户会话 Cookie（`__Host-wallpaper-session`，本期未启用跳过），再查现有站长票据会话 Cookie（`__Host-wallpaper-admin`）。
2. **D1 侧个人数据表原生带 `user_id`（`migrations/0003_site_v2_sync.sql`）**：
   - `user_favorites`、`user_hidden`、`user_preferences` 全部以 `(user_id, ...)` 为复合主键，本期站长固定写 `'owner'`，未来新用户零改表直接入库。
3. **API 侧拆清 `/api/me/*` 与 `/api/admin/*` 与 `/api/auth/session`**：
   - 个人云端行为全走 `/api/me/*`；全站公共策展全走 `/api/admin/*`；前端首屏通过 `GET /api/auth/session`（或随 `/api/admin/state` 附带）获知当前 `AuthPrincipal` 和已启用的 `providers` 列表。
4. **前端 `AuthClient` 抽象与顶栏 `<div id="auth-slot">` 插槽（`dist/js/state/auth.mjs`）**：
   - UI 层只消费 `auth.principal`、`auth.canSyncCloud`、`auth.canCurateSite`、`auth.providers`，绝不写死“管理员才配同步收藏”这类耦合判断。
   - 顶栏右侧固定保留 `<div id="auth-slot">`：本期 `providers.length === 0` 时显示低调「访客 · 本机存储」徽章；未来只要后端 `/api/auth/session` 返回非空 `providers`（如 `['passkey', 'github']`），该插槽即自动渲染「登录」按钮并拉起对应登录流。

### 11.2 未来登录拓展契约蓝图（供未来专项实现直接对接，本期不实现）

#### 预留认证协议接口（`/api/auth/*`）

| 预留路径 | 适用登录方案 | 契约说明 |
| --- | --- | --- |
| `GET /api/auth/providers` | 全部 | 返回已启用的登录方式与公开配置（不含任何密钥） |
| `POST /api/auth/passkey/register/options` & `verify` | WebAuthn / Passkey（推荐未来首选） | 无密码硬件/指纹/Windows Hello 登录 |
| `POST /api/auth/passkey/login/options` & `verify` | WebAuthn / Passkey | 验证断言并签发 `__Host-wallpaper-session` Cookie |
| `GET /api/auth/oauth/:provider/start` & `callback` | GitHub / Google OAuth 2.0 + PKCE | 含 CSRF `state` Cookie 校验与 `PKCE` 挑战 |
| `POST /api/auth/login` & `POST /api/auth/register` | 账号密码 / 邮箱验证码（可选） | 密码采用 Workers 原生 `PBKDF2-SHA256`（高迭代 + 随机盐），并配 Turnstile/限流防爆破 |
| `POST /api/auth/pair/create` & `POST /api/auth/pair/redeem` | 站长手机端免脚本登录（极实用！） | 已在电脑用 `wallpaper-admin.cmd` 登录的站长生成 60 秒一次性 6 位配对码/二维码，手机扫码兑换独立会话，全程不暴露 Wrangler 凭据 |
| `GET /api/auth/sessions` & `DELETE /api/auth/sessions/:id` | 多设备会话管理 | 查看已登录设备（User-Agent 脱敏摘要、最后活跃时间）并支持远端踢下线 |

#### 未来数据库扩展参考蓝图（`migrations/0004_multi_user_auth.sql`，本期不创建、不执行）

```sql
-- 仅供未来登录专题参考，V2 本期不创建以下表：
-- users (id TEXT PRIMARY KEY, role TEXT CHECK (role IN ('user', 'owner')), display_name TEXT, status TEXT, created_at INTEGER)
-- user_identities (id TEXT PRIMARY KEY, user_id TEXT, provider TEXT, provider_subject TEXT, credential_json TEXT, created_at INTEGER)
-- user_sessions (id TEXT PRIMARY KEY, token_digest TEXT UNIQUE, user_id TEXT, device_label TEXT, expires_at INTEGER, revoked_at INTEGER)
-- user_collections (id TEXT PRIMARY KEY, user_id TEXT, kind TEXT CHECK (kind IN ('manual', 'smart')), name TEXT, payload_json TEXT, updated_at INTEGER)
-- 初始化时插入保留站长行：INSERT INTO users (id, role, display_name, status) VALUES ('owner', 'owner', '站长', 'active');
```

#### 安全硬约束（未来实现登录时必须遵守）
- 所有认证会话一律使用随机 256-bit Token，D1 只存 `SHA-256` 摘要，Cookie 强制 `__Host-` 前缀 + `HttpOnly; Secure; SameSite=Lax`（OAuth 回调场景）或 `SameSite=Strict` + 显式 `Origin` 校验。
- 站长角色 `owner` 与普通注册用户 `user` 严格隔离，新注册账号默认且只能为 `role = 'user'`，绝不开放自助提权。
- 登录成功后复用 V2 已建好的 `POST /api/me/sync-local` 合并向导，普通用户同样可以把登录前在本机浏览器点过的收藏和隐藏一键导入自己的云端空间！

---

## 12. 性能预算、安全威胁模型与故障降级矩阵

### 12.1 性能预算门禁

| 指标 | 目标上限 | 保障措施 |
| --- | --- | --- |
| 首屏 LCP（`#/stage`） | ≤ 1.5s（桌面宽带） | 静态同源 `assets/featured.webp` 立即占位首帧，随后异步并入高清原片 MP4 平滑淡入，避免等视频下载完成才出图 |
| 活跃视频解码器 | 正常 ≤ 1，切换瞬间 ≤ 2；离开 `#/stage` 进入 `#/library` 时放映台视频立即暂停释放预加载 | 单一媒体协调器严格调用 `releaseVideo()`（`pause + removeAttribute('src') + load`） |
| 后台/非活动视图能耗 | 0 次 `requestAnimationFrame` 唤醒 | 页面不可见、非 `#/stage` 路由、弹窗/抽屉打开或暂停时彻底停止 rAF 与计时器 |
| 筛选与智能合集耗时 | 257 条 < 5 ms；10,000 条压测 p95 < 50 ms | 预归一化索引字符串、`Set` 查表、搜索输入 120ms 防抖 |
| 内存与 WebGL 上下文 | 100 次连续视频/GLSL 混播切换无活跃节点与 WebGL Context 增长 | 严格 `dispose()` + `WEBGL_lose_context` |
| D1 写入节流 | 站长连续拖动调色滑块每 `600ms` 合并为 1 次 `PUT /api/me/preferences` | 防抖合并写入，避免单次拖动产生数十次 D1 写请求 |

### 12.2 安全威胁模型

| 威胁面 | 防护措施 |
| --- | --- |
| **越权写入 / CSRF** | `/api/me/*` 与 `/api/admin/*` 全量校验未过期 D1 会话摘要、对应 `capabilities` 位、`Origin === url.origin`、`Content-Type: application/json` 及字节上限 |
| **XSS 注入** | 全面禁止 `innerHTML` 拼接动态文本；自定义标题、标签、合集名、导入 JSON 全部经过 `schema.mjs` 长度与类型白名单清洗并用 `textContent` 渲染 |
| **恶意 GLSL 着色器** | 源码 ≤ 16 KB，白名单 uniform，编译错误安全拦截，`webglcontextlost` 捕获并自动回退静态封面 |
| **隐私与目录泄露** | 管理员全站黑名单在 Worker `/catalog.js` 与 `/api/catalog` 层直接裁剪；评分与站长收藏严格受 `public_policy` 控制 |
| **存储与批量膨胀** | SQL 参数化 `.bind()` + `STRICT` + `CHECK` 约束；批量接口单次 ≤ 500 条；`localStorage` 写入前校验 ≤ 512 KB |

### 12.3 故障与边界降级矩阵

| 异常场景 | 预期降级行为 |
| --- | --- |
| **Cloudflare D1 暂时不可用（503）** | 站点自动降级为只读静态浏览模式（仍可看壁纸库与基础放映），顶部低调提示「云端同步暂时不可用，当前以只读模式浏览」，不白屏崩溃 |
| **单个 R2 原片 404 或浏览器编码不兼容** | 放映台按 `original-video → preview-video → original-image → cover.webp` 自动回退；详情弹窗回退预览并保留「打开原文件」直链；连续 3 张全链路失败切回安全静态封面并停止死循环 |
| **浏览器禁用 `localStorage`（隐私模式/满额）** | 自动降级为会话内存态（`persisted = false`），页面照常运行并在诊断与提示条告知「当前浏览器限制本地存储，偏好仅本次有效」 |
| **同一浏览器多标签页同时操作** | 监听 `window.addEventListener('storage')` 同步访客本地状态；站长在切回标签页时若距上次同步超过 60 秒自动静默复核 `/api/admin/state` |
| **管理员 7 天会话中途过期** | 任意写接口返回 401 时立即回滚乐观 UI、清除管理员状态、重拉访客安全目录，并弹出明确重登引导 |

---

## 13. 从 V1 平滑演进至 V2 的分阶段路线与验收测试矩阵

### 13.1 分阶段演进路线

基于仓库现有 V1 成果（`worker/`、`dist/js/`、`tests/` 均已搭好基础），采用 **5 阶段平滑增量改造**，每阶段独立可测、可部署、可回滚：

#### Phase 1 — 存储统一、云端个人同步与登录扩展底座（最高优先，直接解决当前割裂感）
- [ ] **1.1** 新增 `migrations/0003_site_v2_sync.sql`（`user_favorites`、`user_hidden`、`user_preferences`、`public_policy` 扩展），本地 `--local` 验证迁移与旧表无损。
- [ ] **1.2** 抽离 `worker/auth.mjs`（`resolvePrincipal` 返回 `AuthPrincipal` 及 `capabilities`）、`worker/handlers/auth-routes.mjs`（`GET /api/auth/session` + `POST /api/auth/logout`）、`worker/handlers/me-sync.mjs`（`/api/me/*` 全量个人云端同步与 `POST /api/me/sync-local` 合并事务）。
- [ ] **1.3** 升级 `worker/handlers/public-state.mjs` 与 `admin-curation.mjs`：支持 `public_policy` 三项开关（`ratingVisibility` / `catalogBlacklistFilter` / `showOwnerFavorites`），`GET /api/admin/state` 附带 `principal` 与 `me` 状态。
- [ ] **1.4** 前端新增 `dist/js/state/auth.mjs`，升级 `local-store.mjs`（v0/v1 → v2 无损迁移）与 `store.mjs`（站长收藏/偏好/个人轮播配置自动同步 D1 + 600ms 防抖 + 首次登录本机合并向导）。
- [ ] **退出条件**：站长登录后点收藏、改轮播设置、切分页行数全部写入 D1，换无痕窗口重新登录后 100% 还原；旧 `0001`/`0002` 数据零损失；Worker 契约测试全通过。

#### Phase 2 — 全站 4 视图信息架构、顶部导航重构与无遮挡高清放映台
- [ ] **2.1** 实现 `dist/js/router.mjs`（`#/stage`、`#/library`、`#/collections`、`#/studio` + Query 同步 + 旧锚点 `#top`/`#wallpapers` 重定向）与 `views/nav-shell.mjs`（统一顶栏、移动底栏、`#auth-slot` 账号状态徽章、策展模式开关、本机合并横幅）。
- [ ] **2.2** 重构 `#/stage` 首页放映台：去除营销大字与常驻厚队列，升级为全视口无遮挡高清原片直播舞台（静态垫底无缝淡入 + `hd` 默认画质 + 精致悬浮控制胶囊 + 4 秒自动隐匿 + 底部按需滑出胶片抽屉）。
- [ ] **2.3** 升级全屏沉浸模式（3 秒隐藏光标与控制条、12/24h 极简时钟、Wake Lock 防息屏、移动端左右滑动与双击收藏手势）。
- [ ] **退出条件**：打开首页第一眼即全画幅清晰动态壁纸无遮挡；访客与站长顶栏及界面边界清晰直观；切换视图时放映台视频正确暂停零后台解码。

#### Phase 3 — 极简壁纸库、合集拼贴中心与可视化焦点详情弹窗
- [ ] **3.1** 重构 `#/library`：将三排工具栏压为「一行主栏 + 弹出式高级筛选器 + 激活筛选胶囊」，URL Query 双向同步；实现纯净欣赏卡片 vs 站长策展卡片（含 `Shift+Click` 区间多选、吸底悬浮批量条、打分防跳动可选重排）。
- [ ] **3.2** 实现 `#/collections` 独立页面：收藏主视图（显式标注云端/本机）、4 宫格拼贴封面合集墙、规则实时预览智能合集编辑器、屏蔽与黑名单中心。
- [ ] **3.3** 升级全局 `ViewerLightbox` 沉浸详情弹窗：主色板与亮度展示、可折叠单张精调侧栏与**可视化十字准星焦点选择器**。
- [ ] **退出条件**：壁纸库视觉清爽度显著提升，合集与黑名单管理归位，详情页可拖拽焦点精准解决 Hero 构图裁剪。

#### Phase 4 — 站长工作台（`#/studio`）与键盘快速评审台
- [ ] **4.1** 实现 `#/studio` 概览仪表盘（星级分布图、待审计数、会话有效期与 D1 修订号）与**键盘快速评审台（Quick Triage Deck）**（`1–5` 打星自动下一张、`B` 拉黑、`F` 收藏、`T` 改名打标、`Z` 撤销）。
- [ ] **4.2** 实现批量策展工作台、全站默认放映差异对照与一键发布器、大屏 GLSL 着色器工坊、公开策略开关面板与系统诊断。
- [ ] **退出条件**：匿名访客无法看到或访问 `#/studio`；站长可在快速评审台 1 分钟高效盲操评审数十张壁纸，并可对比差异一键发布全站默认轮播配置。

#### Phase 5 — 兼容导入、全量回归验收与 Cloudflare 生产发布
- [ ] **5.1** 完善 `config-transfer.mjs` 支持 v2 格式与 `folia-wallpaper-enhanced` 互导，补齐移动端适配与 `prefers-reduced-motion` 验证。
- [ ] **5.2** 运行全量自动化单元测试、Worker 契约测试与浏览器双视角（匿名访客 + 登录站长 + 移动端窄屏）端到端验收。
- [ ] **5.3** 生产按序执行 `0003` D1 迁移与 `wrangler deploy`，核验既有 247 条评分、新云端收藏同步与全站流量切量。

### 13.2 端到端验收测试矩阵（V2-T01 ~ V2-T24）

| 编号 | 测试场景 | 预期结果 | 层级 |
| --- | --- | --- | --- |
| **V2-T01** | 生产 D1 0003 增量迁移 | 既有 `wallpaper_ratings`（247 条）与 0002 表数据 100% 完好无损 | 集成 |
| **V2-T02** | 站长云端收藏跨浏览器同步 | 站长点收藏写 D1 `user_favorites`；清空 `localStorage` 或换无痕窗口重新登录后收藏完整保留 | E2E |
| **V2-T03** | 站长个人轮播自动同步 vs 全站发布 | 站长改轮播参数 600ms 后自动落 D1 个人配置，匿名访客仍看旧默认；点击「发布为全站默认」后访客同步更新 | 集成 / E2E |
| **V2-T04** | 首次登录本机数据合并向导 | 未登录时点收藏/隐藏，登录后弹出合并横幅；确认合并后入 D1 并清空本机冗余，刷新不再重复弹出 | E2E |
| **V2-T05** | 访客与站长边界隔离 | 匿名访问 `#/studio` 被拦截跳转；匿名调 `/api/me/*` 与 `/api/admin/*` 返回 401；顶栏明确显示「访客 · 本机存储」 | Worker / E2E |
| **V2-T06** | `AuthPrincipal` 能力鉴权预留 | `GET /api/auth/session` 返回标准 `principal` 与空 `providers`；`user_favorites`/`user_hidden`/`user_preferences` 严格按 `user_id` 隔离 | Worker |
| **V2-T07** | 访客策略三挡切换 | `order-only` 下访客收不到星级；切 `tier-only` / `exact` 后访客按策略获得筛选或角标；`showOwnerFavorites` 开关准确生效 | Worker / E2E |
| **V2-T08** | L2 目录黑名单裁剪 | 站长全站拉黑某壁纸后，匿名访客请求 `/catalog.js`、`/api/catalog` 与 `/api/gallery-state` 均完全不含该 ID | Worker |
| **V2-T09** | `#/stage` 全视口高清原片直播 | 桌面端首帧静态垫底后平滑淡入 `wallpaper` 原片 MP4；无营销大字遮挡；4 秒无操作自动隐匿控制胶囊 | E2E |
| **V2-T10** | 胶片队列按需滑出 | 默认不遮挡画面；按 `Q` 或点「队列」从底缘滑出，点击切换并可按 `Esc` 收起 | E2E |
| **V2-T11** | 全屏模式、时钟与 Wake Lock | 进入全屏 3 秒隐匿控制条与光标；极简时钟位置与 12/24h 切换正常；支持浏览器正确申请并在退出时释放 Wake Lock | E2E |
| **V2-T12** | 路由切换静音与暂停 | 从 `#/stage` 切到 `#/library` 时放映台视频与 rAF 立即暂停，切回 `#/stage` 无缝恢复且未偷扣倒计时 | E2E |
| **V2-T13** | 4 级画质降级链与弱网适配 | 原片失败自动降级预览 → 原图 → 封面；`saveData` 环境下自动启用静图省流不拉大视频 | 集成 / E2E |
| **V2-T14** | 连续快切 A→B→C 并发防竞态 | B 晚到不覆盖 C，立即释放 B 的 `<video>` 或 WebGL Context | 集成 |
| **V2-T15** | `#/library` 单排筛选与 URL 同步 | 筛选条件与页码实时写入 `#/library?...`，刷新页面或分享链接精确还原同一页与筛选态 | E2E |
| **V2-T16** | 纯净模式 vs 策展模式切换 | 站长关闭策展模式后卡片隐去星星与复选框；开启后支持 `Shift+Click` 区间多选、吸底批量条与防跳动打分 | E2E |
| **V2-T17** | `#/collections` 4 宫格拼贴与整组放映 | 手动/智能合集正确生成 4 宫格封面；点击「整组放映」直跳 `#/stage` 并按该合集轮播 | E2E |
| **V2-T18** | 智能合集规则实时预览 | 编辑智能合集规则时弹窗即时更新命中计数与前 4 张预览图 | E2E |
| **V2-T19** | 详情页可视化十字准星焦点 | 拖拽十字准星实时更新 `focusX/focusY` 并影响放映台裁剪；站长写入 D1，访客写入本机 | E2E |
| **V2-T20** | `#/studio` 键盘快速评审台 | 筛选未评分队列后按 `1–5` 写入 D1 并自动下一张；按 `B` 全站拉黑并下一张；按 `Z` 成功撤销上一 D1 写入 | E2E |
| **V2-T21** | GLSL 着色器工坊与错误回退 | 语法错误提示具体信息不崩舞台；有效代码编译成功并可发布到壁纸库与轮播 | 集成 / E2E |
| **V2-T22** | 旧本地存储与 Folia 配置迁移 | V0 `favorites` / V1 `state:v1` 无损升至 V2；导入 `folia-wallpaper-enhanced-config` 正确迁移预设与着色器 | 单元 |
| **V2-T23** | 100 次轮播压测与 1 万条检索 | 100 次视频+GLSL 切换后活跃视频 ≤ 1、无内存/WebGL 泄漏；1 万条智能合集过滤 p95 < 50 ms | 性能 |
| **V2-T24** | 移动端底栏、手势与安全防线 | `≤ 710px` 底部导航、左右滑切、底部抽屉正常；跨源 `Origin` 返回 403；恶意 `<script>` 标题纯文本转义 | Worker / E2E |

### 13.3 本地开发与 Cloudflare 发布命令参考

```powershell
# 1. 运行单元测试与 Worker 契约测试
node --test tests/unit/*.test.mjs tests/worker/*.test.mjs

# 2. 本地应用全部 D1 迁移（含 0003）并启动预览
wrangler d1 migrations apply WALLPAPER_DB --local
wrangler dev

# 3. 生产发布（先执行远程 D1 增量迁移，再部署 Worker 与静态资源）
wrangler d1 migrations apply WALLPAPER_DB --remote
wrangler deploy
```
