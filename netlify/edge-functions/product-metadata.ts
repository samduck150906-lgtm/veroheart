import { buildProductMetadata } from '../../src/lib/productMetadata.ts';

interface EdgeContext {
  next(): Promise<Response>;
}

interface NetlifyEnvironment {
  env?: { get(name: string): string | undefined };
}

interface ProductMetadataRow {
  id: string;
  name: string;
  display_name?: string | null;
  brand_name?: string | null;
  variant_name?: string | null;
  net_weight_text?: string | null;
  slug?: string | null;
  image_url?: string | null;
  verification_status?: string | null;
  has_ingredients?: boolean;
  analysis_status?: string | null;
}

function readEnvironment(primary: string, fallback: string): string {
  const netlify = (globalThis as typeof globalThis & { Netlify?: NetlifyEnvironment }).Netlify;
  return netlify?.env?.get(primary) ?? netlify?.env?.get(fallback) ?? '';
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

async function fetchPublicProduct(id: string): Promise<ProductMetadataRow | null> {
  const supabaseUrl = readEnvironment('SUPABASE_URL', 'VITE_SUPABASE_URL');
  const anonKey = readEnvironment('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY');
  if (!supabaseUrl || !anonKey) return null;

  const url = new URL('/rest/v1/products', supabaseUrl);
  url.searchParams.set(
    'select',
    'id,name,display_name,brand_name,variant_name,net_weight_text,slug,image_url,verification_status,has_ingredients,analysis_status',
  );
  url.searchParams.set('id', `eq.${id}`);
  url.searchParams.set('is_visible', 'eq.true');
  url.searchParams.set('verification_status', 'in.(reviewed,verified)');
  url.searchParams.set('limit', '1');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const rows = await response.json();
    const row = Array.isArray(rows) && rows[0] ? rows[0] as ProductMetadataRow : null;
    return row?.verification_status === 'reviewed' || row?.verification_status === 'verified' ? row : null;
  } finally {
    clearTimeout(timeout);
  }
}

function injectMetadata(html: string, row: ProductMetadataRow, origin: string): string {
  const metadata = buildProductMetadata({
    id: row.id,
    name: row.name,
    displayName: row.display_name,
    brand: row.brand_name,
    variantName: row.variant_name,
    netWeightText: row.net_weight_text,
    slug: row.slug,
    imageUrl: row.image_url,
  }, origin);

  const robots = row.has_ingredients === true && row.analysis_status === 'ready' ? 'index,follow' : 'noindex,follow';
  return html
    .replace(/<meta\b[^>]*name=["']robots["'][^>]*>/gi, '')
    .replace(/<\/head>/i, `<meta name="robots" content="${robots}" /></head>`)
    .replace(
      /<title data-veroro-meta="title">[\s\S]*?<\/title>/i,
      `<title data-veroro-meta="title">${escapeHtmlText(metadata.title)}</title>`,
    )
    .replace(
      /<meta\b[^>]*data-veroro-meta="description"[^>]*>/i,
      `<meta data-rh="true" data-veroro-meta="description" name="description" content="${escapeHtmlAttribute(metadata.description)}" />`,
    )
    .replace(
      /<link\b[^>]*data-veroro-meta="canonical"[^>]*>/i,
      `<link data-rh="true" data-veroro-meta="canonical" rel="canonical" href="${escapeHtmlAttribute(metadata.canonicalUrl)}" />`,
    )
    .replace(
      /<script\b[^>]*id="veroro-product-jsonld"[^>]*>[\s\S]*?<\/script>/i,
      `<script data-rh="true" id="veroro-product-jsonld" type="application/ld+json">${safeJson(metadata.jsonLd)}</script>`,
    );
}

async function unavailableMetadata(shell: Response, url: URL, id: string): Promise<Response> {
  if (!shell.headers.get('content-type')?.toLowerCase().includes('text/html')) return shell;
  // A transient metadata read failure is not proof of a missing product. Keep
  // recovery available, but never index a home-page canonical or empty Product.
  const canonical = new URL(`/product/${id}`, url.origin).href;
  const html = (await shell.clone().text())
    .replace(/<title\b[^>]*data-veroro-meta="title"[^>]*>[\s\S]*?<\/title>/i, '<title data-veroro-meta="title">제품 정보 확인 중 | 베로로</title>')
    .replace(/<meta\b[^>]*data-veroro-meta="description"[^>]*>/i, '<meta data-veroro-meta="description" name="description" content="제품 정보를 확인하고 있습니다. 연결 상태를 확인한 뒤 다시 조회해 주세요." />')
    .replace(/<link\b[^>]*data-veroro-meta="canonical"[^>]*>/i, `<link data-veroro-meta="canonical" rel="canonical" href="${escapeHtmlAttribute(canonical)}" />`)
    .replace(/<script\b[^>]*id="veroro-product-jsonld"[^>]*>[\s\S]*?<\/script>/i, '')
    .replace(/<meta\b[^>]*name=["']robots["'][^>]*>/gi, '')
    .replace(/<\/head>/i, '<meta name="robots" content="noindex,follow" /></head>');
  const headers = new Headers(shell.headers);
  headers.delete('content-length'); headers.delete('content-encoding');
  headers.set('cache-control', 'no-store'); headers.set('netlify-cdn-cache-control', 'no-store');
  headers.set('x-robots-tag', 'noindex, follow');
  return new Response(html, { status: shell.status, statusText: shell.statusText, headers });
}

export default async function productMetadata(
  request: Request,
  context: EdgeContext,
): Promise<Response> {
  const shellPromise = context.next();
  const url = new URL(request.url);
  const match = /^\/product\/([0-9a-f-]{36})(?:\/[^/]+)?\/?$/i.exec(url.pathname);
  if (!match) return shellPromise;

  try {
    const row = await fetchPublicProduct(match[1]);
    const shell = await shellPromise;
    if (!row) return unavailableMetadata(shell, url, match[1]);
    if (!shell.headers.get('content-type')?.toLowerCase().includes('text/html')) return shell;

    const html = injectMetadata(await shell.clone().text(), row, url.origin);
    const headers = new Headers(shell.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    headers.set('cache-control', 'no-store');
    headers.set('netlify-cdn-cache-control', 'no-store');
    return new Response(html, {
      status: shell.status,
      statusText: shell.statusText,
      headers,
    });
  } catch {
    return unavailableMetadata(await shellPromise, url, match[1]);
  }
}

export const config = {
  path: '/product/*',
  onError: 'bypass',
};
