/** `phrase` looks for the text as typed, `allWords` for every word of it in any order. */
export type SearchMode = 'phrase' | 'allWords'

/** What a search looks for, without regard to case. Empty when there is nothing to look for. */
export function searchTerms(search = '', mode: SearchMode = 'phrase'): string[] {
  const text = search.trim().toLowerCase()
  return !text ? [] : mode === 'phrase' ? [text] : text.split(/\s+/)
}

/** Whether a text contains all terms. Hosts that count hits themselves stay in step with the records this way. */
export function matchesTerms(text: string, terms: readonly string[]) {
  const lower = text.toLowerCase()
  return terms.every(term => lower.includes(term))
}
