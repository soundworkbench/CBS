import * as React from 'react'
import { X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog'
import { cn } from '../utils'
import { BlueprintImage } from './BlueprintImage'
import { isSafeExternalHttpsUrl } from './gate'
import type { BlueprintLightboxItem } from './types'

interface LightboxFrameProps {
  open: boolean
  onClose: () => void
  title: string
  /** Names the dialog when the visible title alone is not enough. */
  label?: string
  meta?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  onEscapeKeyDown?: (event: KeyboardEvent) => void
  children: React.ReactNode
}

/** The shared dialog above the drawer. Escape closes only this layer and returns to what opened it. */
export function LightboxFrame({ open, onClose, title, label, meta, actions, className, onEscapeKeyDown, children }: LightboxFrameProps) {
  const opener = React.useRef<Element | null>(null)
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose() }}>
      <DialogContent
        className={cn('sw-bp-lightbox-dialog', className)}
        aria-modal="true"
        aria-describedby={undefined}
        data-bp-lightbox="true"
        showCloseButton={false}
        onEscapeKeyDown={onEscapeKeyDown}
        // The header buttons are the first controls, so Radix moves focus there on its own.
        onOpenAutoFocus={() => {
          opener.current = document.activeElement
        }}
        onCloseAutoFocus={event => {
          event.preventDefault()
          if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus()
        }}
      >
        <div className="sw-bp-lightbox-head">
          <div className="sw-bp-lightbox-head-main">
            <DialogTitle className="sw-bp-lightbox-title" aria-label={label}>{title}</DialogTitle>
            {meta}
          </div>
          <div className="sw-bp-lightbox-actions">
            {actions}
            <button type="button" className="sw-bp-icon-btn" aria-label="关闭预览" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  )
}

export function BlueprintLightbox({ item, onClose }: { item: BlueprintLightboxItem | null; onClose: () => void }) {
  // Keep the last picture on screen while the dialog fades out.
  const [shown, setShown] = React.useState(item)
  if (item && item !== shown) setShown(item)
  if (!shown) return null

  const safeExternalUrl = isSafeExternalHttpsUrl(shown.externalUrl) ? shown.externalUrl!.trim() : undefined
  const sourceTimeText = [shown.sourceLabel?.trim(), shown.timestamp?.trim()].filter(Boolean).join(' · ')

  return (
    <LightboxFrame
      open={item !== null}
      onClose={onClose}
      title={shown.title}
      label={`图片预览：${shown.title}`}
      meta={(shown.meta || sourceTimeText) && (
        <div className="sw-bp-lightbox-meta-row">
          {shown.meta && <span className="sw-bp-lightbox-meta">{shown.meta}</span>}
          {sourceTimeText && (
            <span className="sw-bp-bench-source-badge" data-bp-lightbox-source="true">
              {sourceTimeText}
            </span>
          )}
        </div>
      )}
    >
      <div className="sw-bp-lightbox-body">
        <BlueprintImage src={shown.imageUrl} alt={shown.title} className="sw-bp-lightbox-img" />
      </div>
      {(shown.caption || safeExternalUrl) && (
        <div className="sw-bp-lightbox-footer" data-bp-lightbox-footer="true">
          {shown.caption ? (
            <div className="sw-bp-lightbox-caption">{shown.caption}</div>
          ) : (
            <span />
          )}
          {safeExternalUrl && (
            <a
              href={safeExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="sw-bp-bench-ext-link"
              data-bp-lightbox-external-link="true"
            >
              原视频 ↗
            </a>
          )}
        </div>
      )}
    </LightboxFrame>
  )
}
