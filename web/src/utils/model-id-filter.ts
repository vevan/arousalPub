/**
 * 模型 ID 筛选：空白分词，各词均须作为子串出现（顺序无关）。
 * 例：`deep flash` 匹配 `deepseek/deepseek-v4-flash-latest`。
 */
export function modelIdMatchesFilter(id: string, query: string): boolean {
  const hay = id.toLowerCase()
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  if (tokens.length === 0) return true
  return tokens.every((tok) => hay.includes(tok))
}
