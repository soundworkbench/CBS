export const deliverableAccept = '.pdf,.docx,.xlsx,.pptx,.md,.markdown,.csv,.txt,.png,.jpg,.jpeg,.zip,.step,.stp,.iges,.igs,.stl';
export const maxDeliverableBytes = 200 * 1024 * 1024;

export function deliverableMime(name: string) {
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase();
  if (!deliverableAccept.split(',').includes(extension)) return null;
  switch (extension) {
    case '.pdf': return 'application/pdf';
    case '.png': return 'image/png';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.md':
    case '.markdown':
    case '.csv':
    case '.txt': return 'text/plain';
    default: return 'application/octet-stream';
  }
}
