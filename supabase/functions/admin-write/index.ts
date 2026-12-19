import { handleLabelSource } from './labelSource.ts';
import { handleLabelItemMatching } from './labelItemMatching.ts';
import { isAdminSessionActorCurrent } from '../_shared/temporaryAdminSession.ts';
import { handleLabelReview } from './labelReview.ts';
import { handleSupport } from './support.ts';
import { deleteAccountData, ownedPhotoPath } from '../_shared/accountStorage.ts';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import {
  ALLOWED_ACTIONS,
  MAX_PAGE_SIZE,
  SETTINGS_KEYS,
  ValidationError,
  actorFromToken,
  clampPage,
  clampPageSize,
  decodeBase64,
  detectImage,
  escapeLike,
  normalizeIngredientPayload,
  normalizeNutritionPayload,
  normalizeCategoryOrder,
  normalizeCategoryPayload,
  normalizeProductCleanupItems,
  normalizeProductIngredientItems,
  normalizeProductPayload,
  normalizeSettingsPayload,
  optionalText,
  optionalUuid,
  requireText,
  requireUuid,
} from './validation.ts';

/**
 * 관리자 콘솔이 아닌 출처에서 이 함수를 브라우저로 호출하지 못하게 한다.
 *
 * 이전에는 `CORS_ALLOWED_ORIGINS` 가 비어 있으면 `*` 를 돌려줬다. 이 함수는
 * service_role 로 쓰기를 수행하는 관리자 전용 엔드포인트이므로 기본값이
 * "아무 사이트나 허용"이어서는 안 된다(토큰 검증은 별도로 하지만, CORS 는
 * 브라우저에서의 오용을 막는 1차 방어선이다).
 *
 * 그래서 시크릿이 설정돼 있지 않아도 안전하도록 알려진 운영 출처를 기본 허용
 * 목록으로 둔다. `CORS_ALLOWED_ORIGINS`(쉼표 구분)가 설정되면 그 값이 우선한다
 * — 도메인이 바뀌어도 재배포 없이 교체할 수 있다.
 */
const DEFAULT_ALLOWED_ORIGINS = [
  'https://veroro-admin.netlify.app',
  'http://localhost:5173',
  'http://localhost:4173',
];

function buildCorsHeaders(req: Request): Record<string, string> {
  const base = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-admin-token',
    Vary: 'Origin',
  };
  const raw = (Deno.env.get('CORS_ALLOWED_ORIGINS') ?? '').trim();
  const allowed = raw
    ? raw.split(',').map((s) => s.trim()).filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS;

  const origin = req.headers.get('Origin');
  if (origin && allowed.includes(origin)) return { ...base, 'Access-Control-Allow-Origin': origin };
  // 목록에 없는 출처에는 허용 목록의 첫 항목을 돌려준다 → 브라우저가 불일치로 차단한다.
  return { ...base, 'Access-Control-Allow-Origin': allowed[0] };
}

/**
 * admin-write — 관리자 쓰기/운영 프록시.
 *
 * anon 키로는 products / ingredients / product_ingredients / app_settings 에 쓸 수 없다
 * (RLS: public SELECT만). 이 함수는 service_role 키(서버 전용)로 쓰기를 수행하되,
 * 요청자가 관리자인지 x-admin-token 헤더(=btoa("id:pw"))를 SHA-256 비교로 검증한다.
 * service_role 키는 절대 클라이언트로 노출되지 않는다.
 *
 * verify_jwt = false (config.toml) — 관리자는 Supabase 인증 사용자가 아니므로
 * 자체 토큰 검증을 사용한다.
 *
 * 모든 action은 (1) 인증 → (2) payload 검증 → (3) 허용 컬럼 화이트리스트 →
 * (4) 실행 → (5) 감사 로그 순서를 따른다. 클라이언트가 보낸 테이블명/컬럼명을
 * 그대로 쿼리에 사용하는 경로는 존재하지 않는다.
 */

// 허용 관리자 토큰의 SHA-256 (btoa("id:pw") 문자열의 해시). 평문 자격증명은 두지 않는다.
const ALLOWED_TOKEN_HASHES = new Set([
  '0a6a2e1f8723c72cf8e729d3ea6af059f6c6d3035b589eaf7e53f7a9f10e3f7d',
]);

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function json(body: unknown, status: number, cors: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

// ── 인증 실패 레이트리밋(인스턴스 로컬) ──────────────────────────────────────
// Edge 인스턴스가 살아 있는 동안만 유지되는 경량 방어. 완전한 brute-force 차단은
// 아니지만 단일 인스턴스에 대한 연속 시도를 크게 늦춘다.
const FAIL_WINDOW_MS = 5 * 60_000;
const FAIL_LIMIT = 10;
const failures = new Map<string, { count: number; first: number }>();

function clientKey(req: Request): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('cf-connecting-ip') ||
    'unknown'
  );
}

function isRateLimited(key: string): boolean {
  const entry = failures.get(key);
  if (!entry) return false;
  if (Date.now() - entry.first > FAIL_WINDOW_MS) {
    failures.delete(key);
    return false;
  }
  return entry.count >= FAIL_LIMIT;
}

function recordFailure(key: string) {
  const entry = failures.get(key);
  if (!entry || Date.now() - entry.first > FAIL_WINDOW_MS) {
    failures.set(key, { count: 1, first: Date.now() });
    return;
  }
  entry.count += 1;
}

// deno-lint-ignore no-explicit-any
type Db = any;

const SAVED_PRODUCT_COLUMNS =
  'id, name, brand_name, main_category, sub_category, target_pet_type, verification_status, is_visible';

function savedProductMatches(saved: Record<string, unknown> | null, expected: Record<string, unknown>): boolean {
  return Boolean(
    saved &&
    saved.name === expected.name &&
    saved.brand_name === expected.brand_name &&
    (typeof expected.is_visible !== 'boolean' || saved.is_visible === expected.is_visible),
  );
}

const ADMIN_SESSION_SECONDS = 8 * 60 * 60;

// Operator-provisioned QA account: no client signup, plaintext password, or
// permanent access. Both credential login and issued sessions share the deadline.
function temporaryAdminExpiry(actor: string): number {
  const id = Deno.env.get('TEMP_ADMIN_ID') ?? '';
  const expiry = Number(Deno.env.get('TEMP_ADMIN_EXPIRES_AT'));
  const now = Math.floor(Date.now() / 1000);
  if (!/^qa-[a-z0-9-]{1,40}$/.test(id) || actor !== id || !Number.isSafeInteger(expiry)
    || expiry <= now || expiry > now + 3600) return 0;
  return expiry;
}

function temporaryAdminAllowed(hash: string, actor: string): boolean {
  const expected = Deno.env.get('TEMP_ADMIN_CREDENTIAL_SHA256') ?? '';
  return /^[a-f0-9]{64}$/.test(expected) && hash === expected && temporaryAdminExpiry(actor) > 0;
}

function base64UrlEncode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

async function sessionKey(secret: string, usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usage,
  );
}

async function issueAdminSession(actor: string, secret: string): Promise<string> {
  const temporaryExpiry = temporaryAdminExpiry(actor);
  if (actor.startsWith('qa-') && !temporaryExpiry) throw new Error('Temporary administrator expired');
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({
    actor,
    exp: temporaryExpiry || Math.floor(Date.now() / 1000) + ADMIN_SESSION_SECONDS,
    nonce: crypto.randomUUID(),
  })));
  const message = `v1.${payload}`;
  const signature = new Uint8Array(await crypto.subtle.sign(
    'HMAC',
    await sessionKey(secret, ['sign']),
    new TextEncoder().encode(message),
  ));
  return `${message}.${base64UrlEncode(signature)}`;
}

async function verifyAdminSession(token: string, secret: string): Promise<string | null> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  try {
    const valid = await crypto.subtle.verify(
      'HMAC',
      await sessionKey(secret, ['verify']),
      base64UrlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1]))) as {
      actor?: unknown;
      exp?: unknown;
    };
    if (typeof payload.actor !== 'string' || !payload.actor || payload.actor.length > 64) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (!isAdminSessionActorCurrent(payload.actor, payload.exp, (key) => Deno.env.get(key))) return null;
      return payload.actor;
  } catch {
    return null;
  }
}

async function authenticateAdminToken(token: string, secret: string): Promise<string | null> {
  if (token.startsWith('v1.')) return verifyAdminSession(token, secret);
  const hash = await sha256Hex(token);
  const actor = actorFromToken(token);
  if (!ALLOWED_TOKEN_HASHES.has(hash) && !temporaryAdminAllowed(hash, actor)) return null;
  return actor;
}

const SAVED_INGREDIENT_COLUMNS =
  'id, created_at, name_ko, name_en, risk_level, description, category, is_visible, aliases, nutrition_tags, caution_conditions, allergy_triggers, moisture_pct, crude_protein_pct, crude_fat_pct, crude_ash_pct, crude_fiber_pct, nutrition_source';

