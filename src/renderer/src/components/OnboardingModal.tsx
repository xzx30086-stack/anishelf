import React, { useState } from 'react'
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Compass,
  FolderPlus,
  FolderSync,
  Globe,
  Play,
  RefreshCw,
  X
} from 'lucide-react'

interface OnboardingModalProps {
  open: boolean
  onFinish: () => void
  onQuickAddLibraryDir: () => Promise<void>
  onQuickImportAniRss: () => Promise<void>
  onOpenSettings: () => void
}

interface GuideStep {
  icon: React.ReactNode
  title: string
  subtitle: string
  bullets: Array<{ heading: string; detail: string }>
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  open,
  onFinish,
  onQuickAddLibraryDir,
  onQuickImportAniRss,
  onOpenSettings
}) => {
  const [stepIndex, setStepIndex] = useState(0)

  if (!open) return null

  const steps: GuideStep[] = [
    {
      icon: <FolderPlus className="w-5 h-5" />,
      title: '添加本地目录与网盘源',
      subtitle: '番剧与电影会自动分流刮削，支持多季合并与 NFO 读取',
      bullets: [
        {
          heading: '本地目录',
          detail:
            '支持「番名/Season 1/」多季结构和字幕组平铺目录；目录名含「电影 / Movies」会自动按电影走 TMDB 独立刮削。'
        },
        {
          heading: 'OpenList / WebDAV 网盘源',
          detail:
            '可在本机运行 OpenList（如 http://127.0.0.1:5244）挂载夸克、115 等网盘，在设置中添加后即可秒扫并直链串流给 mpv，掉线时自动保留库内进度。'
        },
        {
          heading: 'ANI-RSS 与 tvshow.nfo',
          detail:
            '若装有 ANI-RSS 可一键导入订阅映射与 Token；新作品入库时也会优先读取目录中已有的 tvshow.nfo 与 poster / fanart 图片。'
        }
      ]
    },
    {
      icon: <Play className="w-5 h-5" />,
      title: '播放器、续播与自动打格子',
      subtitle: '自带便携版 mpv 开箱即用，也支持切换自定义 mpv / mpv.net',
      bullets: [
        {
          heading: '全屏续播与退出截帧',
          detail:
            '点击任意剧集自动全屏起播；暂停或退出时自动保存当前时间点与画面缩略图，下次点击直接续播。'
        },
        {
          heading: '同季连播与完播阈值',
          detail:
            '开启连播后会自动传入本季后续集数；单集播放达到设定阈值（默认 85%）自动标记已看，并按策略流转 Bangumi 收藏状态（在看 → 看过）。'
        },
        {
          heading: '离线待同步队列',
          detail:
            '断网时观看进度仍会记录在本地待同步队列中，联网后在「同步」页一键补推至 Bangumi。'
        }
      ]
    },
    {
      icon: <Globe className="w-5 h-5" />,
      title: '图源、代理与高清横幅',
      subtitle: 'Bangumi 免 Key 开箱可用，可选配 TMDB 增强横幅与单集剧照',
      bullets: [
        {
          heading: '横幅与分集缩略图',
          detail:
            '填写 TMDB API Key（支持 v3 Key / v4 Token）后可自动拉取 16:9 横幅与整季官方分集剧照；未填 Key 也会通过 AniList 免 Key 接口补全动画横幅。'
        },
        {
          heading: '本地自动截帧（默认关闭）',
          detail:
            '如需离线自动截取未看集缩略图，可在「设置 → 网络与图源」手动开启；主页展示栏悬停也可随时点击「换一帧」。'
        },
        {
          heading: '代理与本地缓存',
          detail:
            '默认跟随 Windows 系统代理，内网 OpenList 地址自动直连；所有封面、横幅与元数据均缓存在本地，长期离线可用。'
        }
      ]
    },
    {
      icon: <FolderSync className="w-5 h-5" />,
      title: '元信息编辑与媒体库整理',
      subtitle: '所有改动均受保护且可预览，随时在设置里重开本引导',
      bullets: [
        {
          heading: '编辑元信息与导出 .nfo',
          detail:
            '在作品详情页或本地库卡片悬停点击编辑，可修改标题、简介、TMDB ID、替换本地封面/横幅，并可选同步导出 tvshow.nfo 及 poster / fanart 图片。'
        },
        {
          heading: '预览式媒体库整理与一键撤销',
          detail:
            '在「设置 → 整理媒体库…」中可拖动排序剧集命名模块（保留字幕组、自定义分隔符与正则提取），电影仅归档重命名文件夹；整理前可逐条核对，并支持一键撤销恢复原路径。'
        },
        {
          heading: '随时重温',
          detail:
            '本引导仅在首次使用时自动弹出，之后随时可在「设置」右上角点击「新手引导」重新查看。'
        }
      ]
    }
  ]

  const current = steps[stepIndex]
  const isFirst = stepIndex === 0
  const isLast = stepIndex === steps.length - 1

  return (
    <div
      onClick={onFinish}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl border overflow-hidden flex flex-col"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-popover)'
        }}
      >
        {/* Header */}
        <div
          className="px-6 py-4 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)'
              }}
            >
              {current.icon}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold">{current.title}</h3>
                <span
                  className="text-[11px] font-mono px-1.5 py-0.5 rounded"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-muted)'
                  }}
                >
                  {stepIndex + 1} / {steps.length}
                </span>
              </div>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {current.subtitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onFinish}
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
            title="关闭引导"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Content */}
        <div className="px-6 py-5 space-y-3.5">
          {current.bullets.map((item) => (
            <div
              key={item.heading}
              className="p-3.5 rounded-xl border space-y-1"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)'
              }}
            >
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <span>{item.heading}</span>
              </div>
              <p className="text-xs leading-relaxed pl-5" style={{ color: 'var(--text-secondary)' }}>
                {item.detail}
              </p>
            </div>
          ))}

          {/* Quick Actions on Step 1 */}
          {stepIndex === 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  onFinish()
                  void onQuickAddLibraryDir()
                }}
                className="inline-flex items-center gap-1.5 px-3.5 h-8.5 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)'
                }}
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>添加本地目录</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onFinish()
                  void onQuickImportAniRss()
                }}
                className="inline-flex items-center gap-1.5 px-3 h-8.5 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)'
                }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>导入 ANI-RSS</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onFinish()
                  onOpenSettings()
                }}
                className="inline-flex items-center gap-1.5 px-3 h-8.5 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)'
                }}
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>配置网盘源</span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="px-6 py-3.5 border-t flex items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-hairline)'
          }}
        >
          {/* Step Dots */}
          <div className="flex items-center gap-1.5">
            {steps.map((s, i) => (
              <button
                key={s.title}
                type="button"
                onClick={() => setStepIndex(i)}
                className="h-1.5 rounded-full transition-all cursor-pointer"
                style={{
                  width: i === stepIndex ? '20px' : '6px',
                  backgroundColor: i === stepIndex ? 'var(--accent)' : 'var(--border-strong)'
                }}
                aria-label={`第 ${i + 1} 步`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {!isFirst ? (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 px-3 h-8.5 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)'
                }}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>上一步</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onFinish}
                className="px-3 h-8.5 rounded-xl text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
              >
                跳过
              </button>
            )}

            {!isLast ? (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.min(steps.length - 1, i + 1))}
                className="inline-flex items-center gap-1 px-4 h-8.5 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)'
                }}
              >
                <span>下一步</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onFinish}
                className="inline-flex items-center gap-1.5 px-4 h-8.5 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)'
                }}
              >
                <Compass className="w-3.5 h-3.5" />
                <span>开始使用</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
