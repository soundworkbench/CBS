import * as React from 'react'
import { Toaster as Sonner, toast as notify, type ExternalToast, type ToasterProps } from 'sonner'
import { Button } from './controls'
import { isRequestCancellation } from './viewer'

export function Skeleton(props: React.ComponentPropsWithoutRef<'div'>) {
  return <div data-slot="skeleton" aria-hidden {...props} />
}
export function Alert({ children, variant = 'default', onRetry, retryLabel = '重试', ...props }:
  React.ComponentPropsWithoutRef<'div'> & {
    variant?: 'default' | 'destructive'; onRetry?(): void; retryLabel?: string
  }) {
  return <div role="alert" data-slot="alert" data-variant={variant} {...props}>
    {children}{onRetry && <Button variant="outline" onClick={onRetry}>{retryLabel}</Button>}
  </div>
}
export function AlertTitle(props: React.ComponentPropsWithoutRef<'div'>) {
  return <div data-slot="alert-title" {...props} />
}
export function AlertDescription(props: React.ComponentPropsWithoutRef<'div'>) {
  return <div data-slot="alert-description" {...props} />
}
export function EmptyState({ title = '暂无数据', description, icon, action, children }: React.PropsWithChildren<{
  title?: React.ReactNode; description?: React.ReactNode; icon?: React.ReactNode; action?: React.ReactNode
}>) {
  return <div className="sw-state sw-empty" data-slot="empty-state" role="status">
    {icon}<strong>{title}</strong>{description && <div>{description}</div>}{children}{action}
  </div>
}

export function Toaster({ toastOptions, ...props }: ToasterProps) {
  return <Sonner theme="system" position="top-right" containerAriaLabel="通知" closeButton
    toastOptions={{ closeButtonAriaLabel: '关闭通知', className: 'sw-notification', ...toastOptions }} {...props} />
}
export const WorkbenchToaster = Toaster

function reportError(error: unknown, options?: ExternalToast & { showCanceled?: boolean }) {
  const { showCanceled, ...settings } = options ?? {}
  const reason = typeof error === 'string' ? { message: error } : error
  if (!showCanceled && isRequestCancellation(reason)) return
  const message = typeof error === 'string' ? error : '操作失败，请稍后重试'
  return notify.error(message, settings)
}
export const toast = Object.assign((...args: Parameters<typeof notify>) => notify(...args), {
  success: (message = '操作成功', options?: ExternalToast) => notify.success(message, options),
  error: reportError, info: notify.info, warning: notify.warning, loading: notify.loading, dismiss: notify.dismiss,
})
export const workbenchToast = toast
