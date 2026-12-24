# AniShelf

现代极简风 Windows 本地番剧媒体库桌面应用（**Electron + React 19 + TypeScript + 原生 `node:sqlite`**），支持 **Bangumi 双向进度与收藏状态同步**、**系列多季自动合并呈现** 以及 **便携 `mpv` / 自定义 `mpv.net` 连播与退出画面截帧**。

---

## 核心特性

- **开箱即用 & 零外部运行时依赖**：纯 TypeScript 一体化桌面架构，基于 Electron 35 内置 Node 22 原生 `node:sqlite`，无需安装 Python 或任何编译工具链即可运行与打包分发（NSIS 安装包 + Portable 免安装版）。
- **独立通用刮削 + 可选联动 ANI-RSS**：
  - 默认使用 **Bangumi 公共 API v0**（免申请 API Key）抓取标题、简介、评分、单集名称与高清封面，断网时自动降级 TVMaze 免 Key 图源，所有图文永久缓存至本地离线可用；
  - 可选填写 **TMDB API Key** 增强 16:9 高清剧照横幅；
  - 若使用 **ANI-RSS**，支持在设置页一键读取并复用其订阅条目映射、下载目录、代理与 Bangumi Token。
- **系列合并卡片 + 分季独立绑定 Bangumi ID**：
  - 支持 `番名/Season 1`、`Season 2`、`Specials` 目录层级，以及通过 Bangumi 前传/续集关联自动将多季合并为一张系列卡片；
  - 详情页内切换 `Season 1` / `Season 2` / `SP / OVA` 标签，支持配置**集号偏移量（Episode Offset）**（如文件 `13~24` 偏移 `-12` 映射至第二季 `EP 1~12`）与手动改绑条目。
- **Bangumi 双向同步 & 离线队列**：
  - 本地观看达完播阈值（默认 `85%`，可调）实时自动打格子；
  - 支持拉取 Bangumi 线上已看格子与收藏状态；
  - **收藏状态智能流转**（可开关）：开看首集自动标为「在看」，全季看完自动标为「看过」；
  - 断网或未开代理时自动进入本地 `sync_queue` 待同步队列，通网后自动或一键补同步。
- **内置便携 `mpv` & `mpv.net` 联动**：
  - 点击首页「继续观看」卡片直接全屏置前续播（不绕进详情页）；
  - 支持同季播放列表自动连播，通过跨内核兼容的 Lua JSONL 事件脚本逐集精确回传秒级进度并截取 16:9 退出画面帧。

---

## 开发与打包指令

```powershell
cd D:\Antigravity\anishelf

# 安装依赖
npm install

# 类型检查与单元测试
npm run typecheck
npm run test

# 开发热更新运行
npm run dev

# （可选）打包前放入便携版 mpv.exe 到 resources\mpv\
powershell -ExecutionPolicy Bypass -File scripts\stage-portable-mpv.ps1 -SourceDir "你的便携版mpv目录"

# 打包 Windows NSIS 安装包 (Setup.exe) 与 免安装便携版 (Portable.exe)
npm run dist:win
```
