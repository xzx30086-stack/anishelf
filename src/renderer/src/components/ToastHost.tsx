import React from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertCircle, CheckCircle2, Info, XCircle } from 'lucide-react'

export interface ToastItem {
  id: string
  type: 'info' | 'success' | 'warning' | 'error'
  message: string
}

export const ToastHost: React.FC<{ toasts: ToastItem[]; onDismiss: (id: string) => void }> = ({
  toasts,
  onDismiss
}) => {
  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => {
          const Icon =
            t.type === 'success'
              ? CheckCircle2
              : t.type === 'error'
                ? XCircle
                : t.type === 'warning'
                  ? AlertCircle
                  : Info
          const iconColor =
            t.type === 'success'
              ? 'var(--success)'
              : t.type === 'error'
                ? 'var(--danger)'
                : t.type === 'warning'
                  ? 'var(--warning)'
                  : 'var(--accent)'

          return (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              onClick={() => onDismiss(t.id)}
              className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-medium cursor-pointer border"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
                boxShadow: 'var(--shadow-soft)'
              }}
            >
              <Icon className="w-4 h-4 shrink-0" style={{ color: iconColor }} />
              <span className="leading-relaxed">{t.message}</span>
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
