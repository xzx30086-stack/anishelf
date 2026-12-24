import React from 'react'
import {
  Cloud,
  Compass,
  FileQuestion,
  History,
  Library,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sun
} from 'lucide-react'

export type NavRoute = 'home' | 'library' | 'history' | 'unmatched' | 'sync' | 'settings'

interface SidebarProps {
  activeRoute: NavRoute
  onNavigate: (route: NavRoute) => void
  collapsed: boolean
  onToggleCollapse: () => void
  themeMode: 'system' | 'light' | 'dark'
  onCycleTheme: () => void
  seriesCount: number
  unmatchedCount: number
  pendingSyncCount: number
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeRoute,
  onNavigate,
  collapsed,
  onToggleCollapse,
  themeMode,
  onCycleTheme,
  seriesCount,
  unmatchedCount,
  pendingSyncCount
}) => {
  const navItems: Array<{
    id: NavRoute
    label: string
    icon: React.FC<{ className?: string }>
    badge?: number
    highlightBadge?: boolean
  }> = [
    { id: 'home', label: '首页', icon: Compass },
    { id: 'library', label: '媒体库', icon: Library, badge: seriesCount > 0 ? seriesCount : undefined },
    { id: 'history', label: '观看记录', icon: History },
    {
      id: 'unmatched',
      label: '待确认',
      icon: FileQuestion,
      badge: unmatchedCount > 0 ? unmatchedCount : undefined,
      highlightBadge: true
    },
    {
      id: 'sync',
      label: 'Bangumi 同步',
      icon: Cloud,
      badge: pendingSyncCount > 0 ? pendingSyncCount : undefined,
      highlightBadge: true
    },
    { id: 'settings', label: '设置', icon: Settings }
  ]

  const ThemeIcon = themeMode === 'light' ? Sun : themeMode === 'dark' ? Moon : Monitor
  const themeLabel =
    themeMode === 'light' ? '浅色主题' : themeMode === 'dark' ? '深色主题' : '跟随系统'

  return (
    <aside
      className="shrink-0 flex flex-col justify-between border-r transition-[width] duration-300 ease-out"
      style={{
        width: collapsed ? '64px' : '212px',
        backgroundColor: 'var(--bg-sidebar)',
        borderColor: 'var(--border-hairline)'
      }}
    >
      {/* Brand Header */}
      <div>
        <div className="app-drag h-12 flex items-center px-4 gap-2.5">
          <div
            className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center font-semibold text-xs tracking-tight shadow-xs"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-fg)'
            }}
          >
            A
          </div>
          {!collapsed && (
            <div className="flex items-baseline gap-1.5 overflow-hidden">
              <span className="font-semibold text-sm tracking-tight truncate">AniShelf</span>
              <span className="text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>
                v1.0
              </span>
            </div>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="px-2.5 py-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon
            const isActive = activeRoute === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                title={collapsed ? item.label : undefined}
                className={`w-full flex items-center ${
                  collapsed ? 'justify-center px-0' : 'justify-between px-3'
                } h-9 rounded-lg text-[13px] font-medium transition-colors cursor-pointer relative`}
                style={{
                  backgroundColor: isActive ? 'var(--bg-active)' : 'transparent',
                  color: isActive ? 'var(--accent)' : 'var(--text-secondary)'
                }}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>

                {!collapsed && item.badge !== undefined && (
                  <span
                    className="text-[11px] px-1.5 py-0.2 rounded-full font-medium shrink-0"
                    style={{
                      backgroundColor: item.highlightBadge
                        ? 'var(--accent-soft)'
                        : 'var(--bg-subtle)',
                      color: item.highlightBadge ? 'var(--accent)' : 'var(--text-muted)'
                    }}
                  >
                    {item.badge}
                  </span>
                )}

                {collapsed && item.highlightBadge && item.badge !== undefined && (
                  <span
                    className="absolute top-1.5 right-2 w-2 h-2 rounded-full"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
              </button>
            )
          })}
        </nav>
      </div>

      {/* Bottom Controls: Theme & Collapse */}
      <div
        className="px-2.5 py-3 space-y-1 border-t"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <button
          type="button"
          onClick={onCycleTheme}
          title={collapsed ? `主题：${themeLabel}` : '点击切换浅色 / 深色 / 跟随系统'}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
          } h-8.5 rounded-lg text-xs transition-colors hover:bg-[var(--bg-hover)] cursor-pointer`}
          style={{ color: 'var(--text-secondary)' }}
        >
          <ThemeIcon className="w-4 h-4 shrink-0" />
          {!collapsed && <span className="truncate">{themeLabel}</span>}
        </button>

        <button
          type="button"
          onClick={onToggleCollapse}
          title={collapsed ? '展开侧边栏' : '收起侧边栏'}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
          } h-8.5 rounded-lg text-xs transition-colors hover:bg-[var(--bg-hover)] cursor-pointer`}
          style={{ color: 'var(--text-muted)' }}
        >
          {collapsed ? (
            <PanelLeftOpen className="w-4 h-4 shrink-0" />
          ) : (
            <>
              <PanelLeftClose className="w-4 h-4 shrink-0" />
              <span className="truncate">收起侧栏</span>
            </>
          )}
        </button>
      </div>
    </aside>
  )
}
