import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchIngredientReviewQueue, type IngredientReviewQueueRow } from '../../lib/adminApi';

const PAGE_SIZE = 20;

export default function AdminIngredientReviewQueue() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<IngredientReviewQueueRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    fetchIngredientReviewQueue(page, PAGE_SIZE, query).then(result => {
      if (!active) return;
      setRows(result.rows);
      setTotal(result.total);
    }).catch(err => {
      if (active) setError(err instanceof Error ? err.message : '목록을 불러오지 못했습니다.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, query, reload]);
  const transition = (nextPage: number, nextQuery = query) => {
    setLoading(true);
    setError('');
    setPage(nextPage);
    setQuery(nextQuery);
    setReload(value => value + 1);
  };
  return <section className="admin-card" style={{ padding: 20 }}>
    <h2>확인 필요 원료</h2>
    <p>원료 또는 전체 라벨 확인이 필요한 제품은 앱에서 자동으로 제외됩니다. 원문 대조와 원료 연결을 완료하면 공개 조건을 다시 검사합니다.</p>
    <form className="admin-filter-row" onSubmit={event => { event.preventDefault(); transition(1, search.trim()); }}>
      <input className="admin-input" aria-label="제품·원료 검색" placeholder="제품명, 브랜드, 원료명" value={search} onChange={event => setSearch(event.target.value)} />
      <button type="submit" className="admin-btn admin-btn-primary">검색</button>
      <button type="button" className="admin-btn" onClick={() => transition(page)}>새로고침</button>
    </form>
    {loading ? <p role="status">불러오는 중…</p> : error ? <p role="alert">{error}</p> : <>
      <p>검수 대상 {total.toLocaleString()}개 제품</p>
      {rows.length === 0 && <p>현재 검수 대상이 없습니다.</p>}
      {rows.map(row => <article key={row.id} style={{ padding: '16px 0', borderBottom: '1px solid var(--admin-border, #e5e7eb)' }}>
        <strong>{row.brand_name} {row.name}</strong>
        <p style={{ margin: '6px 0' }}>{row.reason} · 앱 비공개</p>
        {row.items.length > 0 && <ul>{row.items.map(item => <li key={item.id}>{item.raw} · {item.status === 'ambiguous' ? '후보 다수' : item.status === 'matched' ? '정의 확인 필요' : '원료 연결 필요'}</li>)}</ul>}
        <Link to={`/admin/products?q=${encodeURIComponent(row.name)}`}>제품 검수 열기</Link>
        {row.source_reference?.startsWith('https://') && <> · <a href={row.source_reference} target="_blank" rel="noreferrer">제조사 원문</a></>}
      </article>)}
      <div className="admin-filter-row" style={{ marginTop: 16 }}>
        <button className="admin-btn" disabled={page <= 1} onClick={() => transition(page - 1)}>이전</button>
        <span>{page} / {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span>
        <button className="admin-btn" disabled={page * PAGE_SIZE >= total} onClick={() => transition(page + 1)}>다음</button>
      </div>
    </>}
  </section>;
}
