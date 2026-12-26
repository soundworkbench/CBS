import * as React from 'react'
import {
  ErrorCode,
  useDropzone,
  type Accept,
  type DropEvent,
  type FileError,
  type FileRejection,
} from 'react-dropzone'
import { Upload } from 'lucide-react'
import { cn } from './utils'

export type { Accept, DropEvent, FileError, FileRejection }
export { ErrorCode as FileDropzoneErrorCode }

export interface FileDropzoneRejection {
  file: File
  codes: string[]
  messages: string[]
}

export interface FileDropzoneProps {
  /**
   * Accepted MIME types mapped to allowed extensions, e.g.
   * `{ 'application/pdf': ['.pdf'], 'image/*': ['.png', '.jpg'] }`.
   *
   * Security note: Client-side validation only inspects the file extension and
   * browser-declared MIME type; the server MUST still verify real file headers
   * (magic bytes) and run security checks before persisting or serving files.
   */
  accept?: Accept
  /** Maximum file size in bytes per file. */
  maxSize?: number
  /** Minimum file size in bytes per file. */
  minSize?: number
  /** Maximum total number of files allowed. */
  maxFiles?: number
  /** Current number of already-selected files (used with `maxFiles` for cumulative checks). */
  currentCount?: number
  /** Allow selecting multiple files at once. Defaults to `maxFiles !== 1`. */
  multiple?: boolean
  /** Disable clicking, keyboard activation, and drag-and-drop. */
  disabled?: boolean
  /** Primary prompt text when idle. Defaults to `'拖拽文件到此处，或点击选择文件'`. */
  title?: string
  /** Primary prompt text while dragging files over the dropzone. */
  dragActiveTitle?: string
  /** Optional custom helper description. Auto-derived from limits when omitted. */
  description?: string
  /** Accessible label for the file input. Defaults to `'上传文件'`. */
  ariaLabel?: string
  /** Optional class name on the outer container. */
  className?: string
  /** Optional custom content rendered below the default prompt inside the dropzone. */
  children?: React.ReactNode
  /** Called with accepted files when validation passes. */
  onFilesAccepted?: (files: File[]) => void
  /** Called with localized rejection details whenever one or more files fail validation. */
  onFilesRejected?: (rejections: FileDropzoneRejection[]) => void
}

/** CBS 2.0 drag-active deep purple accent (rgb(36, 28, 115)) and quiet gray-white idle palette. */
const CBS_DRAG_ACTIVE_ACCENT = 'rgb(36, 28, 115)'
const CBS_DRAG_ACTIVE_TINT = 'rgba(36, 28, 115, 0.05)'

function formatFileSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toLocaleString('zh-CN', { maximumFractionDigits: 1 })} ${units[index]}`
}

function formatAcceptedTypes(accept?: Accept): string {
  if (!accept) return ''
  const labels: string[] = []
  for (const [mime, exts] of Object.entries(accept)) {
    const extList = Array.isArray(exts) ? exts : [exts]
    if (extList.length > 0) {
      for (const ext of extList) {
        if (ext && !labels.includes(ext)) labels.push(ext)
      }
    } else if (mime && !labels.includes(mime)) {
      labels.push(mime)
    }
  }
  return labels.join('、')
}

function translateFileError(
  error: FileError,
  file: File,
  options: {
    acceptedLabel: string
    maxSize?: number
    minSize?: number
    maxFiles?: number
    currentCount: number
  },
): string {
  switch (error.code) {
    case ErrorCode.FileInvalidType:
      return options.acceptedLabel
        ? `“${file.name}”文件类型不支持，仅支持 ${options.acceptedLabel}。`
        : `“${file.name}”文件类型不支持。`
    case ErrorCode.FileTooLarge:
      return options.maxSize != null
        ? `“${file.name}”超过大小限制（单个不超过 ${formatFileSize(options.maxSize)}）。`
        : `“${file.name}”超过允许的文件大小限制。`
    case ErrorCode.FileTooSmall:
      return options.minSize != null
        ? `“${file.name}”小于最小大小限制（单个不少于 ${formatFileSize(options.minSize)}）。`
        : `“${file.name}”小于允许的文件大小限制。`
    case ErrorCode.TooManyFiles:
      if (options.maxFiles != null) {
        return options.currentCount > 0
          ? `文件数量超出限制：最多上传 ${options.maxFiles} 个文件，当前已选 ${options.currentCount} 个。`
          : `文件数量超出限制：最多允许上传 ${options.maxFiles} 个文件。`
      }
      return '文件数量超出限制。'
    default:
      return error.message || `“${file.name}”未通过校验。`
  }
}

/**
 * File upload dropzone built on `react-dropzone` following CBS 2.0 visual tokens.
 *
 * - Idle state uses a quiet gray-white surface with a subtle 1px dashed border.
 * - Drag-active state switches to deep purple (`rgb(36, 28, 115)`) border and soft tint fill,
 *   with zero legacy candy colors and zero thick left vertical accent bars.
 * - Built-in client-side validation for extension/MIME, size bounds, and file count
 *   with localized Chinese error messages.
 *
 * @remarks
 * **安全声明**：前端仅校验文件扩展名与浏览器声明的 MIME 类型，无法识别伪造后缀或篡改的
 * Content-Type；服务端接收上传文件后仍须复核真实文件头（Magic Bytes）并执行安全校验。
 */
export function FileDropzone({
  accept,
  maxSize,
  minSize,
  maxFiles,
  currentCount = 0,
  multiple,
  disabled = false,
  title = '拖拽文件到此处，或点击选择文件',
  dragActiveTitle = '松开鼠标以添加文件',
  description,
  ariaLabel = '上传文件',
  className,
  children,
  onFilesAccepted,
  onFilesRejected,
}: FileDropzoneProps) {
  const id = React.useId()
  const [errorMessages, setErrorMessages] = React.useState<string[]>([])

  const acceptedLabel = React.useMemo(() => formatAcceptedTypes(accept), [accept])
  const allowMultiple = multiple ?? maxFiles !== 1

  const autoDescription = React.useMemo(() => {
    const parts = [
      acceptedLabel && `支持 ${acceptedLabel}`,
      maxSize != null && `单个不超过 ${formatFileSize(maxSize)}`,
      minSize != null && `单个不少于 ${formatFileSize(minSize)}`,
      maxFiles != null &&
        (currentCount > 0 ? `已选 ${currentCount}/${maxFiles} 个` : `最多 ${maxFiles} 个文件`),
    ].filter(Boolean)
    return parts.join(' · ')
  }, [acceptedLabel, maxSize, minSize, maxFiles, currentCount])

  const helperText = description ?? autoDescription

  // 安全边界说明：react-dropzone 在前端仅基于文件名扩展名与浏览器声明的 File.type (MIME)
  // 进行即时拦截，用于提升交互反馈；服务端仍须校验真实文件头（Magic Bytes）与内容安全。
  const handleDrop = React.useCallback(
    (acceptedFiles: File[], rawRejections: FileRejection[]) => {
      const normalizedRejections: FileDropzoneRejection[] = rawRejections.map((entry) => ({
        file: entry.file,
        codes: entry.errors.map((err) => String(err.code)),
        messages: entry.errors.map((err) =>
          translateFileError(err, entry.file, {
            acceptedLabel,
            maxSize,
            minSize,
            maxFiles,
            currentCount,
          }),
        ),
      }))

      // Enforce cumulative maxFiles when currentCount is tracked by the caller.
      if (maxFiles != null && currentCount + acceptedFiles.length > maxFiles) {
        const overflowMessage = translateFileError(
          { code: ErrorCode.TooManyFiles, message: 'Too many files' },
          acceptedFiles[0] ?? new File([], ''),
          { acceptedLabel, maxSize, minSize, maxFiles, currentCount },
        )
        const overflowRejections: FileDropzoneRejection[] = acceptedFiles.map((file) => ({
          file,
          codes: [ErrorCode.TooManyFiles],
          messages: [overflowMessage],
        }))
        const allRejections = [...normalizedRejections, ...overflowRejections]
        const uniqueMessages = Array.from(
          new Set(allRejections.flatMap((entry) => entry.messages)),
        )
        setErrorMessages(uniqueMessages)
        onFilesRejected?.(allRejections)
        return
      }

      if (normalizedRejections.length > 0) {
        const uniqueMessages = Array.from(
          new Set(normalizedRejections.flatMap((entry) => entry.messages)),
        )
        setErrorMessages(uniqueMessages)
        onFilesRejected?.(normalizedRejections)
      } else {
        setErrorMessages([])
      }

      if (acceptedFiles.length > 0) {
        onFilesAccepted?.(acceptedFiles)
      }
    },
    [
      acceptedLabel,
      currentCount,
      maxFiles,
      maxSize,
      minSize,
      onFilesAccepted,
      onFilesRejected,
    ],
  )

  const {
    getRootProps,
    getInputProps,
    isDragActive,
    isDragReject,
    isFocused,
  } = useDropzone({
    accept,
    maxSize,
    minSize,
    maxFiles,
    multiple: allowMultiple,
    disabled,
    useFsAccessApi: false,
    onDrop: handleDrop,
  })

  const hasError = errorMessages.length > 0
  const describedBy = [
    `${id}-prompt`,
    helperText ? `${id}-help` : undefined,
    hasError ? `${id}-error` : undefined,
  ]
    .filter(Boolean)
    .join(' ')

  const zoneStyle: React.CSSProperties = isDragReject
    ? {
        backgroundColor: 'var(--sw-status-danger-bg, rgb(252, 244, 245))',
        borderColor: 'var(--sw-status-danger-border, rgb(238, 213, 216))',
        color: 'var(--sw-status-danger-text, rgb(152, 43, 51))',
      }
    : isDragActive
      ? {
          backgroundColor: CBS_DRAG_ACTIVE_TINT,
          borderColor: CBS_DRAG_ACTIVE_ACCENT,
          color: CBS_DRAG_ACTIVE_ACCENT,
        }
      : {
          backgroundColor: 'var(--sw-filter-rail-surface, rgb(248, 249, 251))',
          borderColor: isFocused
            ? CBS_DRAG_ACTIVE_ACCENT
            : 'var(--sw-filter-rail-border, rgb(227, 230, 238))',
        }

  const rootProps = getRootProps({
    className: cn(
      'sw-file-dropzone flex flex-col items-center justify-center gap-1.5 rounded-md border border-dashed px-5 py-6 text-center transition-colors focus-visible:outline-none',
      disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
    ),
    style: zoneStyle,
  })

  const inputProps = getInputProps({
    'aria-label': ariaLabel,
    'aria-invalid': hasError || undefined,
    'aria-describedby': describedBy,
  })

  return (
    <div
      data-slot="file-dropzone-wrapper"
      className={cn('sw-file-dropzone-wrapper flex flex-col gap-2', className)}
    >
      <div
        {...rootProps}
        data-slot="file-dropzone"
        data-drag-active={isDragActive ? 'true' : undefined}
        data-drag-reject={isDragReject ? 'true' : undefined}
        data-disabled={disabled ? 'true' : undefined}
      >
        <input {...inputProps} />
        <Upload
          size={18}
          aria-hidden="true"
          style={{
            color: isDragReject
              ? 'var(--sw-status-danger-text, rgb(152, 43, 51))'
              : isDragActive
                ? CBS_DRAG_ACTIVE_ACCENT
                : 'var(--sw-muted-text, rgb(92, 100, 117))',
          }}
        />
        <div id={`${id}-prompt`} className="text-sm font-medium text-foreground">
          {isDragReject
            ? '部分文件不符合上传要求'
            : isDragActive
              ? dragActiveTitle
              : title}
        </div>
        {helperText ? (
          <div id={`${id}-help`} className="text-xs text-muted-foreground">
            {helperText}
          </div>
        ) : null}
        {children}
      </div>

      {hasError ? (
        <div
          id={`${id}-error`}
          role="alert"
          data-slot="file-dropzone-error"
          className="rounded-md border px-3 py-2 text-xs leading-5"
          style={{
            backgroundColor: 'var(--sw-status-danger-bg, rgb(252, 244, 245))',
            borderColor: 'var(--sw-status-danger-border, rgb(238, 213, 216))',
            color: 'var(--sw-status-danger-text, rgb(152, 43, 51))',
          }}
        >
          {errorMessages.map((message) => (
            <div key={message}>{message}</div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
