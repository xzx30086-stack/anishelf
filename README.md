# AniShelf

现代极简风 Windows 本地与网盘影视媒体库桌面应用（**Electron + React 19 + TypeScript + 原生 `node:sqlite`**），支持 **Bangumi 双向进度与收藏状态同步**、**番剧 / 电影自动分流刮削**、**OpenList / WebDAV 网盘串流**、**预览式媒体库整理** 以及 **`mpv` / `mpv.net` 全屏连播与精准续播**。

---

## 核心特性

- **开箱即用 & 零外部运行时依赖**：基于 Electron 35 + Node 22 原生 `node:sqlite`，免装 Python 或其他运行时，提供 **NSIS 安装包** 与 **Portable 免安装便携版**（见 [Releases](https://github.com/xzx30086-stack/anishelf/releases)）。
- **番剧 & 电影自动分流刮削**：
  - **番剧**：默认使用 **Bangumi 公共 API v0**（免 Key），自动识别 `番名/Season 1`、`Season 2`、`Specials` 与字幕组平铺命名，自动将多季合并为一张系列卡片，支持分季独立绑定 Bangumi ID 与**集号偏移**；
  - **电影**：自动识别「电影 / Movies」目录及散放电影文件，独立走 **TMDB `/search/movie`** 刮削海报、横幅、简介与评分；
  - **高清横幅与分集缩略图**：支持 TMDB（兼容 v3 Key 与 v4 Token）、AniList 免 Key 官方动画横幅，以及可选本地 `mpv` 截帧（默认关闭）；扫描与同步时自动后台补全缺失图文并持久化缓存离线可用。
- **OpenList / AList / WebDAV 原生网盘媒体源**：
  - 支持直连本机或 NAS 上的 OpenList / AList v3（适配夸克、115 等网盘）与标准 WebDAV，局域网地址自动直连不走代理；
  - 播放时自动携带网盘直链所需的 `User-Agent` / `Referer` / `Cookie` 请求头传给 `mpv`，支持外挂字幕、精准续播与 Bangumi 自动打格子；
  - 网盘离线时自动保护库内记录与观看进度，绝不误清理。
- **Bangumi 双向同步 & 离线队列**：
  - 达到完播阈值（默认 `85%`，可调）自动打格子，支持收藏状态智能流转（在看 → 看过）；
  - 断网时自动写入本地待同步队列，联网后一键补推。
- **作品元信息编辑 & `.nfo` 互通**：
  - 新作品入库优先读取目录已有的 `tvshow.nfo` 与本地 `poster` / `fanart` 图片；
  - 支持在详情页或媒体库卡片中手动编辑标题、年份、评分、标签、简介、TMDB ID、替换本地封面/横幅，并锁定字段防重扫覆盖；可选同步导出 Kodi / Jellyfin / 飞牛影视兼容的 `tvshow.nfo` 与 `poster` / `fanart`。
- **预览式媒体库文件整理（可选）**：
  - **剧集**：整理为 `剧集名 (年份)/Season N/<可拖动命名模块>`（默认保留 `[字幕组]`，支持拖拽排序、自定义分隔符、大小写切换与自定义正则提取），同步移动外挂字幕与 `.nfo`/海报；
  - **电影**：自动将散放电影归入 `电影名 (年份)/` 或重命名电影文件夹，保留原视频文件名不改动；
  - 整理前逐条预览冲突检测，自动同步数据库路径与历史记录，支持**一键撤销回滚**。
- **`mpv` / `mpv.net` 全屏续播 & 新手引导**：
  - 首页「继续观看」点击直达全屏续播，支持同季连播与退出画面截帧；
  - 首次使用自动弹出 4 步「新手引导」，平时界面极简无冗余文案，随时可在设置页重开引导。

---

## 开发与打包

```powershell
# 安装依赖
npm install

# 类型检查与单元测试
npm run typecheck
npm run test

# 开发热更新运行
npm run dev

# （可选）放入便携版 mpv.exe 到 resources\mpv\
powershell -ExecutionPolicy Bypass -File scripts\stage-portable-mpv.ps1 -SourceDir "你的便携版mpv目录"

# 打包 Windows NSIS 安装包 (Setup.exe) 与 免安装便携版 (Portable.exe)
npm run dist:win
```