interface AuthUserRecord {
  id: string;
  email?: string | null;
  phone?: string | null;
  created_at?: string | null;
  last_sign_in_at?: string | null;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  is_anonymous?: boolean;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
  identities?: Array<{
    id?: string;
    identity_id?: string;
    provider?: string;
    identity_data?: Record<string, unknown>;
  }>;
}

interface PublicUserProfile {
  id: string;
  nickname: string | null;
  created_at: string | null;
}

/**
 * 회원 목록의 원본은 public.users가 아니라 Supabase Auth다.
 *
 * 프로필 트리거가 생기기 전에 가입했거나 트리거가 일시 실패한 계정은
 * auth.users에는 존재하지만 public.users에는 없을 수 있다. 관리자 콘솔에서
 * 이런 실제 가입자를 놓치지 않도록 Auth Admin API를 끝까지 페이지 조회한다.
 */
async function listRegisteredAuthUsers(db: Db): Promise<AuthUserRecord[]> {
  const users: AuthUserRecord[] = [];
  const perPage = 1000;

  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const batch = (data?.users ?? []) as AuthUserRecord[];
    users.push(...batch);

    const total = Number(data?.total ?? 0);
    if (batch.length < perPage || (total > 0 && users.length >= total)) break;
    if (page === 100) throw new Error('회원 수가 관리자 조회 한도를 초과했습니다.');
  }

  return users.filter((user) => {
    const provider = typeof user.app_metadata?.provider === 'string' ? user.app_metadata.provider : '';
    return !user.is_anonymous && provider !== 'anonymous';
  });
}

async function loadPublicUserProfiles(db: Db, ids: string[]): Promise<Map<string, PublicUserProfile>> {
  const profiles = new Map<string, PublicUserProfile>();
  const chunkSize = 200;

  for (let offset = 0; offset < ids.length; offset += chunkSize) {
    const chunk = ids.slice(offset, offset + chunkSize);
    const { data, error } = await db
      .from('users')
      .select('id, nickname, created_at')
      .in('id', chunk);
    if (error) throw error;
    for (const profile of (data ?? []) as PublicUserProfile[]) profiles.set(profile.id, profile);
  }

  return profiles;
}

function authProvider(user: AuthUserRecord): string {
  const provider = user.app_metadata?.provider;
  if (typeof provider === 'string' && provider.trim()) return provider;
  const providers = user.app_metadata?.providers;
  if (Array.isArray(providers) && typeof providers[0] === 'string') return providers[0];
  return 'email';
}

function memberNickname(user: AuthUserRecord, profile?: PublicUserProfile): string {
  const metadata = user.user_metadata ?? {};
  const candidates = [
    profile?.nickname,
    metadata.nickname,
    metadata.name,
    metadata.full_name,
    user.email?.split('@')[0],
  ];
  const found = candidates.find((value) => typeof value === 'string' && value.trim().length > 0);
  return typeof found === 'string' ? found.trim() : '이름 없음';
}

function memberLoginId(user: AuthUserRecord): { loginId: string; loginIdKind: string } {
  if (user.email?.trim()) return { loginId: user.email.trim(), loginIdKind: 'email' };
  if (user.phone?.trim()) return { loginId: user.phone.trim(), loginIdKind: 'phone' };

  const identity = user.identities?.find((item) => item.provider && item.provider !== 'email');
  const identityEmail = identity?.identity_data?.email;
  if (typeof identityEmail === 'string' && identityEmail.trim()) {
    return { loginId: identityEmail.trim(), loginIdKind: 'email' };
  }

  const provider = identity?.provider ?? authProvider(user);
  const providerId = identity?.identity_data?.sub ?? identity?.identity_id ?? identity?.id;
  if ((typeof providerId === 'string' || typeof providerId === 'number') && String(providerId).trim()) {
    return { loginId: `${provider}:${String(providerId).trim()}`, loginIdKind: 'provider' };
  }

  return { loginId: user.id, loginIdKind: 'internal' };
}

function toAdminMember(user: AuthUserRecord, profile?: PublicUserProfile) {
  const login = memberLoginId(user);
  return {
    id: user.id,
    email: user.email ?? null,
    ...login,
    nickname: memberNickname(user, profile),
    provider: authProvider(user),
    profileMissing: !profile,
    emailConfirmed: Boolean(user.email_confirmed_at ?? user.confirmed_at),
    lastSignInAt: user.last_sign_in_at ?? null,
    createdAt: user.created_at ?? profile?.created_at ?? '',
  };
}

async function audit(
  db: Db,
  actor: string,
  action: string,
  targetTable: string | null,
  targetId: string | null,
  detail: Record<string, unknown> = {},
) {
  // 감사 로그 실패가 본 작업을 되돌리지 않도록 오류를 삼킨다(서버 로그에만 남긴다).
  const { error } = await db.from('admin_audit_log').insert({
    actor,
    action,
    target_table: targetTable,
    target_id: targetId,
    detail,
  });
  if (error) console.error('audit log failed:', error.message);
}

// ── action 핸들러 ───────────────────────────────────────────────────────────

async function replaceProductIngredients(db: Db, productId: string, rawItems: unknown): Promise<number> {
  const items = normalizeProductIngredientItems(rawItems);
  const { data, error } = await db.rpc('admin_replace_product_ingredients', {
    p_product_id: productId,
    p_items: items,
  });
  if (error) throw error;
  return typeof data === 'number' ? data : items.length;
}

// ── 삭제 안전망(휴지통) ──────────────────────────────────────────────────────
//
// 삭제 자체는 그대로 두고, 삭제 직전 상태를 스냅샷으로 남긴다. soft delete 로
// 바꾸면 앱의 모든 제품 조회에 필터를 더해야 하고 한 곳만 빠져도 삭제한 제품이
// 사용자에게 다시 보이기 때문이다.

/** 제품 스냅샷 — 제품 행 + cascade 로 함께 사라지는 자식 행. */
async function snapshotProduct(db: Db, id: string): Promise<Record<string, unknown> | null> {
  const { data: product, error } = await db.from('products').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!product) return null;

  const [links, nutrition, reviews] = await Promise.all([
    db.from('product_ingredients').select('*').eq('product_id', id),
    db.from('nutritional_profiles').select('*').eq('product_id', id),
    db.from('reviews').select('*').eq('product_id', id),
  ]);
  if (links.error) throw links.error;
  if (nutrition.error) throw nutrition.error;
  if (reviews.error) throw reviews.error;

  return {
    product,
    product_ingredients: links.data ?? [],
    nutritional_profiles: nutrition.data ?? [],
    reviews: reviews.data ?? [],
  };
}

async function putInTrash(
  db: Db,
  actor: string,
  entityType: 'product' | 'ingredient',
  entityId: string,
  label: string,
  subLabel: string | null,
  snapshot: Record<string, unknown>,
): Promise<void> {
  const { error } = await db.from('admin_trash').insert({
    entity_type: entityType,
    entity_id: entityId,
    label,
    sub_label: subLabel,
    snapshot,
    deleted_by: actor,
  });
  // 스냅샷을 남기지 못하면 삭제하지 않는다 — 복원할 수 없는 삭제는 만들지 않는다.
  if (error) throw error;
}

