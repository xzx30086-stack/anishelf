import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderSync,
  GripVertical,
  Loader2,
  RotateCcw,
  Undo2,
  X
} from 'lucide-react'
import { DEFAULT_ORGANIZE_RULE } from '@shared/constants'
import type {
  OrganizeJournalSummary,
  OrganizePlanItem,
  OrganizePlanSummary,
  OrganizeRuleConfig,
  OrganizeSeparator,
  OrganizeTokenId
} from '@shared/types'

interface OrganizeLibraryModalProps {
  open: boolean
  initialRule?: OrganizeRuleConfig
  onSaveRule?: (rule: OrganizeRuleConfig) => void
  onClose: () => void
}

const KIND_LABELS: Record<OrganizePlanItem['kind'], string> = {
  'movie-folder': '电影目录',
  'movie-file': '电影归档',
  'episode-file': '剧集视频',
  'subtitle-file': '外挂字幕',
  'metadata-file': 'NFO / 海报'
}

const TOKEN_META: Record<OrganizeTokenId, { label: string; sample: string; required?: boolean }> = {
  subgroup: { label: '字幕组', sample: '[LoliHouse]' },
  title: { label: '剧集名', sample: '向日葵马戏团', required: true },
  year: { label: '年份', sample: '(2026)' },
  episode: { label: '集号', sample: 's01e01', required: true },
  version: { label: '版本', sample: 'v2' }
}

function resolveSampleSeparator(
  separator: OrganizeSeparator | undefined,
  prev: OrganizeTokenId,
  curr: OrganizeTokenId
): string {
  switch (separator) {
    case 'space':
      return ' '
    case 'dash':
      return '-'
    case 'dot':
      return '.'
    case 'underscore':
      return '_'
    case 'auto':
    default:
      return curr === 'episode' && (prev === 'title' || prev === 'year') ? '-' : ' '
  }
}

function buildSamplePreview(rule: OrganizeRuleConfig): string {
  const parts: Array<{ id: OrganizeTokenId; text: string }> = []
  for (const tk of rule.tokens) {
    if (!tk.enabled) continue
    let text = TOKEN_META[tk.id].sample
    if (tk.id === 'episode' && rule.episodeCase === 'upper') {
      text = 'S01E01'
    }
    parts.push({ id: tk.id, text })
  }
  if (parts.length === 0) return '向日葵马戏团-s01e01.mkv'
  let out = parts[0].text
  for (let i = 1; i < parts.length; i++) {
    const prev = parts[i - 1].id
    const curr = parts[i].id
    const sep = resolveSampleSeparator(rule.separator, prev, curr)
    out += sep + parts[i].text
  }
  return `${out}.mkv`
}

