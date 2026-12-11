# 壁纸档案

站点公开运行在 Cloudflare Workers，壁纸原图和视频通过 R2 加载。[打开壁纸档案](https://wallpaper.submergepsc.asia/)

## V2 视图

- `#/stage` 放映台支持高清原片、静态壁纸和 GLSL 轮播。
- `#/library` 壁纸库提供筛选、详情和构图精调。
- `#/collections` 合集中管理收藏、手动合集、智能合集和隐藏记录。
- `#/studio` 站长工作台提供快速评审、批量策展、着色器和公开策略。

访客的收藏和偏好存于浏览器，站长登录后可同步至 D1。配置备份采用 `wallpaper-gallery-config` v2，支持导入旧版 v1 和 Folia Wallpaper Enhanced v2/v3。详细规格见 [开发文档](docs/DEVELOPMENT.md)。

在已登录 Cloudflare Wrangler 的本机双击 `wallpaper-admin.cmd` 可打开站长入口。

## 存储与代码

`dist/` 包含前端和壁纸目录，`worker/` 提供公开浏览、个人同步与站长策展接口。D1 按 `migrations/` 的顺序初始化。

| 迁移 | 内容 |
| --- | --- |
| `0001` | 壁纸评分与站长认证 |
| `0002` | 黑名单、壁纸元数据、合集、预设、着色器和站点设置 |
| `0003` | 个人收藏、隐藏、偏好与站点公开策略 |

## 本地运行

从仓库根目录执行。

```powershell
npx wrangler d1 migrations apply WALLPAPER_DB --local
npx wrangler dev
```

## 测试

```powershell
node --test tests/unit/*.test.mjs tests/worker/*.test.mjs
```

## 生成壁纸清单

源目录使用本地壁纸导出。生成脚本需要 Pillow 和 FFmpeg。

```powershell
python -X utf8 .\scripts\build-catalog.py --source 'E:\media\hao_wallpaper_export'
```

