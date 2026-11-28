export interface SearchViewPosition { targetOffset: number; scrollTop: number }
const positions = new Map<string, SearchViewPosition>();
/** Navigation metadata only: no cached products, private profiles or verdicts. */
export function rememberSearchView(key: string, value: SearchViewPosition) {
  positions.delete(key);
  positions.set(key, { targetOffset: Math.max(100, Math.min(10000, Number.isFinite(value.targetOffset) ? value.targetOffset : 100)),
    scrollTop: Math.max(0, Math.min(1000000, Number.isFinite(value.scrollTop) ? value.scrollTop : 0)) });
  if (positions.size > 64) positions.delete(positions.keys().next().value!);
}
export function readSearchView(key: string): SearchViewPosition | undefined { return positions.get(key); }
export function clearSearchViewMemory() { positions.clear(); }
