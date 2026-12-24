// The five stage reviews were once named after the stage they opened. Stored rows, archived
// decisions and stale clients can still carry those names, so readers and the startup
// migration share this one table.
const STAGE_REVIEWS = [
  { nodeKey: 'node_1_13', code: '1.13', opened: '市场立项', former: '任务书评审', name: '任务书评审' },
  { nodeKey: 'node_2_17', code: '2.17', opened: '方案立项', former: '市场评审', name: '市场评审' },
  { nodeKey: 'node_3_22', code: '3.22', opened: '研发立项', former: '计划决策评审', name: '研发评审' },
  { nodeKey: 'node_4_17', code: '4.17', opened: '验证立项', former: '研发决策评审', name: '验证评审' },
  { nodeKey: 'node_6_15', code: '6.15', opened: '推广立项', former: '发布决策评审', name: '发布评审' },
].map(r => ({
  ...r,
  inText: new RegExp(`${r.opened}(?:\\s*[（(]${r.former}[）)]|评审(?=决议))`, 'g'),
  asName: new RegExp(`^(${r.code.replace('.', '\\.')}\\s*)?(?:${r.opened}(?:评审)?(?:\\s*[（(][^（()）]*[）)])?|${r.former})$`),
}));

export const RENAMED_REVIEW_KEYS: readonly string[] = STAGE_REVIEWS.map(r => r.nodeKey);

/** Replaces former full review names and decision titles. Any other wording is left alone. */
export function currentReviewText(text: string): string {
  if (!text.includes('立项')) return text;
  return STAGE_REVIEWS.reduce((value, r) => value.replace(r.inText, r.name), text);
}

/** A node key also identifies short former names. Names chosen by a project are kept. */
export function currentReviewName(nodeKey: unknown, name: string): string {
  const review = STAGE_REVIEWS.find(r => r.nodeKey === nodeKey);
  const match = review?.asName.exec(name.trim());
  return review && match ? (match[1] ?? '') + review.name : currentReviewText(name);
}
