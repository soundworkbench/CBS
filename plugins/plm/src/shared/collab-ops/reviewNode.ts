export function reviewNodeCommentId(projectId: string, nodeKey: string): string {
  return JSON.stringify([projectId.trim(), nodeKey.trim()]);
}

export function parseReviewNodeCommentId(id: string): [string, string] | null {
  try {
    const parts = JSON.parse(id);
    if (Array.isArray(parts) && parts.length === 2 && parts.every(p => typeof p === 'string' && p.trim())
      && reviewNodeCommentId(parts[0], parts[1]) === id) return [parts[0], parts[1]];
  } catch {
    // Legacy unqualified node keys cannot be safely attributed to a project.
  }
  return null;
}