serve(async (req) => {
  const cors = buildCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, cors);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !serviceKey) return json({ error: '서버 환경변수 누락' }, 500, cors);
  // 별도 세션 시크릿이 없을 때도 서버 전용 service_role을 KDF 입력으로 사용한다.
  // 어떤 경우에도 이 값이나 원본 관리자 자격증명은 응답/로그에 남기지 않는다.
  const sessionSecret = Deno.env.get('ADMIN_SESSION_SECRET') ?? serviceKey;

  // ── 관리자 토큰 검증 (가장 먼저) ──
  const ipKey = clientKey(req);
  if (isRateLimited(ipKey)) {
    return json({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, 429, cors);
  }

  const token = req.headers.get('x-admin-token') ?? '';
  const actor = token ? await authenticateAdminToken(token, sessionSecret) : null;
  if (!actor) {
    recordFailure(ipKey);
    // 계정 존재 여부를 구분하지 않는 단일 메시지
    return json({ error: '관리자 인증 실패' }, 401, cors);
  }

  const db = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: '요청 본문을 해석할 수 없습니다.' }, 400, cors);
  }

  const action = typeof body?.action === 'string' ? body.action : '';

  try {
    switch (action) {
      case 'correctPet':
      case 'correctFeedingLog':
      case 'moderateReview':
      case 'getMemberActivity':
      case 'listAdminAudit':
      case 'listAdminReviews':
        return json(await handleSupport(db, actor, action, body), 200, cors);
      // ── 인증 확인 ──────────────────────────────────────────────────────
      case 'createAdminSession':
        if (token.startsWith('v1.')) return json({ error: 'Reauthentication required' }, 401, cors);
        return json({ ok: true, sessionToken: await issueAdminSession(actor, sessionSecret) }, 200, cors);

      case 'verifyAdmin':
        return json({ ok: true, actor }, 200, cors);

      // ── 제품 ───────────────────────────────────────────────────────────
      case 'saveProduct': {
        const product = normalizeProductPayload((body.product ?? {}) as Record<string, unknown>);
        const rawProduct = (body.product ?? {}) as Record<string, unknown>;

        let productId = optionalUuid(rawProduct.id, '제품 ID');
        let previousName: string | null = null;
        if (productId) {
          const { data: existing, error: findErr } = await db
            .from('products').select('id, name').eq('id', productId).maybeSingle();
          if (findErr) throw findErr;
          if (!existing) throw new ValidationError('수정할 제품을 찾을 수 없습니다.');
          previousName = typeof existing.name === 'string' ? existing.name : null;
          const { data: updated, error } = await db
            .from('products')
            .update(product)
            .eq('id', productId)
            .select(SAVED_PRODUCT_COLUMNS)
            .single();
          if (error) throw error;
          if (!savedProductMatches(updated, product)) {
            throw new Error('제품 수정 결과가 요청한 제품명/브랜드와 일치하지 않습니다.');
          }
        } else {
          const { data, error } = await db
            .from('products')
            .insert([product])
            .select(SAVED_PRODUCT_COLUMNS)
            .single();
          if (error) throw error;
          productId = data?.id ?? null;
          if (!savedProductMatches(data, product)) {
            throw new Error('제품 등록 결과가 요청한 제품명/브랜드와 일치하지 않습니다.');
          }
        }
        if (!productId) throw new Error('제품 ID를 확인할 수 없습니다.');

        // 보장성분(선택) — 값이 있을 때만 upsert
        const nutrition = body.nutrition
          ? normalizeNutritionPayload(body.nutrition as Record<string, unknown>)
          : null;
        if (nutrition && Object.keys(nutrition).length > 0) {
          const { error: npErr } = await db
            .from('nutritional_profiles')
            .upsert({ product_id: productId, ...nutrition }, { onConflict: 'product_id' });
          if (npErr) throw npErr;
        }

        // 원재료 연결(선택) — 연결 목록 자체는 RPC 한 트랜잭션으로 교체
        let ingredientCount: number | null = null;
        if (body.ingredients !== undefined) {
          ingredientCount = await replaceProductIngredients(db, productId, body.ingredients);
        }

        // 모든 부가 저장이 끝난 뒤 최종 행을 다시 읽어 응답과 감사 로그의 근거로 쓴다.
        const { data: confirmedProduct, error: confirmErr } = await db
          .from('products')
          .select(SAVED_PRODUCT_COLUMNS)
          .eq('id', productId)
          .single();
        if (confirmErr) throw confirmErr;
        if (!savedProductMatches(confirmedProduct, product)) {
          throw new Error('저장 후 제품 조회 결과가 요청한 값과 일치하지 않습니다.');
        }

        await audit(db, actor, 'saveProduct', 'products', productId, {
          previousName,
          name: confirmedProduct.name,
          isVisible: confirmedProduct.is_visible,
          ingredientCount,
        });
        return json({ ok: true, id: productId, ingredientCount, product: confirmedProduct }, 200, cors);
      }

      case 'deleteProduct': {
        const id = requireUuid(body.id, '제품 ID');
        const snapshot = await snapshotProduct(db, id);
        if (!snapshot) throw new ValidationError('삭제할 제품을 찾을 수 없습니다.');
        const product = snapshot.product as Record<string, unknown>;

        await putInTrash(
          db,
          actor,
          'product',
          id,
          String(product.name ?? '이름 없는 제품'),
          (product.brand_name as string | null) ?? null,
          snapshot,
        );

        const { error } = await db.from('products').delete().eq('id', id);
        if (error) throw error;
        await audit(db, actor, 'deleteProduct', 'products', id, { name: product.name, restorable: true });
        return json({ ok: true, restorable: true }, 200, cors);
      }

      case 'setProductVisibility': {
        const id = requireUuid(body.id, '제품 ID');
        if (typeof body.isVisible !== 'boolean') {
          throw new ValidationError('제품 노출 상태는 불리언이어야 합니다.');
        }
        const { data: product, error } = await db
          .from('products')
          .update({ is_visible: body.isVisible })
          .eq('id', id)
          .select('id, name, is_visible')
          .single();
        if (error) throw error;
        if (!product || product.is_visible !== body.isVisible) {
          throw new Error('제품 노출 상태 저장 결과가 요청과 일치하지 않습니다.');
        }
        await audit(db, actor, 'setProductVisibility', 'products', id, {
          name: product.name,
          isVisible: product.is_visible,
        });
        return json({ ok: true, product }, 200, cors);
      }

      case 'saveProductIngredients': {
        const productId = requireUuid(body.productId ?? body.product_id, '제품 ID');
        const count = await replaceProductIngredients(db, productId, body.items);
        await audit(db, actor, 'saveProductIngredients', 'product_ingredients', productId, { count });
        return json({ ok: true, count }, 200, cors);
      }

      case 'uploadProductImage': {
        const bytes = decodeBase64(body.fileBase64 ?? body.file_base64);
        const { mime, ext } = detectImage(bytes);
        const productId = optionalUuid(body.productId ?? body.product_id, '제품 ID');
        const folder = productId ?? 'unassigned';
        const path = `${folder}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

        const { error } = await db.storage.from('product-images').upload(path, bytes, {
          contentType: mime,
          cacheControl: '31536000',
          upsert: false,
        });
        if (error) throw error;

        const { data } = db.storage.from('product-images').getPublicUrl(path);
        await audit(db, actor, 'uploadProductImage', 'storage.objects', path, { bytes: bytes.length, mime });
        return json({ ok: true, path, publicUrl: data?.publicUrl ?? null }, 200, cors);
      }

      // ── 성분 ───────────────────────────────────────────────────────────
      case 'saveIngredient': {
        const raw = (body.ingredient ?? body.payload ?? {}) as Record<string, unknown>;
        const ingredient = normalizeIngredientPayload(raw);
        const id = optionalUuid(raw.id, '성분 ID');

        if (id) {
          const { data: existing, error: findErr } = await db
            .from('ingredients').select('id').eq('id', id).maybeSingle();
          if (findErr) throw findErr;
          if (!existing) throw new ValidationError('수정할 성분을 찾을 수 없습니다.');

          // name_ko 는 UNIQUE — 다른 행과 충돌하는지 먼저 확인해 친절한 메시지를 준다.
          const { data: dupe, error: dupErr } = await db
            .from('ingredients')
            .select('id')
            .ilike('name_ko', escapeLike(ingredient.name_ko as string))
            .neq('id', id)
            .maybeSingle();
          if (dupErr) throw dupErr;
          if (dupe) throw new ValidationError('같은 이름의 성분이 이미 있습니다.');

          const { data: updated, error } = await db
            .from('ingredients')
            .update(ingredient)
            .eq('id', id)
            .select(SAVED_INGREDIENT_COLUMNS)
            .single();
          if (error) throw error;
          if (!updated || updated.name_ko !== ingredient.name_ko || updated.risk_level !== ingredient.risk_level) {
            throw new Error('성분 수정 결과가 요청한 값과 일치하지 않습니다.');
          }
          await audit(db, actor, 'saveIngredient', 'ingredients', id, {
            name_ko: updated.name_ko,
            category: updated.category,
          });
          return json({ ok: true, id, ingredient: updated }, 200, cors);
        }

        const { data: dupe, error: dupErr } = await db
          .from('ingredients')
          .select('id')
          .ilike('name_ko', escapeLike(ingredient.name_ko as string))
          .maybeSingle();
        if (dupErr) throw dupErr;
        if (dupe) throw new ValidationError('같은 이름의 성분이 이미 있습니다.');

        const { data, error } = await db
          .from('ingredients')
          .insert([ingredient])
          .select(SAVED_INGREDIENT_COLUMNS)
          .single();
        if (error) throw error;
        if (!data || data.name_ko !== ingredient.name_ko || data.risk_level !== ingredient.risk_level) {
          throw new Error('성분 등록 결과가 요청한 값과 일치하지 않습니다.');
        }
        await audit(db, actor, 'saveIngredient', 'ingredients', data.id, {
          name_ko: data.name_ko,
          category: data.category,
        });
        return json({ ok: true, id: data.id, ingredient: data }, 200, cors);
      }

      case 'deleteIngredient': {
        const id = requireUuid(body.id, '성분 ID');

        // 제품에 연결된 성분은 삭제하지 않는다(cascade 로 링크가 함께 사라지는 것을 막는다).
        const { count, error: linkErr } = await db
          .from('product_ingredients')
          .select('product_id', { count: 'exact', head: true })
          .eq('ingredient_id', id);
        if (linkErr) throw linkErr;

        if ((count ?? 0) > 0) {
          return json(
            {
              error: `이 성분은 ${count}개 제품에 연결되어 있어 삭제할 수 없습니다. 먼저 제품에서 연결을 해제해 주세요.`,
              linkedProductCount: count,
            },
            409,
            cors,
          );
        }

        const { data: ingredient, error: loadError } = await db
          .from('ingredients').select('*').eq('id', id).maybeSingle();
        if (loadError) throw loadError;
        if (!ingredient) throw new ValidationError('삭제할 성분을 찾을 수 없습니다.');

        await putInTrash(
          db,
          actor,
          'ingredient',
          id,
          String(ingredient.name_ko ?? '이름 없는 성분'),
          (ingredient.name_en as string | null) ?? null,
          { ingredient },
        );

        const { error } = await db.from('ingredients').delete().eq('id', id);
        if (error) throw error;
        await audit(db, actor, 'deleteIngredient', 'ingredients', id, {
          name_ko: ingredient.name_ko,
          restorable: true,
        });
        return json({ ok: true, restorable: true }, 200, cors);
      }

      case 'ingredientUsage': {
        const id = requireUuid(body.id, '성분 ID');
        const { count, error } = await db
          .from('product_ingredients')
          .select('product_id', { count: 'exact', head: true })
          .eq('ingredient_id', id);
        if (error) throw error;
        return json({ ok: true, linkedProductCount: count ?? 0 }, 200, cors);
      }

      // ── 미매칭 성분 검수 큐 ────────────────────────────────────────────
      case 'mapUnmatchedIngredient': {
        const id = requireUuid(body.id, '큐 항목 ID');
        const ingredientId = optionalUuid(body.ingredientId ?? body.ingredient_id, '성분 ID');
        const canonicalId = optionalUuid(
          body.canonicalIngredientId ?? body.canonical_ingredient_id,
          'canonical 성분 ID',
        );
        if (!ingredientId && !canonicalId) {
          throw new ValidationError('매핑할 성분을 선택해 주세요.');
        }
        if (ingredientId) {
          const { data, error } = await db.from('ingredients').select('id').eq('id', ingredientId).maybeSingle();
          if (error) throw error;
          if (!data) throw new ValidationError('선택한 성분을 찾을 수 없습니다.');
        }

        const { error } = await db
          .from('unmatched_ingredients')
          .update({
            status: 'mapped',
            mapped_ingredient_id: ingredientId,
            mapped_canonical_ingredient_id: canonicalId,
            review_note: optionalText(body.note, '검수 메모'),
            reviewed_by: actor,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', id);
        if (error) throw error;

        await audit(db, actor, 'mapUnmatchedIngredient', 'unmatched_ingredients', id, {
          ingredientId,
          canonicalId,
        });
        return json({ ok: true }, 200, cors);
      }

      case 'ignoreUnmatchedIngredient': {
        const id = requireUuid(body.id, '큐 항목 ID');
        const { error } = await db
          .from('unmatched_ingredients')
          .update({
            status: 'ignored',
            review_note: optionalText(body.note, '검수 메모'),
            reviewed_by: actor,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', id);
        if (error) throw error;
        await audit(db, actor, 'ignoreUnmatchedIngredient', 'unmatched_ingredients', id);
        return json({ ok: true }, 200, cors);
      }

      case 'reopenUnmatchedIngredient': {
        const id = requireUuid(body.id, '큐 항목 ID');
        const { error } = await db
          .from('unmatched_ingredients')
          .update({
            status: 'pending',
            mapped_ingredient_id: null,
            mapped_canonical_ingredient_id: null,
            reviewed_by: actor,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', id);
        if (error) throw error;
        await audit(db, actor, 'reopenUnmatchedIngredient', 'unmatched_ingredients', id);
        return json({ ok: true }, 200, cors);
      }

      // ── 시스템 설정 ────────────────────────────────────────────────────
      case 'getSettings': {
        // 관리자 화면은 공개 RLS 상태와 무관하게 현재 저장값을 정확히 읽어야 한다.
        const { data, error } = await db
          .from('app_settings')
          .select('key, value, description, updated_at, updated_by')
          .in('key', [...SETTINGS_KEYS])
          .order('key', { ascending: true });
        if (error) throw error;
        return json({ ok: true, settings: data ?? [] }, 200, cors);
      }

      case 'saveSettings': {
        // 허용 키 화이트리스트 + 값 크기 검증. 목록 밖 키가 있으면 전체를 거부한다.
        const entries = normalizeSettingsPayload(body.settings);

        const now = new Date().toISOString();
        const rows = entries.map(([key, value]) => ({
          key,
          value,
          is_public: true,
          updated_at: now,
          updated_by: actor,
        }));
        // UPDATE만 쓰면 행이 누락된 환경에서 0건이 바뀌어도 성공으로 보인다.
        // UPSERT 후 반환 행 수까지 확인해 관리자에게 거짓 성공을 보여주지 않는다.
        const { data, error } = await db
          .from('app_settings')
          .upsert(rows, { onConflict: 'key' })
          .select('key');
        if (error) throw error;
        if ((data ?? []).length !== entries.length) {
          throw new Error('설정 저장 결과를 확인할 수 없습니다. 다시 시도해 주세요.');
        }

        await audit(db, actor, 'saveSettings', 'app_settings', null, { keys: entries.map(([k]) => k) });
        return json({ ok: true, saved: entries.length }, 200, cors);
      }

      // ── 제품 데이터 보완 큐 / 출처 ────────────────────────────────────
      case 'saveProductSource': {
        const productId = requireUuid(body.productId ?? body.product_id, '제품 ID');
        const sourceUrl = requireText(body.sourceUrl ?? body.source_url, '출처 URL', 2000);
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(sourceUrl);
        } catch {
          throw new ValidationError('출처 URL 형식이 올바르지 않습니다.');
        }
        if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
          throw new ValidationError('출처 URL은 http 또는 https만 허용됩니다.');
        }

        const sourceType = requireText(body.sourceType ?? body.source_type, '출처 유형', 40);
        const confidence = requireText(body.confidence, '신뢰도', 40);
        const allowedSourceTypes = new Set([
          'manufacturer', 'brand_official', 'official_distributor', 'retailer', 'label_image', 'other',
        ]);
        const allowedConfidence = new Set(['official', 'high', 'medium_high', 'medium', 'low', 'unverified']);
        if (!allowedSourceTypes.has(sourceType)) throw new ValidationError('출처 유형이 올바르지 않습니다.');
        if (!allowedConfidence.has(confidence)) throw new ValidationError('출처 신뢰도가 올바르지 않습니다.');

        const fieldsVerified = Array.isArray(body.fieldsVerified)
          ? body.fieldsVerified.map((value) => String(value).trim()).filter(Boolean).slice(0, 30)
          : [];
        const row = {
          product_id: productId,
          source_type: sourceType,
          source_url: parsedUrl.toString(),
          source_title: optionalText(body.sourceTitle, '출처 제목', 500),
          fields_verified: fieldsVerified,
          confidence,
          raw_ingredient_text: optionalText(body.rawIngredientText, '원재료 원문', 20_000),
          notes: optionalText(body.notes, '출처 메모', 2_000),
          updated_at: new Date().toISOString(),
        };
        const { data, error } = await db
          .from('product_data_sources')
          .upsert(row, { onConflict: 'product_id,source_url' })
          .select('id, product_id, source_type, source_url, confidence, fields_verified, updated_at')
          .single();
        if (error) throw error;
        await audit(db, actor, 'saveProductSource', 'product_data_sources', data.id, {
          productId,
          sourceType,
          confidence,
          fieldsVerified,
        });
        return json({ ok: true, source: data }, 200, cors);
      }

      case 'updateEnrichmentStatus': {
        const productId = requireUuid(body.productId ?? body.product_id, '제품 ID');
        const status = requireText(body.status, '상태', 40);
        const allowedStatuses = new Set([
          'pending', 'in_progress', 'needs_variant', 'ready_for_review', 'completed', 'blocked',
        ]);
        if (!allowedStatuses.has(status)) throw new ValidationError('보완 상태가 올바르지 않습니다.');
        const now = new Date().toISOString();
        const { data, error } = await db
          .from('product_enrichment_queue')
          .update({
            status,
            review_note: optionalText(body.note, '검수 메모', 2_000),
            reviewed_by: actor,
            reviewed_at: now,
            updated_at: now,
          })
          .eq('product_id', productId)
          .select('product_id, status, review_note, reviewed_at')
          .single();
        if (error) throw error;
        await audit(db, actor, 'updateEnrichmentStatus', 'product_enrichment_queue', productId, { status });
        return json({ ok: true, row: data }, 200, cors);
      }

      // ── 운영 조회 (RLS 때문에 anon 으로는 볼 수 없는 것만) ───────────────
      case 'dashboardMetrics': {
        const sinceIso = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
        const last7 = sinceIso(7);
        const prev7 = sinceIso(14);

        const countOf = async (
          table: string,
          build?: (q: Db) => Db,
          catalogScope: 'active' | 'archived' = 'active',
        ): Promise<number | null> => {
          let query = db.from(table).select(table === 'product_enrichment_queue' ? 'product_id,products!inner(id)' : '*', { count: 'exact', head: true });
          if (table === 'products') query = catalogScope === 'archived' ? query.not('catalog_archived_at', 'is', null) : query.is('catalog_archived_at', null);
          if (table === 'product_enrichment_queue') query = query.is('products.catalog_archived_at', null);
          if (build) query = build(query);
          const { count, error } = await query;
          if (error) {
            console.error(`dashboard count ${table} failed:`, error.message);
            return null;
          }
          return count ?? 0;
        };

        const authUsersPromise = listRegisteredAuthUsers(db).catch((error: Error) => {
          console.error('dashboard auth users failed:', error.message);
          return null;
        });

        const productQualityPromise = Promise.all([
          countOf('products', q => q.eq('verification_status', 'verified')),
          countOf('product_enrichment_queue', q => q.contains('missing_fields', ['ingredients'])),
          countOf('product_enrichment_queue', q => q.contains('missing_fields', ['nutrition'])),
          countOf('product_enrichment_queue', q => q.contains('missing_fields', ['barcode'])),
          countOf('product_enrichment_queue', q => q.not('missing_fields', 'eq', '{}')),
        ]).then(([verifiedProducts, productsWithoutIngredients, productsWithoutNutrition, productsWithoutBarcode, dataQualityIssues]) => ({
          verifiedProducts, productsWithoutIngredients, productsWithoutNutrition, productsWithoutBarcode, dataQualityIssues,
        })).catch((error: Error) => {
          console.error('dashboard product quality failed:', error.message);
          return null;
        });

        const [
          products, ingredients, links, pets, unmatchedPending,
          productsLast7, productsPrev7, feedingLogsLast7, authUsers, productQuality, archivedCatalogRecords,
        ] = await Promise.all([
          countOf('products'),
          countOf('ingredients'),
          countOf('product_ingredients'),
          countOf('pets'),
          countOf('unmatched_ingredients', (q) => q.eq('status', 'pending')),
          countOf('products', (q) => q.gte('created_at', last7)),
          countOf('products', (q) => q.gte('created_at', prev7).lt('created_at', last7)),
          countOf('pet_feeding_logs', (q) => q.gte('created_at', last7)),
          authUsersPromise,
          productQualityPromise,
          countOf('products', undefined, 'archived'),
        ]);

        const joinedAt = (user: AuthUserRecord) => new Date(user.created_at ?? 0).getTime();
        const users = authUsers?.length ?? null;
        const usersLast7 = authUsers?.filter((user) => joinedAt(user) >= new Date(last7).getTime()).length ?? null;
        const usersPrev7 = authUsers?.filter((user) => {
          const joined = joinedAt(user);
          return joined >= new Date(prev7).getTime() && joined < new Date(last7).getTime();
        }).length ?? null;

        const { data: recentProducts } = await db
          .from('products')
          .select('id, name, brand_name, created_at')
          .is('catalog_archived_at', null)
          .order('created_at', { ascending: false })
          .limit(5);

        const { data: recentIngredients } = await db
          .from('ingredients')
          .select('id, name_ko, risk_level, created_at')
          .order('created_at', { ascending: false })
          .limit(5);

        const { data: recentUnmatched } = await db
          .from('unmatched_ingredients')
          .select('id, raw_name, occurrences, last_seen_at')
          .eq('status', 'pending')
          .order('last_seen_at', { ascending: false })
          .limit(5);

        return json(
          {
            ok: true,
            metrics: {
              products, ingredients, productIngredientLinks: links, users, pets, archivedCatalogRecords,
              unmatchedPending, feedingLogsLast7,
              productsLast7, productsPrev7, usersLast7, usersPrev7,
              verifiedProducts: productQuality?.verifiedProducts ?? null,
              productsWithoutIngredients: productQuality?.productsWithoutIngredients ?? null,
              productsWithoutNutrition: productQuality?.productsWithoutNutrition ?? null,
              productsWithoutBarcode: productQuality?.productsWithoutBarcode ?? null,
              dataQualityIssues: productQuality?.dataQualityIssues ?? null,
            },
            recentProducts: recentProducts ?? [],
            recentIngredients: recentIngredients ?? [],
            recentUnmatched: recentUnmatched ?? [],
          },
          200,
          cors,
        );
      }

      case 'listIngredientReviewQueue': {
        const { data, error } = await db.rpc('admin_list_ingredient_review_queue', {
          p_page: clampPage(body.page), p_page_size: clampPageSize(body.pageSize),
          p_query: optionalText(body.query, '검색어', 100) ?? '',
        });
        if (error) throw error;
        return json(data, 200, cors);
      }
      case 'listUnmatchedIngredients': {
        const page = clampPage(body.page);
        const size = clampPageSize(body.pageSize);
        const search = optionalText(body.query, '검색어', 100);
        let query = db.from('unmatched_ingredients').select(
          'id,raw_name,normalized_name,occurrences,status,created_at,last_seen_at,review_note,reviewed_by,reviewed_at,mapped_ingredient_id,sample_product_id', { count: 'exact' },
        ).order('occurrences', { ascending: false }).order('last_seen_at', { ascending: false })
          .range((page - 1) * size, page * size - 1);
        if (body.status === 'mapped') query = query.in('status', ['mapped', 'resolved']);
        else if (body.status === 'pending' || body.status === 'ignored' || body.status === 'resolved') query = query.eq('status', body.status);
        if (search) query = query.ilike('raw_name', `%${search.replace(/[%_]/g, '')}%`);
        const { data, count, error } = await query;
        if (error) throw error;
        return json({ rows: data ?? [], total: count ?? 0 }, 200, cors);
      }
      case 'listMembers': {
        const page = clampPage(body.page);
        const pageSize = clampPageSize(body.pageSize);
        const from = (page - 1) * pageSize;
        const search = optionalText(body.query, '검색어', 100);

        const authUsers = await listRegisteredAuthUsers(db);
        const profileMap = await loadPublicUserProfiles(db, authUsers.map((user) => user.id));
        const normalizedSearch = search?.toLocaleLowerCase('ko-KR') ?? '';
        const members = authUsers
          .map((user) => toAdminMember(user, profileMap.get(user.id)))
          .filter((member) => {
            if (!normalizedSearch) return true;
            return member.nickname.toLocaleLowerCase('ko-KR').includes(normalizedSearch)
              || member.loginId.toLocaleLowerCase('en-US').includes(normalizedSearch);
          })
          .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));
        const data = members.slice(from, from + pageSize);

        // 활동량 집계는 현재 페이지에 보이는 회원만 조회한다(전체 스캔 금지).
        const ids = data.map((row) => row.id);
        const countBy = async (table: string): Promise<Map<string, number>> => {
          const counts = new Map<string, number>();
          if (ids.length === 0) return counts;
          const { data: rows, error } = await db.from(table).select('user_id').in('user_id', ids);
          if (error) throw error;
          for (const row of rows ?? []) {
            const key = (row as { user_id: string }).user_id;
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
          return counts;
        };

        const [petCounts, diaryCounts, reviewCounts] = await Promise.all([
          countBy('pets'),
          countBy('pet_feeding_logs'),
          countBy('reviews'),
        ]);

        return json(
          {
            ok: true,
            total: members.length,
            members: data.map((row) => ({
              ...row,
              petCount: petCounts.get(row.id) ?? 0,
              diaryCount: diaryCounts.get(row.id) ?? 0,
              reviewCount: reviewCounts.get(row.id) ?? 0,
            })),
          },
          200,
          cors,
        );
      }

      case 'getMemberDetail': {
        const id = requireUuid(body.id, '회원 ID');
        const [
          authResult,
          { data: profile, error: profileError },
          { data: pets, error: petsError },
          diaryResult,
          reviewResult,
        ] = await Promise.all([
            db.auth.admin.getUserById(id),
            db.from('users').select('id, nickname, created_at').eq('id', id).maybeSingle(),
            db
              .from('pets')
              .select('id, name, pet_type, age_group, breed, weight, allergies, conditions')
              .eq('user_id', id)
              .order('created_at', { ascending: true }),
            db
              .from('pet_feeding_logs')
              .select('id', { count: 'exact', head: true })
              .eq('user_id', id),
            db
              .from('reviews')
              .select('id', { count: 'exact', head: true })
              .eq('user_id', id),
          ]);
        if (authResult.error) throw authResult.error;
        if (profileError) throw profileError;
        if (petsError) throw petsError;
        if (diaryResult.error) throw diaryResult.error;
        if (reviewResult.error) throw reviewResult.error;
        const authUser = authResult.data?.user as AuthUserRecord | undefined;
        if (!authUser) throw new ValidationError('회원을 찾을 수 없습니다.');
        const member = toAdminMember(authUser, (profile ?? undefined) as PublicUserProfile | undefined);

        return json(
          {
            ok: true,
            ...member,
            petCount: (pets ?? []).length,
            diaryCount: diaryResult.count ?? 0,
            reviewCount: reviewResult.count ?? 0,
            pets: (pets ?? []).map((pet: Record<string, unknown>) => ({
              id: pet.id,
              name: pet.name,
              petType: pet.pet_type,
              ageGroup: pet.age_group,
              breed: pet.breed ?? null,
              weight: pet.weight === null || pet.weight === undefined ? null : Number(pet.weight),
              allergies: Array.isArray(pet.allergies) ? pet.allergies : [],
              conditions: Array.isArray(pet.conditions) ? pet.conditions : [],
            })),
          },
          200,
          cors,
        );
      }

      /**
       * 관리자에 의한 회원 탈퇴 처리.
       *
       * Auth 계정을 지우면 public.users 를 시작으로 pets / pet_feeding_logs /
       * favorites 등 user_id FK 가 ON DELETE CASCADE 로 함께 사라진다. 되돌릴 수
       * 없으므로 (1) 대상이 실재하는지 확인하고 (2) 삭제 전 스냅샷을 감사 로그에
       * 남긴 뒤 (3) 삭제한다. 닉네임·가입경로 외의 개인정보는 로그에 넣지 않는다.
       */
      case 'deleteMember': {
        const id = requireUuid(body.id, '회원 ID');
        const reason = optionalText(body.reason, '탈퇴 사유', 500);

        const authResult = await db.auth.admin.getUserById(id);
        if (authResult.error) throw authResult.error;
        const authUser = authResult.data?.user as AuthUserRecord | undefined;
        if (!authUser) throw new ValidationError('회원을 찾을 수 없습니다.');

        const [{ count: petCount }, { count: diaryCount }] = await Promise.all([
          db.from('pets').select('id', { count: 'exact', head: true }).eq('user_id', id),
          db.from('pet_feeding_logs').select('id', { count: 'exact', head: true }).eq('user_id', id),
        ]);

        // 삭제 사실과 범위는 삭제 전에 기록한다(삭제 후에는 원본을 재현할 수 없다).
        await audit(db, actor, 'deleteMember', 'auth.users', id, {
          provider: authProvider(authUser),
          createdAt: authUser.created_at ?? null,
          lastSignInAt: authUser.last_sign_in_at ?? null,
          petCount: petCount ?? 0,
          diaryCount: diaryCount ?? 0,
          reason,
        });

        await deleteAccountData(db, id);

        // Auth 삭제가 프로필을 정리하지 못한 경우(FK 미설정 환경)를 대비한 보정.
        await db.from('users').delete().eq('id', id);

        const recheck = await db.auth.admin.getUserById(id);
        if (recheck.data?.user) {
          throw new Error('회원 탈퇴 처리가 반영되지 않았습니다.');
        }

        return json(
          { ok: true, id, petCount: petCount ?? 0, diaryCount: diaryCount ?? 0 },
          200,
          cors,
        );
      }

      // ── 휴지통 ──────────────────────────────────────────────────────────
      case 'listTrash': {
        const page = clampPage(body.page);
        const pageSize = clampPageSize(body.pageSize);
        const from = (page - 1) * pageSize;
        const entityType = optionalText(body.entityType, '항목 유형', 20);
        if (entityType && entityType !== 'product' && entityType !== 'ingredient') {
          throw new ValidationError('항목 유형이 올바르지 않습니다.');
        }

        let query = db
          .from('admin_trash')
          .select('id, entity_type, entity_id, label, sub_label, deleted_by, deleted_at, restored_by, restored_at', {
            count: 'exact',
          })
          .order('deleted_at', { ascending: false })
          .range(from, from + pageSize - 1);
        if (entityType) query = query.eq('entity_type', entityType);
        if (body.includeRestored !== true) query = query.is('restored_at', null);

        const { data, count, error } = await query;
        if (error) throw error;
        return json(
          {
            ok: true,
            total: count ?? 0,
            items: (data ?? []).map((row: Record<string, unknown>) => ({
              id: row.id,
              entityType: row.entity_type,
              entityId: row.entity_id,
              label: row.label,
              subLabel: row.sub_label ?? null,
              deletedBy: row.deleted_by,
              deletedAt: row.deleted_at,
              restoredBy: row.restored_by ?? null,
              restoredAt: row.restored_at ?? null,
            })),
          },
          200,
          cors,
        );
      }

      case 'restoreTrash': {
        const id = requireUuid(body.id, '휴지통 항목 ID');
        const { data: entry, error: findError } = await db
          .from('admin_trash').select('*').eq('id', id).maybeSingle();
        if (findError) throw findError;
        if (!entry) throw new ValidationError('복원할 항목을 찾을 수 없습니다.');
        if (entry.restored_at) throw new ValidationError('이미 복원된 항목입니다.');

        const snapshot = (entry.snapshot ?? {}) as Record<string, unknown>;

        if (entry.entity_type === 'ingredient') {
          const ingredient = snapshot.ingredient as Record<string, unknown> | undefined;
          if (!ingredient) throw new ValidationError('복원할 성분 정보가 비어 있습니다.');

          const { data: clash, error: clashError } = await db
            .from('ingredients').select('id').eq('name_ko', ingredient.name_ko).maybeSingle();
          if (clashError) throw clashError;
          if (clash) throw new ValidationError('같은 이름의 성분이 이미 있어 복원할 수 없습니다.');

          const { error } = await db.from('ingredients').insert([ingredient]);
          if (error) throw error;
        } else {
          const product = snapshot.product as Record<string, unknown> | undefined;
          if (!product) throw new ValidationError('복원할 제품 정보가 비어 있습니다.');

          const { data: clash, error: clashError } = await db
            .from('products').select('id').eq('id', product.id).maybeSingle();
          if (clashError) throw clashError;
          if (clash) throw new ValidationError('같은 ID의 제품이 이미 있어 복원할 수 없습니다.');

          const { error } = await db.from('products').insert([product]);
          if (error) throw error;

          // 자식 행은 실패해도 제품 복원 자체는 유지한다(부분 복원이 전무 복원보다 낫다).
          for (const [table, key] of [
            ['product_ingredients', 'product_ingredients'],
            ['nutritional_profiles', 'nutritional_profiles'],
            ['reviews', 'reviews'],
          ] as const) {
            const rows = snapshot[key];
            if (!Array.isArray(rows) || rows.length === 0) continue;
            const { error: childError } = await db.from(table).insert(rows);
            if (childError) console.error(`restoreTrash child ${table} failed:`, childError.message);
          }
        }

        const now = new Date().toISOString();
        const { error: markError } = await db
          .from('admin_trash')
          .update({ restored_by: actor, restored_at: now })
          .eq('id', id);
        if (markError) throw markError;

        await audit(db, actor, 'restoreTrash', 'admin_trash', id, {
          entityType: entry.entity_type,
          entityId: entry.entity_id,
          label: entry.label,
        });
        return json({ ok: true, entityType: entry.entity_type, entityId: entry.entity_id }, 200, cors);
      }

      case 'purgeTrash': {
        const id = requireUuid(body.id, '휴지통 항목 ID');
        const { data: entry, error: findError } = await db
          .from('admin_trash').select('id, entity_type, entity_id, label').eq('id', id).maybeSingle();
        if (findError) throw findError;
        if (!entry) throw new ValidationError('삭제할 항목을 찾을 수 없습니다.');

        const { error } = await db.from('admin_trash').delete().eq('id', id);
        if (error) throw error;
        await audit(db, actor, 'purgeTrash', 'admin_trash', id, {
          entityType: entry.entity_type,
          entityId: entry.entity_id,
          label: entry.label,
        });
        return json({ ok: true }, 200, cors);
      }

      /**
       * 제품명·브랜드 일괄 정리.
       *
       * 쿠팡 판매 제목이 그대로 들어와 옵션 문자열과 키워드 나열이 붙어 있다.
       * 제안은 클라이언트가 만들고 운영자가 화면에서 고른 뒤, 여기서는 고른 값만
       * 그대로 저장한다. 되돌릴 수 있도록 바꾸기 전 값을 감사 로그에 남긴다.
       */
      case 'getLabelSourceWorkspace':
      case 'registerIngredientLabelSource': {
        const result = await handleLabelSource(db, actor, action, body);
        return json(result.body, result.status, cors);
      }
      case 'getLabelItemWorkspace':
      case 'searchLabelItemCandidates':
      case 'reviewLabelItemMatch': {
        const result = await handleLabelItemMatching(db, actor, action, body);
        return json(result.body, result.status, cors);
      }

      case 'getIngredientLabelReview':
      case 'approveIngredientLabelReview': {
        const result = await handleLabelReview(db, actor, action, body);
        return json(result.body, result.status, cors);
      }

      case 'applyProductCleanup': {
        const items = normalizeProductCleanupItems(body.items);
        const { data, error } = await db.rpc('admin_apply_product_cleanup', {
          p_items: items,
          p_actor: actor,
        });
        if (error) throw error;
        return json({ ok: true, ...(data as Record<string, unknown>) }, 200, cors);
      }

      // ── 앱 카테고리 ─────────────────────────────────────────────────────
      case 'listCategories': {
        const { data, error } = await db
          .from('product_categories')
          .select('id, name, hint, sort_order, is_active, parent_id, created_at, updated_at')
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true });
        if (error) throw error;

        // 카테고리별 제품 수 — 삭제·비활성 전에 영향 범위를 알려 주기 위함이다.
        // 메인은 main_category, 서브는 (메인, 서브) 쌍으로 센다.
        const { data: products, error: productError } = await db
          .from('products')
          .select('main_category, sub_category');
        if (productError) throw productError;
        const mainCounts = new Map<string, number>();
        const subCounts = new Map<string, number>();
        for (const row of products ?? []) {
          const product = row as { main_category: string | null; sub_category: string | null };
          const main = String(product.main_category ?? '').trim();
          if (main) mainCounts.set(main, (mainCounts.get(main) ?? 0) + 1);
          const sub = String(product.sub_category ?? '').trim();
          if (main && sub) {
            const key = `${main}\u0000${sub}`;
            subCounts.set(key, (subCounts.get(key) ?? 0) + 1);
          }
        }

        const rows = (data ?? []) as Record<string, unknown>[];
        const nameById = new Map(rows.map((row) => [String(row.id), String(row.name)]));

        return json(
          {
            ok: true,
            categories: rows.map((row) => {
              const parentId = (row.parent_id as string | null) ?? null;
              const name = String(row.name).trim();
              const parentName = parentId ? (nameById.get(parentId) ?? null) : null;
              return {
                id: row.id,
                name: row.name,
                hint: row.hint ?? null,
                sortOrder: row.sort_order ?? 0,
                isActive: row.is_active !== false,
                parentId,
                parentName,
                productCount: parentId
                  ? (subCounts.get(`${String(parentName ?? '').trim()}\u0000${name}`) ?? 0)
                  : (mainCounts.get(name) ?? 0),
                createdAt: row.created_at ?? null,
                updatedAt: row.updated_at ?? null,
              };
            }),
          },
          200,
          cors,
        );
      }

      case 'saveCategory': {
        const payload = normalizeCategoryPayload((body.category ?? body) as Record<string, unknown>);
        const id = optionalUuid(body.id ?? (body.category as Record<string, unknown> | undefined)?.id, '카테고리 ID');
        const now = new Date().toISOString();

        // 유니크 범위는 "같은 부모 안에서"다. 사료/건식과 간식/건식은 공존할 수 있다.
        let duplicateQuery = db.from('product_categories').select('id').eq('name', payload.name);
        duplicateQuery = payload.parent_id
          ? duplicateQuery.eq('parent_id', payload.parent_id)
          : duplicateQuery.is('parent_id', null);
        const { data: duplicate, error: duplicateError } = await duplicateQuery.maybeSingle();
        if (duplicateError) throw duplicateError;
        if (duplicate && duplicate.id !== id) {
          throw new ValidationError('같은 이름의 카테고리가 이미 있습니다.');
        }

        if (payload.parent_id) {
          const { data: parent, error: parentError } = await db
            .from('product_categories').select('id, parent_id').eq('id', payload.parent_id).maybeSingle();
          if (parentError) throw parentError;
          if (!parent) throw new ValidationError('상위 카테고리를 찾을 수 없습니다.');
          if (parent.parent_id) throw new ValidationError('서브 카테고리 아래에 또 하위를 둘 수 없습니다.');
          if (parent.id === id) throw new ValidationError('카테고리를 자기 자신의 하위로 둘 수 없습니다.');
        }

        if (id) {
          const { data: existing, error: findError } = await db
            .from('product_categories').select('id, name, parent_id').eq('id', id).maybeSingle();
          if (findError) throw findError;
          if (!existing) throw new ValidationError('수정할 카테고리를 찾을 수 없습니다.');

          const { data, error } = await db
            .from('product_categories')
            .update({ ...payload, updated_at: now })
            .eq('id', id)
            .select('id, name, hint, sort_order, is_active, parent_id')
            .single();
          if (error) throw error;

          // 이름이 바뀌면 그 분류로 등록된 제품도 같은 값으로 따라가야
          // 앱 칩 필터가 계속 맞는다(products 의 분류는 텍스트 매칭이다).
          let movedProducts = 0;
          if (existing.name !== payload.name) {
            if (payload.parent_id) {
              const { data: parent } = await db
                .from('product_categories').select('name').eq('id', payload.parent_id).maybeSingle();
              const { data: moved, error: moveError } = await db
                .from('products')
                .update({ sub_category: payload.name })
                .eq('sub_category', existing.name)
                .eq('main_category', parent?.name ?? '')
                .select('id');
              if (moveError) throw moveError;
              movedProducts = (moved ?? []).length;
            } else {
              const { data: moved, error: moveError } = await db
                .from('products')
                .update({ main_category: payload.name })
                .eq('main_category', existing.name)
                .select('id');
              if (moveError) throw moveError;
              movedProducts = (moved ?? []).length;
            }
          }

          await audit(db, actor, 'saveCategory', 'product_categories', id, {
            name: payload.name,
            renamedFrom: existing.name === payload.name ? null : existing.name,
            movedProducts,
          });
          return json({ ok: true, id, category: data, movedProducts }, 200, cors);
        }

        // 새 카테고리는 같은 부모의 형제들 맨 뒤에 붙인다. 순서는 reorderCategories 로 바꾼다.
        let lastQuery = db
          .from('product_categories')
          .select('sort_order')
          .order('sort_order', { ascending: false })
          .limit(1);
        lastQuery = payload.parent_id
          ? lastQuery.eq('parent_id', payload.parent_id)
          : lastQuery.is('parent_id', null);
        const { data: last, error: lastError } = await lastQuery.maybeSingle();
        if (lastError) throw lastError;

        const { data, error } = await db
          .from('product_categories')
          .insert([{ ...payload, sort_order: Number(last?.sort_order ?? 0) + 10, updated_at: now }])
          .select('id, name, hint, sort_order, is_active, parent_id')
          .single();
        if (error) throw error;
        await audit(db, actor, 'saveCategory', 'product_categories', data?.id ?? null, { name: payload.name });
        return json({ ok: true, id: data?.id ?? null, category: data, movedProducts: 0 }, 200, cors);
      }

      case 'deleteCategory': {
        const id = requireUuid(body.id, '카테고리 ID');
        const { data: existing, error: findError } = await db
          .from('product_categories').select('id, name, parent_id').eq('id', id).maybeSingle();
        if (findError) throw findError;
        if (!existing) throw new ValidationError('삭제할 카테고리를 찾을 수 없습니다.');

        if (!existing.parent_id) {
          const { count: childCount, error: childError } = await db
            .from('product_categories')
            .select('id', { count: 'exact', head: true })
            .eq('parent_id', id);
          if (childError) throw childError;
          if ((childCount ?? 0) > 0) {
            throw new ValidationError(
              `이 카테고리에 서브 카테고리 ${childCount}개가 있어 삭제할 수 없습니다. 먼저 서브 카테고리를 정리해 주세요.`,
            );
          }
        }

        // 제품이 남아 있으면 삭제하지 않는다. 삭제해도 제품의 분류 텍스트는
        // 그대로 남아 앱에서는 필터 없는 유령 분류가 되기 때문이다.
        let countQuery = db.from('products').select('id', { count: 'exact', head: true });
        if (existing.parent_id) {
          const { data: parent } = await db
            .from('product_categories').select('name').eq('id', existing.parent_id).maybeSingle();
          countQuery = countQuery.eq('sub_category', existing.name).eq('main_category', parent?.name ?? '');
        } else {
          countQuery = countQuery.eq('main_category', existing.name);
        }
        const { count, error: countError } = await countQuery;
        if (countError) throw countError;
        if ((count ?? 0) > 0) {
          return json(
            {
              error: `이 카테고리에 제품 ${count}개가 등록되어 있어 삭제할 수 없습니다. 먼저 제품의 분류를 바꾸거나 카테고리를 비활성으로 두세요.`,
              productCount: count,
            },
            409,
            cors,
          );
        }

        const { error } = await db.from('product_categories').delete().eq('id', id);
        if (error) throw error;
        await audit(db, actor, 'deleteCategory', 'product_categories', id, { name: existing.name });
        return json({ ok: true }, 200, cors);
      }

      case 'reorderCategories': {
        const ids = normalizeCategoryOrder(body.ids ?? body.order);
        const now = new Date().toISOString();

        const { data: existing, error: findError } = await db
          .from('product_categories')
          .select('id')
          .in('id', ids);
        if (findError) throw findError;
        if ((existing ?? []).length !== ids.length) {
          throw new ValidationError('순서에 존재하지 않는 카테고리가 포함되어 있습니다.');
        }

        for (const [index, id] of ids.entries()) {
          const { error } = await db
            .from('product_categories')
            .update({ sort_order: (index + 1) * 10, updated_at: now })
            .eq('id', id);
          if (error) throw error;
        }

        await audit(db, actor, 'reorderCategories', 'product_categories', null, { count: ids.length });
        return json({ ok: true, count: ids.length }, 200, cors);
      }

      case 'setProductPinned': {
        const id = requireUuid(body.id, '제품 ID');
        if (typeof body.isPinned !== 'boolean') {
          throw new ValidationError('상단 고정 여부는 불리언이어야 합니다.');
        }
        const isPinned = body.isPinned;

        const { data: existing, error: findError } = await db
          .from('products').select('id, name').eq('id', id).maybeSingle();
        if (findError) throw findError;
        if (!existing) throw new ValidationError('제품을 찾을 수 없습니다.');

        let pinnedOrder = 0;
        if (isPinned) {
          const requested = Number(body.pinnedOrder);
          if (Number.isFinite(requested) && requested >= 0) {
            pinnedOrder = Math.floor(requested);
          } else {
            // 순서를 지정하지 않으면 이미 고정된 제품들 뒤에 붙인다.
            const { data: last, error: lastError } = await db
              .from('products')
              .select('pinned_order')
              .eq('is_pinned', true)
              .order('pinned_order', { ascending: false })
              .limit(1)
              .maybeSingle();
            if (lastError) throw lastError;
            pinnedOrder = Number(last?.pinned_order ?? 0) + 10;
          }
        }

        const { data, error } = await db
          .from('products')
          .update({ is_pinned: isPinned, pinned_order: pinnedOrder })
          .eq('id', id)
          .select('id, name, is_pinned, pinned_order')
          .single();
        if (error) throw error;
        if (data?.id !== id || data.is_pinned !== isPinned) {
          throw new Error('제품 상단 고정 상태 저장 결과를 확인하지 못했습니다.');
        }

        await audit(db, actor, 'setProductPinned', 'products', id, { isPinned, pinnedOrder });
        return json({ ok: true, product: data }, 200, cors);
      }

      case 'listFeedingLogs': {
        const page = clampPage(body.page);
        const pageSize = clampPageSize(body.pageSize);
        const from = (page - 1) * pageSize;
        const petType = optionalText(body.petType, '대상 동물', 10);
        if (petType && petType !== 'dog' && petType !== 'cat') {
          throw new ValidationError('대상 동물 필터가 올바르지 않습니다.');
        }

        const parseDate = (value: unknown, label: string): string | null => {
          const date = optionalText(value, label, 10);
          if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            throw new ValidationError(`${label} 형식이 올바르지 않습니다.`);
          }
          return date;
        };
        const dateFrom = parseDate(body.dateFrom, '시작일');
        const dateTo = parseDate(body.dateTo, '종료일');

        let query = db
          .from('pet_feeding_logs')
          .select(
            `id, user_id, feeding_date, feeding_time, meal_period, amount, unit, preference_level, image_url, memo,
             reaction_note, custom_product_name, product_type, created_at,
             users (nickname), pets!inner (name, pet_type), products (name, brand_name)`,
            { count: 'exact' },
          )
          .order('feeding_date', { ascending: false })
          .order('feeding_time', { ascending: false, nullsFirst: false })
          .range(from, from + pageSize - 1);

        const memberId = optionalUuid(body.userId, '회원 ID');
        if (memberId) query = query.eq('user_id', memberId);
        if (dateFrom) query = query.gte('feeding_date', dateFrom);
        if (dateTo) query = query.lte('feeding_date', dateTo);
        if (petType) query = query.eq('pets.pet_type', petType);
        if (body.hasPhoto === true) query = query.not('image_url', 'is', null).neq('image_url', '');
        if (body.hasPhoto === false) query = query.is('image_url', null);

        const rawSearch = optionalText(body.query, '검색어', 100);
        if (rawSearch) {
          // PostgREST or() 구문의 구분자를 검색어에서 제거한다.
          const search = rawSearch.replace(/[(),]/g, ' ').trim();
          const like = `%${escapeLike(search)}%`;
          const [{ data: members }, { data: pets }, { data: products }] = await Promise.all([
            db.from('users').select('id').ilike('nickname', like).limit(100),
            db.from('pets').select('id').ilike('name', like).limit(100),
            db.from('products').select('id').or(`name.ilike.${like},brand_name.ilike.${like}`).limit(100),
          ]);
          const filters = [
            `memo.ilike.${like}`,
            `custom_product_name.ilike.${like}`,
            ...((members ?? []).map((row: { id: string }) => `user_id.eq.${row.id}`)),
            ...((pets ?? []).map((row: { id: string }) => `pet_id.eq.${row.id}`)),
            ...((products ?? []).map((row: { id: string }) => `product_id.eq.${row.id}`)),
          ];
          query = query.or(filters.join(','));
        }

        const { data, count, error } = await query;
        if (error) throw error;
        const one = (value: unknown): Record<string, unknown> | null =>
          Array.isArray(value)
            ? ((value[0] as Record<string, unknown> | undefined) ?? null)
            : ((value as Record<string, unknown> | null) ?? null);

        return json(
          {
            ok: true,
            total: count ?? 0,
            logs: await Promise.all((data ?? []).map(async (row: Record<string, unknown>) => {
              const member = one(row.users);
              const pet = one(row.pets);
              const product = one(row.products);
              const photoPath = ownedPhotoPath(typeof row.image_url === 'string' ? row.image_url : null, String(row.user_id), url);
              const signed = photoPath ? await db.storage.from('feeding-log-photos').createSignedUrl(photoPath, 300) : null;
              const imageUrl = signed?.data?.signedUrl ?? (typeof row.image_url === 'string' && row.image_url.startsWith('data:image/') ? row.image_url : null);
              return {
                id: row.id,
                userId: row.user_id,
                productType: row.product_type,
                feedingDate: row.feeding_date,
                feedingTime: row.feeding_time ?? null,
                mealPeriod: row.meal_period ?? null,
                memberNickname: member?.nickname ?? '탈퇴 회원',
                petName: pet?.name ?? '삭제된 반려동물',
                petType: pet?.pet_type ?? 'dog',
                productName: product?.name ?? row.custom_product_name ?? '제품 정보 없음',
                amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
                unit: row.unit ?? null,
                preferenceLevel: row.preference_level ?? null,
                imageUrl,
                memo: row.memo ?? null,
                reactionNote: row.reaction_note ?? null,
                createdAt: row.created_at,
              };
            })),
          },
          200,
          cors,
        );
      }

      case 'listWaitlist': {
        const page = clampPage(body.page);
        const pageSize = clampPageSize(body.pageSize);
        const from = (page - 1) * pageSize;
        let query = db
          .from('launch_waitlist')
          .select('id, email, phone, source, marketing_consent, privacy_consent, created_at', { count: 'exact' })
          .order('created_at', { ascending: false })
          .range(from, from + pageSize - 1);

        const search = optionalText(body.query, '검색어', 100);
        if (search) query = query.ilike('email', `%${escapeLike(search)}%`);
        const source = optionalText(body.source, '유입 경로', 100);
        if (source) query = query.eq('source', source);
        if (typeof body.marketingConsent === 'boolean') {
          query = query.eq('marketing_consent', body.marketingConsent);
        }

        const { data, count, error } = await query;
        if (error) throw error;
        return json(
          {
            ok: true,
            total: count ?? 0,
            entries: (data ?? []).map((row: Record<string, unknown>) => ({
              id: row.id,
              email: row.email,
              phone: row.phone ?? null,
              source: row.source,
              marketingConsent: Boolean(row.marketing_consent),
              privacyConsent: Boolean(row.privacy_consent),
              createdAt: row.created_at,
            })),
          },
          200,
          cors,
        );
      }

      default:
        // 허용 목록에 있으나 여기까지 온 경우는 구현 누락이므로 구분해 로그를 남긴다.
        if (ALLOWED_ACTIONS.has(action)) {
          console.error(`admin-write: action "${action}" is allowed but not implemented`);
        }
        return json({ error: '알 수 없는 action' }, 400, cors);
    }
  } catch (err) {
    if (err instanceof ValidationError) {
      return json({ error: err.message }, 400, cors);
    }

    // 외래 키 위반(23503)은 운영자가 바로 조치할 수 있는 상황이다.
    // 일반 500 문구로 뭉개면 "왜 삭제가 안 되는지" 알 수 없어 재시도만 반복하게 된다.
    const code = (err as { code?: string } | null)?.code;
    const message = (err as { message?: string } | null)?.message ?? '';
    if ((code === '42703' || code === 'PGRST204') && message.includes('is_visible')) {
      console.error(`admin-write action=${action} actor=${actor} visibility schema missing:`, err);
      return json(
        { error: '제품 노출 기능 DB 마이그레이션이 아직 적용되지 않았습니다.' },
        503,
        cors,
      );
    }
    if (code === '23503') {
      console.error(`admin-write action=${action} actor=${actor} FK violation:`, err);
      return json(
        {
          error:
            '이 항목을 참조하는 데이터가 남아 있어 삭제할 수 없습니다. 연결된 제품·성분·리뷰를 먼저 정리해 주세요.',
        },
        409,
        cors,
      );
    }

    // 내부 오류 전문은 서버 로그에만 남기고, 클라이언트에는 일반 메시지를 준다.
    console.error(`admin-write action=${action} actor=${actor} failed:`, err);
    return json({ error: '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 500, cors);
  }
});