export const OrganizeLibraryModal: React.FC<OrganizeLibraryModalProps> = ({
  open,
  initialRule,
  onSaveRule,
  onClose
}) => {
  const [loading, setLoading] = useState(false)
  const [executing, setExecuting] = useState(false)
  const [rule, setRule] = useState<OrganizeRuleConfig>(
    initialRule ?? DEFAULT_ORGANIZE_RULE
  )
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)
  const [regexOpen, setRegexOpen] = useState(false)

  const [plan, setPlan] = useState<OrganizePlanSummary | null>(null)
  const [journal, setJournal] = useState<OrganizeJournalSummary>({
    hasJournal: false,
    timestamp: 0,
    count: 0
  })
  const [undoing, setUndoing] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [showNoop, setShowNoop] = useState(false)
  const [resultMsg, setResultMsg] = useState<{ ok: boolean; text: string; errors: string[] } | null>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wasOpenRef = useRef(false)
  const initialRuleRef = useRef(initialRule)
  initialRuleRef.current = initialRule

  const loadPlan = useCallback(async (targetRule: OrganizeRuleConfig): Promise<void> => {
    setLoading(true)
    try {
      const [next, nextJournal] = await Promise.all([
        window.anishelf.previewOrganizeLibrary(targetRule),
        window.anishelf.getLastOrganizeJournal()
      ])
      setPlan(next)
      setJournal(nextJournal)
      setSelectedIds(
        new Set(next.items.filter((i) => i.status === 'ready').map((i) => i.id))
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true
      const startRule = initialRuleRef.current ?? DEFAULT_ORGANIZE_RULE
      setRule({
        ...startRule,
        tokens: startRule.tokens.map((t) => ({ ...t }))
      })
      setRegexOpen(Boolean(startRule.customRegex?.trim()))
      setResultMsg(null)
      void loadPlan(startRule)
    } else if (!open) {
      wasOpenRef.current = false
    }
  }, [open, loadPlan])

  const updateRule = (next: OrganizeRuleConfig): void => {
    setRule(next)
    onSaveRule?.(next)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      void loadPlan(next)
    }, 220)
  }

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [])

  const sampleName = useMemo(() => buildSamplePreview(rule), [rule])

  const visibleItems = useMemo(() => {
    if (!plan) return []
    return plan.items.filter((i) => showNoop || i.status !== 'noop')
  }, [plan, showNoop])

  if (!open) return null

  const handleToggleToken = (id: OrganizeTokenId): void => {
    if (TOKEN_META[id].required) return
    updateRule({
      ...rule,
      tokens: rule.tokens.map((t) => (t.id === id ? { ...t, enabled: !t.enabled } : t))
    })
  }

  const handleDropToken = (targetIdx: number): void => {
    if (dragIndex === null || dragIndex === targetIdx) {
      setDragIndex(null)
      setDragOverIndex(null)
      return
    }
    const nextTokens = [...rule.tokens]
    const [moved] = nextTokens.splice(dragIndex, 1)
    nextTokens.splice(targetIdx, 0, moved)
    setDragIndex(null)
    setDragOverIndex(null)
    updateRule({
      ...rule,
      tokens: nextTokens
    })
  }

  const handleResetRule = (): void => {
    updateRule({
      ...DEFAULT_ORGANIZE_RULE,
      tokens: DEFAULT_ORGANIZE_RULE.tokens.map((t) => ({ ...t }))
    })
  }

  const toggleItem = (id: string): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const readyIds = plan ? plan.items.filter((i) => i.status === 'ready').map((i) => i.id) : []
  const allReadySelected = readyIds.length > 0 && readyIds.every((id) => selectedIds.has(id))

  const toggleAllReady = (): void => {
    if (allReadySelected) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(readyIds))
    }
  }

  const handleExecute = async (): Promise<void> => {
    if (executing || selectedIds.size === 0) return
    setExecuting(true)
    setResultMsg(null)
    try {
      const res = await window.anishelf.executeOrganizeLibrary(Array.from(selectedIds), rule)
      setResultMsg({
        ok: res.failed === 0,
        text: `执行完成：成功整理 ${res.succeeded} 项${res.failed > 0 ? `，失败 ${res.failed} 项` : ''}`,
        errors: res.errors
      })
      await loadPlan(rule)
    } finally {
      setExecuting(false)
    }
  }

  const handleUndoLast = async (): Promise<void> => {
    if (undoing || !journal.hasJournal) return
    setUndoing(true)
    setResultMsg(null)
    try {
      const res = await window.anishelf.undoLastOrganize()
      setResultMsg({
        ok: res.failed === 0,
        text: `撤销完成：已恢复 ${res.succeeded} 项原路径${res.failed > 0 ? `，失败 ${res.failed} 项` : ''}`,
        errors: res.errors
      })
      await loadPlan(rule)
    } finally {
      setUndoing(false)
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88vh] rounded-2xl border flex flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-popover)'
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-3.5 border-b shrink-0"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div className="flex items-center gap-2.5">
            <FolderSync className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <h3 className="text-sm font-semibold">整理媒体库文件</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Draggable Naming Rule Builder */}
        <div
          className="px-5 py-3 border-b space-y-2.5 shrink-0"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-hairline)'
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium">
              剧集文件名模块（拖动排序 · 点击启用/隐藏）
            </span>
            <div className="flex items-center gap-2">
              <select
                value={rule.separator || 'auto'}
                onChange={(e) =>
                  updateRule({
                    ...rule,
                    separator: e.target.value as OrganizeSeparator
                  })
                }
                className="h-6 px-1.5 rounded-md text-[11px] border outline-none cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)'
                }}
                title="选择模块之间的分隔符"
              >
                <option value="auto">分隔：默认</option>
                <option value="space">分隔：空格</option>
                <option value="dash">分隔：-</option>
                <option value="dot">分隔：.</option>
                <option value="underscore">分隔：_</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  updateRule({
                    ...rule,
                    episodeCase: rule.episodeCase === 'lower' ? 'upper' : 'lower'
                  })
                }
                className="px-2 h-6 rounded-md text-[11px] font-mono border hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)'
                }}
                title="切换 s01e01 / S01E01 大小写"
              >
                {rule.episodeCase === 'lower' ? 's01e01' : 'S01E01'}
              </button>
              <button
                type="button"
                onClick={handleResetRule}
                className="inline-flex items-center gap-1 px-2 h-6 rounded-md text-[11px] hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
                title="恢复默认模块顺序"
              >
                <RotateCcw className="w-3 h-3" />
                <span>重置</span>
              </button>
            </div>
          </div>

          {/* Token Pills Row */}
          <div className="flex flex-wrap items-center gap-2">
            {rule.tokens.map((tk, idx) => {
              const meta = TOKEN_META[tk.id]
              const isOver = dragOverIndex === idx && dragIndex !== idx
              return (
                <div
                  key={tk.id}
                  draggable
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (dragOverIndex !== idx) setDragOverIndex(idx)
                  }}
                  onDragLeave={() => {
                    if (dragOverIndex === idx) setDragOverIndex(null)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    handleDropToken(idx)
                  }}
                  onDragEnd={() => {
                    setDragIndex(null)
                    setDragOverIndex(null)
                  }}
                  onClick={() => handleToggleToken(tk.id)}
                  className={`inline-flex items-center gap-1 px-2.5 h-8 rounded-lg border text-xs select-none transition-all ${
                    meta.required ? 'cursor-grab' : 'cursor-pointer'
                  } ${dragIndex === idx ? 'opacity-45 scale-95' : ''}`}
                  style={{
                    backgroundColor: tk.enabled ? 'var(--bg-elevated)' : 'transparent',
                    borderColor: isOver
                      ? 'var(--accent)'
                      : tk.enabled
                        ? 'var(--border-strong)'
                        : 'var(--border-hairline)',
                    color: tk.enabled ? 'var(--text-primary)' : 'var(--text-muted)',
                    boxShadow: isOver ? '0 0 0 2px var(--accent-soft)' : undefined,
                    textDecoration: tk.enabled ? undefined : 'line-through'
                  }}
                  title={
                    meta.required
                      ? `拖动调整「${meta.label}」位置（必选模块）`
                      : `拖动调整位置 · 点击${tk.enabled ? '隐藏' : '保留'}「${meta.label}」`
                  }
                >
                  <GripVertical className="w-3.5 h-3.5 opacity-55 cursor-grab" />
                  <span className="font-medium">{meta.label}</span>
                  <span className="text-[10px] font-mono opacity-60">
                    {tk.id === 'episode' && rule.episodeCase === 'upper' ? 'S01E01' : meta.sample}
                  </span>
                </div>
              )
            })}
          </div>

          {/* Live Sample + Advanced Regex Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <span style={{ color: 'var(--text-muted)' }}>示例：</span>
              <span className="font-mono truncate" style={{ color: 'var(--accent)' }}>
                {sampleName}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setRegexOpen((v) => !v)}
              className="inline-flex items-center gap-1 hover:underline cursor-pointer shrink-0"
              style={{ color: 'var(--text-secondary)' }}
            >
              {regexOpen ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              <span>自定义正则提取（可选）</span>
            </button>
          </div>

          {regexOpen && (
            <div
              className="p-2.5 rounded-xl border space-y-2"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: plan?.regexError ? 'var(--danger)' : 'var(--border-hairline)'
              }}
            >
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={rule.customRegexTarget}
                  onChange={(e) =>
                    updateRule({
                      ...rule,
                      customRegexTarget: e.target.value as OrganizeRuleConfig['customRegexTarget']
                    })
                  }
                  className="h-8 px-2 rounded-lg text-xs border outline-none cursor-pointer shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <option value="subgroup">提取到：字幕组</option>
                  <option value="version">提取到：版本</option>
                  <option value="episode">提取到：集号</option>
                </select>
                <input
                  type="text"
                  value={rule.customRegex}
                  onChange={(e) =>
                    updateRule({
                      ...rule,
                      customRegex: e.target.value
                    })
                  }
                  placeholder="例如：^\[([^\[\]]+)\]  或使用命名分组 (?<subgroup>...)"
                  className="flex-1 h-8 px-2.5 rounded-lg text-xs border outline-none font-mono"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>
              {plan?.regexError ? (
                <p className="text-[11px]" style={{ color: 'var(--danger)' }}>
                  {plan.regexError}
                </p>
              ) : (
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  从原文件名匹配提取字段（优先读取命名分组 subgroup / version / episode，否则取第一个捕获组）。
                </p>
              )}
            </div>
          )}
        </div>

        {/* Summary Bar */}
        {plan && !loading && (
          <div
            className="px-5 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)'
            }}
          >
            <div className="flex flex-wrap items-center gap-3">
              <span>
                待整理 <strong className="font-mono">{plan.readyCount}</strong> 项
              </span>
              <span style={{ color: 'var(--success)' }}>
                已规范 <strong className="font-mono">{plan.noopCount}</strong> 项
              </span>
              {plan.conflictCount > 0 && (
                <span style={{ color: 'var(--danger)' }}>
                  冲突已跳过 <strong className="font-mono">{plan.conflictCount}</strong> 项
                </span>
              )}
              {plan.skippedCount > 0 && (
                <span style={{ color: 'var(--warning)' }}>
                  跳过 <strong className="font-mono">{plan.skippedCount}</strong> 项
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              <label
                className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                style={{ color: 'var(--text-secondary)' }}
              >
                <input
                  type="checkbox"
                  checked={showNoop}
                  onChange={(e) => setShowNoop(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[var(--accent)] cursor-pointer"
                />
                <span>显示已规范项</span>
              </label>

              {readyIds.length > 0 && (
                <button
                  type="button"
                  onClick={toggleAllReady}
                  className="text-xs hover:underline cursor-pointer"
                  style={{ color: 'var(--accent)' }}
                >
                  {allReadySelected ? '取消全选' : '全选待整理'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Result Banner */}
        {resultMsg && (
          <div
            className="px-5 py-2.5 border-b text-xs space-y-1 shrink-0"
            style={{
              backgroundColor: resultMsg.ok ? 'rgba(34, 197, 94, 0.1)' : 'rgba(245, 158, 11, 0.12)',
              borderColor: 'var(--border-hairline)',
              color: resultMsg.ok ? 'var(--success)' : 'var(--warning)'
            }}
          >
            <div className="flex items-center gap-1.5 font-medium">
              {resultMsg.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{resultMsg.text}</span>
            </div>
            {resultMsg.errors.length > 0 && (
              <div className="font-mono text-[11px] opacity-90 space-y-0.5 pl-5">
                {resultMsg.errors.slice(0, 5).map((e, i) => (
                  <div key={i}>{e}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Body List */}
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>正在刷新整理预览...</span>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="py-12 text-center space-y-1.5">
              <CheckCircle2 className="w-7 h-7 mx-auto" style={{ color: 'var(--success)' }} />
              <p className="text-xs font-medium">当前所有媒体文件均已符合所选命名模块</p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                你可以拖动上方模块调整命名格式，或直接关闭窗口
              </p>
            </div>
          ) : (
            visibleItems.map((item) => {
              const checked = selectedIds.has(item.id)
              const selectable = item.status === 'ready'
              return (
                <label
                  key={item.id}
                  className={`block p-3 rounded-xl border text-xs transition-colors ${
                    selectable ? 'cursor-pointer hover:border-[var(--border-strong)]' : 'opacity-70'
                  }`}
                  style={{
                    backgroundColor: checked ? 'var(--bg-active)' : 'var(--bg-canvas)',
                    borderColor:
                      item.status === 'conflict'
                        ? 'var(--danger)'
                        : checked
                          ? 'var(--accent)'
                          : 'var(--border-hairline)'
                  }}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      disabled={!selectable}
                      checked={checked}
                      onChange={() => selectable && toggleItem(item.id)}
                      className="mt-0.5 w-4 h-4 accent-[var(--accent)] cursor-pointer disabled:cursor-not-allowed shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] font-medium"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            color: 'var(--text-secondary)'
                          }}
                        >
                          {KIND_LABELS[item.kind]}
                        </span>
                        <span className="font-medium truncate">{item.seriesTitle}</span>
                        {item.reason && (
                          <span
                            className="text-[11px]"
                            style={{
                              color:
                                item.status === 'conflict'
                                  ? 'var(--danger)'
                                  : item.status === 'noop'
                                    ? 'var(--success)'
                                    : item.status === 'skipped'
                                      ? 'var(--warning)'
                                      : 'var(--text-muted)'
                            }}
                          >
                            · {item.reason}
                          </span>
                        )}
                      </div>

                      <div className="font-mono text-[11px] break-all space-y-0.5" style={{ color: 'var(--text-muted)' }}>
                        <div>{item.sourcePath}</div>
                        {item.sourcePath !== item.targetPath && (
                          <div className="flex items-start gap-1" style={{ color: 'var(--text-primary)' }}>
                            <ArrowRight className="w-3 h-3 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
                            <span>{item.targetPath}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </label>
              )
            })
          )}
        </div>

        {/* Footer */}
        <div
          className="px-5 py-3.5 border-t flex flex-wrap items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            {journal.hasJournal ? (
              <button
                type="button"
                disabled={undoing || executing}
                onClick={() => void handleUndoLast()}
                className="inline-flex items-center gap-1.5 px-3 h-8.5 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50 shrink-0"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)'
                }}
                title="将最近一次整理移动过的文件与目录恢复回原路径"
              >
                {undoing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Undo2 className="w-3.5 h-3.5" />
                )}
                <span>撤销上次整理（{journal.count} 项）</span>
              </button>
            ) : (
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                执行整理会同步更新数据库路径、外挂字幕、观看进度与历史记录
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 h-9 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-secondary)'
              }}
            >
              关闭
            </button>
            <button
              type="button"
              disabled={executing || loading || selectedIds.size === 0}
              onClick={() => void handleExecute()}
              className="px-4.5 h-9 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1.5"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)'
              }}
            >
              {executing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>确认整理（{selectedIds.size} 项）</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
