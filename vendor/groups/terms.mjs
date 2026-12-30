// From dsh-yangyu lib/store.js. See LICENSE.dsh-yangyu.
export function termsOf(query) {
  const result = new Set()
  const normalized = String(query ?? '').slice(0, 2048).normalize('NFKC').toLowerCase()
  for (const word of normalized.match(/[a-z0-9_]{2,}/g) || []) {
    result.add(word)
    if (result.size >= 64) return [...result]
  }
  for (const word of normalized.match(/\p{Script=Han}+/gu) || []) {
    const chars = [...word]
    if (chars.length === 1) result.add(word)
    for (let index = 0; index + 1 < chars.length; index++) {
      result.add(chars[index] + chars[index + 1])
      if (result.size >= 64) return [...result]
    }
  }
  return [...result]
}
