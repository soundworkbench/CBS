import * as React from 'react'
import { File as FileIcon, FileImage, FileSpreadsheet, FileText, Upload, X } from 'lucide-react'
import { Button } from './controls'
import { StatusPill } from './status-pill'

function formatBytes(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let index = 0
  while (bytes >= 1024 && index < units.length - 1) {
    bytes /= 1024
    index++
  }
  return `${bytes.toLocaleString('zh-CN', { maximumFractionDigits: 1 })} ${units[index]}`
}

function matches(file: File, rule: string) {
  if (rule.startsWith('.')) return file.name.toLowerCase().endsWith(rule)
  if (rule === '*/*') return true
  const type = file.type.toLowerCase()
  return rule.endsWith('/*') ? type.startsWith(rule.slice(0, -1)) : type === rule
}

export interface AttachmentDropzoneProps {
  accept?: string
  maxFiles?: number
  maxSizeBytes?: number
  currentCount?: number
  disabled?: boolean
  readOnly?: boolean
  /** A selection is accepted as a batch. The parent owns the resulting list. */
  onFilesAdded(files: File[]): void
}

export function AttachmentDropzone({
  accept, maxFiles, maxSizeBytes, currentCount = 0, disabled, readOnly, onFilesAdded,
}: AttachmentDropzoneProps) {
  const id = React.useId()
  const [dragging, setDragging] = React.useState(false)
  const [error, setError] = React.useState('')
  const locked = disabled || readOnly
  const rules = accept?.toLowerCase().split(',').map(value => value.trim()).filter(Boolean) ?? []
  const limits = [
    rules.join('、'),
    maxSizeBytes != null && `单个不超过 ${formatBytes(maxSizeBytes)}`,
    maxFiles != null && `已选 ${currentCount}/${maxFiles} 个`,
  ].filter(Boolean).join(' · ')

  function add(selection: FileList | null) {
    if (locked || !selection?.length) return
    const files = Array.from(selection)
    if (maxFiles != null && currentCount + files.length > maxFiles) {
      setError(`最多添加 ${maxFiles} 个附件，当前已选 ${currentCount} 个。请减少文件后重试。`)
      return
    }
    for (const file of files) {
      if (rules.length && !rules.some(rule => matches(file, rule))) {
        setError(`未添加文件。“${file.name}”格式不支持，请选择 ${rules.join('、')} 文件。`)
        return
      }
      if (maxSizeBytes != null && file.size > maxSizeBytes) {
        setError(`未添加文件。“${file.name}”超过 ${formatBytes(maxSizeBytes)}，请压缩后重试。`)
        return
      }
    }
    setError('')
    onFilesAdded(files)
  }

  function highlight(event: React.DragEvent) {
    event.preventDefault()
    if (!locked && event.dataTransfer.types?.includes('Files')) setDragging(true)
  }

  return <div className="sw-rc-upload" data-slot="attachment-dropzone"
    onDragEnter={highlight} onDragOver={highlight}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
        setDragging(false)
      }
    }}
    onDrop={event => {
      event.preventDefault()
      setDragging(false)
      add(event.dataTransfer.files)
    }}>
    <label className="sw-rc-drop" data-dragging={!locked && dragging || undefined} data-disabled={locked || undefined}>
      <input type="file" accept={accept} multiple={maxFiles !== 1} disabled={locked}
        aria-label="选择附件" aria-invalid={!!error}
        aria-describedby={[`${id}-prompt`, limits && `${id}-limits`, error && `${id}-error`].filter(Boolean).join(' ')}
        onChange={event => {
          add(event.currentTarget.files)
          event.currentTarget.value = ''
        }} />
      <span id={`${id}-prompt`}>
        <Upload size={17} aria-hidden />
        {readOnly ? '附件只读' : disabled ? '暂不可添加附件' : dragging ? '松开以添加附件' : '拖拽文件到此处或点击选择'}
      </span>
      {limits && <span className="sw-rc-help" id={`${id}-limits`}>{limits}</span>}
    </label>
    {error && <div className="sw-rc-error" role="alert" id={`${id}-error`}>{error}</div>}
  </div>
}

const statuses = {
  ready: { label: '已就绪', tone: 'ok' },
  uploading: { label: '上传中', tone: 'info' },
  error: { label: '上传失败', tone: 'danger' },
} as const

export interface AttachmentItem {
  id: string
  name: string
  size: number
  type?: string
  status?: keyof typeof statuses
  /** Optional local image for a thumbnail. No remote URL is fetched. */
  file?: File
}

function AttachmentIcon({ item }: { item: AttachmentItem }) {
  const { file, name, type = file?.type } = item
  const [preview, setPreview] = React.useState<{ file: File; src: string }>()
  React.useEffect(() => {
    setPreview(undefined)
    if (!file || !/^image\/(png|jpeg|gif|webp|avif)$/i.test(file.type)) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') setPreview({ file, src: reader.result })
    }
    reader.readAsDataURL(file)
    return () => reader.abort()
  }, [file])

  if (preview && preview.file === file) {
    return <img width={32} height={32} alt="" src={preview.src} onError={() => setPreview(undefined)} />
  }
  const Icon = type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif)$/i.test(name) ? FileImage
    : /\.(xlsx?|csv|ods)$/i.test(name) ? FileSpreadsheet
    : /\.(pdf|txt|docx?|md)$/i.test(name) || type?.startsWith('text/') ? FileText : FileIcon
  return <Icon size={18} aria-hidden />
}

export interface AttachmentListProps {
  items: readonly AttachmentItem[]
  onRemove?(item: AttachmentItem): void
}

export function AttachmentList({ items, onRemove }: AttachmentListProps) {
  if (!items.length) return null
  return <ul className="sw-rc-files" data-slot="attachment-list" aria-label="附件列表">
    {items.map(item => {
      const status = statuses[item.status ?? 'ready']
      return <li key={item.id}>
        <span className="sw-rc-file-icon"><AttachmentIcon item={item} /></span>
        <bdi title={item.name}>{item.name}</bdi>
        <span className="sw-rc-file-size">{formatBytes(item.size)}</span>
        <StatusPill tone={status.tone}>{status.label}</StatusPill>
        {onRemove && <Button size="icon-sm" variant="ghost" aria-label={`移除 ${item.name}`}
          onClick={() => onRemove(item)}><X size={16} aria-hidden /></Button>}
      </li>
    })}
  </ul>
}
