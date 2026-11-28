import { Children, createContext, isValidElement, useCallback, useContext, useId, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { publicUrl } from '../lib/publicUrls';

type Metadata = { title?: string; description?: string; canonical?: string; robots?: string; jsonLd?: string };
type MetadataRecord = { path: string; base: boolean; data: Metadata };
type Registry = (id: string, value: MetadataRecord | null) => void;
const RegistryContext = createContext<Registry | null>(null);

function updateHead(data: Metadata) {
  if (data.title) document.title = data.title;
  const values: Array<[string, string, { [name: string]: string }, string | undefined]> = [
    ['meta[name="description"]', 'meta', { name: 'description' }, data.description],
    ['link[rel="canonical"]', 'link', { rel: 'canonical' }, data.canonical],
    ['meta[name="robots"]', 'meta', { name: 'robots' }, data.robots],
    ['meta[property="og:title"]', 'meta', { property: 'og:title' }, data.title],
    ['meta[property="og:description"]', 'meta', { property: 'og:description' }, data.description],
    ['meta[property="og:url"]', 'meta', { property: 'og:url' }, data.canonical],
  ];
  for (const [selector, tag, attributes, content] of values) {
    if (content === undefined) continue;
    const existing = [...document.head.querySelectorAll(selector)];
    const node = existing.shift() ?? document.createElement(tag);
    for (const duplicate of existing) duplicate.remove();
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    node.setAttribute(tag === 'link' ? 'href' : 'content', content);
    node.setAttribute('data-veroro-head', 'true');
    if (!node.parentElement) document.head.appendChild(node);
  }
  const scripts = [...document.head.querySelectorAll('script#veroro-product-jsonld,script[type="application/ld+json"][data-rh]')];
  const script = scripts.shift() ?? document.createElement('script');
  for (const duplicate of scripts) duplicate.remove();
  if (data.jsonLd) {
    script.id = 'veroro-product-jsonld'; script.setAttribute('type', 'application/ld+json');
    script.textContent = data.jsonLd; script.setAttribute('data-veroro-head', 'true');
    if (!script.parentElement) document.head.appendChild(script);
  } else { script.remove(); }
}

/** One head writer avoids React 19 metadata hoisting plus Helmet both inserting
 * tags. Page records override route defaults and disappear on route unmount. */
export function MetadataProvider({ children }: { children: ReactNode }) {
  const [records, setRecords] = useState(new Map<string, MetadataRecord>());
  const register = useCallback<Registry>((id, value) => setRecords(previous => {
    const next = new Map(previous);
    if (value) next.set(id, value); else next.delete(id);
    return next;
  }), []);
  const resolved = useMemo(() => {
    const entries = [...records.values()];
    const base = entries.find(record => record.base);
    return entries.filter(record => !base || record.path === base.path)
      .sort((a, b) => Number(b.base) - Number(a.base))
      .reduce<Metadata>((merged, record) => ({ ...merged, ...record.data }), {});
  }, [records]);
  useLayoutEffect(() => { updateHead(resolved); }, [resolved]);
  return <RegistryContext.Provider value={register}>{children}</RegistryContext.Provider>;
}

export function PageMetadata({ children, base = false }: { children: ReactNode; base?: boolean }) {
  const { pathname } = useLocation();
  const id = useId();
  const register = useContext(RegistryContext);
  const data: Metadata = {};
  for (const child of Children.toArray(children)) {
    if (!isValidElement<{ children?: ReactNode; name?: string; content?: string; rel?: string; href?: string; type?: string }>(child)) continue;
    const props = child.props;
    if (child.type === 'title') data.title = String(props.children ?? '');
    if (child.type === 'meta' && props.name === 'description') data.description = props.content;
    if (child.type === 'meta' && props.name === 'robots') data.robots = props.content;
    if (child.type === 'link' && props.rel === 'canonical') data.canonical = props.href;
    if (child.type === 'script' && props.type === 'application/ld+json') data.jsonLd = String(props.children ?? '');
  }
  const serialized = JSON.stringify(data);
  useLayoutEffect(() => {
    const parsed: Metadata = JSON.parse(serialized);
    if (!register) { updateHead(parsed); return; }
    register(id, { path: pathname, base, data: parsed });
    return () => register(id, null);
  }, [base, id, pathname, register, serialized]);
  // Do not render these elements: React 19 would independently hoist them.
  return null;
}

export default function RouteMetadata() {
  const { pathname } = useLocation();
  const privatePage = /^\/(?:admin|profile|diary|login|auth|scan|account|analysis)(?:\/|$)/.test(pathname);
  return <PageMetadata base>
    <title>베로로 — 반려동물 제품 정보</title>
    <meta name="description" content="반려동물 제품의 등록된 원료·영양 정보와 확인 범위를 살펴보세요." />
    <link rel="canonical" href={publicUrl(pathname)} />
    <meta name="robots" content={privatePage ? 'noindex,nofollow' : 'index,follow'} />
  </PageMetadata>;
}
