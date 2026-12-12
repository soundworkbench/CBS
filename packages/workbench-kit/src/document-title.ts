// Match the HTML document.title getter. Unicode spaces such as NBSP are significant.
export function normalizeDocumentTitle(value: string): string {
  return value.replace(/[\t\n\f\r ]+/g, ' ').replace(/^ | $/g, '');
}
