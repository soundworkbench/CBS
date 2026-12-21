import * as React from 'react'
import { AttachmentDropzone, AttachmentList, type AttachmentItem } from '../src/records'

export function AttachmentEditor({ items, onChange }: {
  items: AttachmentItem[]
  onChange(items: AttachmentItem[]): void
}) {
  const nextId = React.useRef(0)
  return <div>
    <AttachmentDropzone accept=".pdf,.xlsx,.png,.jpg,.jpeg" maxFiles={5} maxSizeBytes={10 * 1024 * 1024}
      currentCount={items.length}
      onFilesAdded={files => onChange([...items, ...files.map(file => ({
        id: `local-${nextId.current++}`, name: file.name, size: file.size, file,
      }))])} />
    <AttachmentList items={items} onRemove={item => onChange(items.filter(entry => entry.id !== item.id))} />
  </div>
}
