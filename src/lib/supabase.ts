import { CATALOG_RESULT_PAGE_SIZE } from './catalogPagination';
import { loadLabelComparisons } from './labelComparisonRead';
import { createClient } from '@supabase/supabase-js';
import { ownedPhotoPath } from '../../supabase/functions/_shared/accountStorage';
import { notify } from '../store/useNotification';
import type { FeedingLogInput, PetFeedingLog, Product, SupabasePet } from '../types';
import { AdminSessionExpiredError, notifyAdminSessionExpired, readAdminToken } from './adminSession';
import { toExactIlikePattern, toOrIlikePattern } from './postgrestPattern';
import { equivalentBarcodes } from '../utils/barcode';
import { BarcodeLookupError } from './barcodeLookupError';
import { ProductQueryError, classifyProductQueryError, productQueryWithDeadline } from './productQueryError';
import { measure, setMeasurementAudience } from './measurement';
import { isSourceLabelBrand } from '../utils/productDisplay';
import {
  mapFeedingLogFromRow,
  mapProductFromSupabaseRow,
  type SupabaseBrandNameRow,
  type SupabaseFavoriteRow,
  type SupabaseFeedingLogRow,
  type SupabaseProductRow,
  type SupabaseRecentViewRow,
} from './supabaseRowTypes';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? '';
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';
export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey);

export const supabase = createClient(
  isSupabaseConfigured ? supabaseUrl : 'https://veroro.invalid',
  isSupabaseConfigured ? supabaseKey : 'public-anon-key',
  { auth: { flowType: 'pkce', detectSessionInUrl: false } },
);

/**
 * 관리자 쓰기/운영 프록시 호출. anon 키로는 RLS에 막혀 쓸 수 없으므로,
 * service_role로 동작하는 admin-write Edge Function을 통해 쓴다.
 * 관리자 토큰(sessionStorage, TTL 적용 — lib/adminSession)을 x-admin-token 헤더로
 * 전달해 서버가 SHA-256 화이트리스트로 검증한다.
 *
 * ⚠️ 관리자 쓰기를 anon 클라이언트(`supabase.from(...).insert/update/delete`)로
 * 직접 하지 말 것. ingredients/products 에는 공개 SELECT 정책만 있어 실패한다.
 */
export async function adminWrite<T = unknown>(
  action: string,
  data: Record<string, unknown> = {},
  tokenOverride?: string,
): Promise<T> {
  return callAdminFunction<T>('admin-write', { action, ...data }, tokenOverride);
}

/**
 * 관리자 토큰으로 보호되는 Edge Function 호출.
 *
 * admin-write 말고도 관리자만 돌릴 수 있는 함수(예: coupang-price-sync)가 있어
 * 호출 규약을 한곳에 둔다. 외부 API 키는 함수별 시크릿으로 분리해 두므로,
 * 관리자 프록시가 쿠팡 키를 알 필요가 없다.
 */
export async function callAdminFunction<T = unknown>(
  functionName: string,
  body: Record<string, unknown> = {},
  tokenOverride?: string,
): Promise<T> {
  const token = tokenOverride ?? readAdminToken() ?? '';
  // 토큰이 없으면(= TTL 이 지나 readAdminToken 이 비웠으면) 서버에 빈 헤더를 보내
  // 401 을 받아 오지 말고 여기서 끝낸다. 그래야 화면이 "설정을 불러오지
  // 못했습니다" 같은 엉뚱한 문구 대신 로그인 만료로 처리할 수 있다.
  if (!token) {
    notifyAdminSessionExpired();
    throw new AdminSessionExpiredError();
  }

  const res = await fetch(`${supabaseUrl}/functions/v1/${functionName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      'x-admin-token': token,
    },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  // 서버가 서명·만료를 다시 검증하므로, 클라이언트 TTL 이 남아 있어도 401 이 올 수
  // 있다(시계 차이, 시크릿 교체 등). 같은 만료 처리로 보낸다.
  if (res.status === 401) {
    notifyAdminSessionExpired();
    throw new AdminSessionExpiredError();
  }
  if (!res.ok) throw new Error((payload as { error?: string })?.error || `요청 실패 (${res.status})`);
  return payload as T;
}

// Auth, User functions (Omitted for brevity, but I will keep them same as before)
// ... keeping them all for a complete file rewrite ...

/**
 * 이메일 로그인만 사용합니다. 익명 로그인(signInAnonymously)은 호출하지 않습니다.
 * (Supabase에서 익명 로그인이 꺼져 있으면 기존 구현이 진입 시 오류 토스트를 띄웠습니다.)
 */
/**
 * PostgREST 응답을 행 타입으로 받는다.
 *
 * 이 프로젝트는 Supabase 생성 타입을 쓰지 않아서 supabase-js 의 select 파서가
 * 조인 카디널리티를 알 수 없다. `product_ingredients → ingredients` 는 FK 기준
 * 다대일이라 런타임에는 객체 하나가 오지만, 파서는 배열로 추론한다.
 * 매핑은 SupabaseProductRow 를 기준으로 하므로 그 타입으로 받는다.
 */
function asProductRows(data: unknown): SupabaseProductRow[] {
  return (data ?? []) as SupabaseProductRow[];
}

function asProductRow(data: unknown): SupabaseProductRow {
  return data as SupabaseProductRow;
}

type VisibilityQueryError = { code?: string; message: string; details?: string | null };
type VisibilityQueryResult<T> = { data: T | null; error: VisibilityQueryError | null };
/**
 * 관리자가 검수 완료 제품만 노출하도록 제한했는지.
 *
 * 제품 조회마다 설정을 새로 읽으면 요청이 배로 늘고, 설정 조회가 실패한 순간
 * 목록이 통째로 비어 버린다. 그래서 publicSettings 로더가 값을 여기에 밀어
 * 넣고(setHideUnverifiedProducts), 조회는 그 값만 본다. 아직 한 번도 읽지
 * 못했어도 검수 대기 제품은 항상 제외한다. 검수 완료 전용 설정을 켜면
 * 검토됨 제품도 제외한다. 검수 상태와 노출 설정 자체는 변경하지 않는다.
 *
 * (publicSettings 가 이 모듈을 import 하므로 반대 방향 import 는 두지 않는다.)
 */
let hideUnverifiedProducts = false;

export function setHideUnverifiedProducts(value: boolean): void {
  hideUnverifiedProducts = value;
}

function publicProductReviewStatuses(): string[] {
  return hideUnverifiedProducts ? ['verified'] : ['reviewed', 'verified'];
}

async function queryVisibleProducts<T>(
  run: (withVisibilityFilter: boolean) => PromiseLike<VisibilityQueryResult<T>>,
): Promise<VisibilityQueryResult<T>> {
  // Visibility is an access boundary. Missing schema/sort columns must never
  // disable it, including for subsequent queries in this browser session.
  return productQueryWithDeadline(signal => {
    const request = run(true) as PromiseLike<VisibilityQueryResult<T>> & {
      abortSignal?: (signal: AbortSignal) => PromiseLike<VisibilityQueryResult<T>>;
    };
    return typeof request.abortSignal === 'function' ? request.abortSignal(signal) : request;
  });
}

/**
 * 제품 조회가 받아오는 컬럼.
 *
 * 예전에는 목록 조회가 `*, ingredients (*)` 로 테이블의 모든 컬럼을 받아왔다.
 * mapProductFromSupabaseRow / mapIngredientFromJoin 이 실제로 읽는 필드는
 * SupabaseProductRow · SupabaseProductIngredientRow 에 선언된 것뿐이라,
 * 나머지는 파싱만 하고 즉시 버려졌다. 운영 데이터(제품 458개, 원료 링크 4,265개)
 * 기준 응답 원본이 약 1,650kB 였고 그 절반 이상이 쓰이지 않는 컬럼이었다.
 * 전송량은 gzip 으로 줄지만 파싱·객체 생성 비용은 원본 크기를 그대로 따라간다.
 *
 * select 문자열은 supabase-js 가 응답 타입을 추론하려면 리터럴이어야 해서
 * 각 쿼리에 그대로 적는다. 목록이 서로 어긋나지 않는지는
 * `productSelectColumns.test.ts` 가 이 파일을 읽어 검사한다.
 * 컬럼을 늘릴 때는 위 행 타입 → 각 쿼리 → 그 테스트의 목록 순으로 함께 고친다.
 */

export async function getInitialSessionUser() {
  if (!isSupabaseConfigured) return null;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session) return session.user;
    
    // We do NOT sign in anonymously anymore, we wait for user to sign up
    return null;
  } catch (err) {
    console.error('Session init error:', err);
    return null;
  }
}

export async function signUpWithEmail(email: string, password: string) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
  });
  if (error) {
    notify.error(error.message);
    return null;
  }
  return data.user;
}

export async function signInWithEmail(email: string, password: string) {
  const attempt = crypto.randomUUID();
  const started = performance.now();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  setMeasurementAudience(data?.user?.app_metadata?.internal_qa === true || email.toLowerCase().endsWith('@example.invalid'));
  measure('auth_started', { source: 'auth', outcome: 'started' }, attempt);
  const completed = !error && Boolean(data?.session?.user?.id);
  measure(completed ? 'auth_completed' : 'auth_failed', { source: 'auth', outcome: completed ? 'completed' : 'failed', durationMs: performance.now() - started }, attempt);
  if (error) {
    notify.error('로그인에 실패했습니다. 이메일과 비밀번호를 확인해 주세요.');
    return null;
  }
  return data.user;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) { notify.error(error.message); throw error; }
}

export async function getCurrentUser() {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user || null;
}

export async function getUserProfile(userId: string) {
  const { data, error } = await supabase.from('users').select('id,nickname').eq('id', userId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function getUserPets(userId: string) {
  const { data, error } = await supabase.from('pets').select('*').eq('user_id', userId)
    .order('created_at', { ascending: true }).order('id', { ascending: true });
  if (error) {
    notify.error('반려동물 정보를 불러오는데 실패했습니다.');
    throw error; // A failed request is not an empty account; keep its saved selection.
  }
  return (data as SupabasePet[]) || [];
}

export async function saveUserPet(petData: Partial<SupabasePet>) {
  const { data, error } = await supabase.from('pets').upsert(petData).select().single();
  if (error) {
    notify.error('반려동물 정보 저장에 실패했습니다.');
  } else {
    notify.success('프로필이 업데이트되었습니다.');
  }
  return data as SupabasePet;
}

/** 반려동물 삭제. RLS 로 본인 소유 행만 삭제된다(user_id 조건 병행). */
export async function deleteUserPet(petId: string, userId: string): Promise<boolean> {
  const { error } = await supabase.from('pets').delete().match({ id: petId, user_id: userId });
  if (error) {
    notify.error('반려동물 삭제에 실패했습니다.');
    return false;
  }
  await retryPhotoCleanup();
  return true;
}

async function withLabelComparisons(products: Product[]): Promise<Product[]> {
  return loadLabelComparisons(products, ids => productQueryWithDeadline(() => supabase.rpc('get_public_label_comparison', { p_product_ids: ids })));
}

// Products
export const MOBILE_PRODUCT_PAGE_SIZE = 50;

/**
 * 초기 홈/검색 제안용 경량 제품 페이지.
 *
 * 원재료 4,265개는 상세·실제 검색 결과에서 필요할 때만 가져온다. 앱 시작 시에는
 * 50개 요약만 읽어 전체 458개 + 원재료 중첩 응답을 만들지 않는다.
 */
export async function getProductsPage(page = 1, pageSize = MOBILE_PRODUCT_PAGE_SIZE): Promise<Product[]> {
  if (!isSupabaseConfigured) return [];
  const safePage = Math.max(1, Math.floor(page));
  const safePageSize = Math.min(100, Math.max(1, Math.floor(pageSize)));
  const from = (safePage - 1) * safePageSize;
  const { data, error } = await queryVisibleProducts((withVisibilityFilter) => {
    let builder = supabase.from('products').select(`
      id, name, display_name, variant_name, net_weight_text, slug, catalog_source, analysis_status, catalog_source_url, catalog_source_note, requires_veterinary_guidance,
      brand_name, manufacturer_name, product_type, main_category, sub_category,
      target_pet_type, target_life_stage, formulation, product_health_concerns, has_risk_factors,
      verification_status, verified_at, barcode, kcal_per_100g, image_url, review_count, avg_rating
    `);
    // 운영자가 고정한 제품이 항상 먼저 나온다(관리자 → 제품 관리 → 상단 고정).
    //
    // 그다음이 has_ingredients 다. 제품명만 수집하고 원재료를 못 채운 묶음이 들어오면
    // 최신순만으로는 첫 화면이 통째로 "원료 정보 부족"이 된다 — 실제로 한 번 그랬다.
    // 감추지 않고 뒤로 보내, 분석할 수 있는 제품이 이 50개 안에 들어오게 한다.
    // (개수가 아니라 있다/없다로 가른다. 정렬 근거는 products.ingredient_count 캐시.)
    if (withVisibilityFilter) {
      builder = builder
        .eq('is_visible', true).in('verification_status', publicProductReviewStatuses())
        .order('is_pinned', { ascending: false })
        .order('pinned_order', { ascending: true })
        .order('has_ingredients', { ascending: false });

    }
    return builder.order('created_at', { ascending: false }).range(from, from + safePageSize - 1);
  });
  
  if (error) {
    console.error('getProducts error:', error.message);
    throw new Error('제품 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
  return asProductRows(data).map(mapProductFromSupabaseRow);
}

export async function getProducts(): Promise<Product[]> {
  return getProductsPage(1, MOBILE_PRODUCT_PAGE_SIZE);
}

export async function getProductDetail(productId: string): Promise<Product | null> {
  // Per-material source/composition computed fields belong on this bounded
  // single-product query. Adding them to a 100-product list exceeds the hosted
  // anon statement deadline; list rows retain identity, raw label and risk data.
  if (!isSupabaseConfigured) throw new ProductQueryError('configuration');
  return productQueryWithDeadline(async signal => {
  const fast = await supabase.rpc('get_public_product_detail', {
    p_product_id: productId, p_verified_only: publicProductReviewStatuses().length === 1,
  });
  if (!fast.error && fast.data && Object.hasOwn(fast.data, 'product')) {
    const row = (fast.data as { product: SupabaseProductRow | null }).product;
    if (row === null) return null;
    return (await withLabelComparisons([mapProductFromSupabaseRow(row)]))[0];
  }
  if (fast.error && !['PGRST202', '42883'].includes(fast.error.code ?? '')) throw classifyProductQueryError(fast.error);
  const { data, error } = await queryVisibleProducts((withVisibilityFilter) => {
    let builder = supabase
      .from('products')
      .select(`
        id, name, display_name, variant_name, net_weight_text, slug, catalog_source, analysis_status, catalog_source_url, catalog_source_note, requires_veterinary_guidance,
        brand_name, manufacturer_name, product_type, main_category, sub_category,
        target_pet_type, target_life_stage, formulation, product_health_concerns, has_risk_factors,
        verification_status, verified_at, barcode, kcal_per_100g, image_url, review_count, avg_rating,
        product_ingredients (
          ingredient_id, sort_order,
          ingredients (id, name_ko, name_en, risk_level, description, material_profile, material_nutrient_profile)
        ),
        product_ingredient_label_sets (
          id, is_current,
          product_ingredient_label_items (
              id, display_order, raw_ingredient_text, match_status, label_source_evidence,
              ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description, material_profile, material_nutrient_profile),
              canonical_ingredients (
                id, canonical_name_ko, canonical_name_en, status, material_profile, material_nutrient_profile,
                ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description, material_profile, material_nutrient_profile)
              )
            )
        ),
        product_nutrient_evidence (nutrient_code, value, unit, basis, qualifier, source_url, source_version, nutrient_definitions (name_ko)),
        nutritional_profiles (crude_protein, crude_fat, crude_fiber, crude_ash, moisture, calcium, phosphorus)
      `)
      .eq('id', productId);
    if (withVisibilityFilter) builder = builder.eq('is_visible', true).in('verification_status', publicProductReviewStatuses());
    if (typeof builder.abortSignal === 'function') builder = builder.abortSignal(signal);
    return builder.single();
  });

  if (error) {
    // PGRST116 is also returned for multiple rows: only an explicit zero-row
    // result means unavailable under the public predicates/RLS.
    if (error.code === 'PGRST116' && /(?:contains|result[^\n]*has) 0 rows/i.test(error.details ?? '')) return null;
    throw classifyProductQueryError(error);
  }
  return (await withLabelComparisons([mapProductFromSupabaseRow(asProductRow(data))]))[0];
  });
}

async function loadConfirmedCatalogRows(ids: string[], filters: Record<string, unknown> = {}): Promise<SupabaseProductRow[] | null> {
  const result = await productQueryWithDeadline(() => supabase.rpc('get_public_catalog_rows', {
    p_product_ids: ids, p_verified_only: publicProductReviewStatuses().length === 1, p_filters: filters,
  }));
  if (!result.error && result.data && Object.hasOwn(result.data, 'products')) {
    return asProductRows((result.data as { products: unknown }).products);
  }
  if (result.error && !['PGRST202', '42883'].includes(result.error.code ?? '')) throw classifyProductQueryError(result.error);
  return null;
}

/** Revalidate saved/recent IDs against the public catalog with full scoring evidence. */
export async function getVisibleProductsByIds(ids: string[]): Promise<Product[]> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  if (!isSupabaseConfigured) throw new Error('제품을 조회할 수 없습니다. 연결을 확인해 주세요.');
  const rows: SupabaseProductRow[] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += CATALOG_RESULT_PAGE_SIZE) {
    const batch = uniqueIds.slice(offset, offset + CATALOG_RESULT_PAGE_SIZE);
    const fastRows = await loadConfirmedCatalogRows(batch);
    if (fastRows !== null) { rows.push(...fastRows); continue; }
    const { data, error } = await queryVisibleProducts((withVisibilityFilter) => {
      let builder = supabase.from('products').select(`
        id, name, display_name, variant_name, net_weight_text, slug, catalog_source, analysis_status, catalog_source_url, catalog_source_note, requires_veterinary_guidance,
        brand_name, manufacturer_name, product_type, main_category, sub_category,
        target_pet_type, target_life_stage, formulation, product_health_concerns, has_risk_factors,
        verification_status, verified_at, barcode, kcal_per_100g, image_url, review_count, avg_rating,
        product_ingredients (
          ingredient_id, sort_order,
          ingredients (id, name_ko, name_en, risk_level, description)
        ),
        product_ingredient_label_sets (
          id, is_current,
          product_ingredient_label_items (
            id, display_order, raw_ingredient_text, match_status,
            ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description),
            canonical_ingredients (id, canonical_name_ko, canonical_name_en, status,
              ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description))
          )
        ),
        nutritional_profiles (crude_protein, crude_fat, crude_fiber, crude_ash, moisture, calcium, phosphorus)
      `).in('id', batch);
      if (withVisibilityFilter) builder = builder.eq('is_visible', true).in('verification_status', publicProductReviewStatuses());
      return builder;
    });
    if (error) throw new Error('제품을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    rows.push(...asProductRows(data));
  }
  const products = new Map(rows.map(row => [row.id, mapProductFromSupabaseRow(row)]));
  return withLabelComparisons(uniqueIds.flatMap(id => products.has(id) ? [products.get(id)!] : []));
}

/**
 * Resolve equivalent GTIN forms while keeping errors distinct from no match.
 */
export async function getProductByBarcode(barcode: string): Promise<Product | null> {
  const candidates = equivalentBarcodes(barcode);
  if (candidates.length === 0) return null;
  if (!isSupabaseConfigured) throw new BarcodeLookupError('unavailable');
  const { data, error } = await queryVisibleProducts((withVisibilityFilter) => {
    let builder = supabase
      .from('products')
      .select(`
        id, name, display_name, variant_name, net_weight_text, slug, catalog_source, analysis_status, catalog_source_url, catalog_source_note, requires_veterinary_guidance,
        brand_name, manufacturer_name, product_type, main_category, sub_category,
        target_pet_type, target_life_stage, formulation, product_health_concerns, has_risk_factors,
        verification_status, verified_at, barcode, kcal_per_100g, image_url, review_count, avg_rating,
        product_ingredients (
          ingredient_id, sort_order,
          ingredients (id, name_ko, name_en, risk_level, description)
        ),
        product_ingredient_label_sets (
          id, is_current,
          product_ingredient_label_items (
            id, display_order, raw_ingredient_text, match_status,
            ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description),
            canonical_ingredients (
              id, canonical_name_ko, canonical_name_en, status,
              ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description)
            )
          )
        ),
        nutritional_profiles (crude_protein, crude_fat, crude_fiber, crude_ash, moisture, calcium, phosphorus)
      `)
      .in('barcode', candidates);
    if (withVisibilityFilter) builder = builder.eq('is_visible', true).in('verification_status', publicProductReviewStatuses());
    return builder.limit(2);
  }).catch(() => {
    throw new BarcodeLookupError('unavailable');
  });

  if (error) throw new BarcodeLookupError('unavailable');
  if ((data?.length ?? 0) > 1) throw new BarcodeLookupError('ambiguous');
  // Manufacturer package GTINs remain behind the parent's publication RLS.
  const aliases = await Promise.resolve().then(() => supabase.from('product_barcodes').select('product_id').in('barcode', candidates).limit(100))
    .catch(() => { throw new BarcodeLookupError('unavailable'); });
  if (aliases.error) throw new BarcodeLookupError('unavailable');
  if ((aliases.data?.length ?? 0) >= 100) throw new BarcodeLookupError('ambiguous');
  const ids = new Set<string>([
    ...(data ?? []).map(row => asProductRow(row).id),
    ...(aliases.data ?? []).map(row => row.product_id).filter((id): id is string => typeof id === 'string'),
  ]);
  if (ids.size > 1) throw new BarcodeLookupError('ambiguous');
  if (data?.length) return (await withLabelComparisons([mapProductFromSupabaseRow(asProductRow(data[0]))]))[0];
  const id = [...ids][0];
  if (!id) return null;
  try { return await getProductDetail(id); }
  catch { throw new BarcodeLookupError('unavailable'); }
}

/** 다이어트·체중 관련 태그( DB product_health_concerns 값과 맞추면 매칭됨 ) */
export const DIET_HEALTH_TAGS = ['비만', '다이어트', '체중', '저칼로리', '체중관리', '다이어트케어'] as const;

/**
 * UI 라이프스테이지 라벨 → DB target_life_stage 배열에 실재하는 값 후보.
 * 시드는 영문 enum(adult/senior/puppy_kitten/all), 일부 수입 데이터는 한글('성체')
 * 이라 exact contains 로는 어떤 칩도 매칭되지 않았다. overlaps + 후보군으로 조회한다.
 */
const LIFE_STAGE_DB_VALUES: Record<string, string[]> = {
  '퍼피': ['puppy_kitten', 'puppy', 'kitten', '퍼피', '키튼', '자견', '자묘', '성장기(0~2개월)', '성장기(2~8개월)'],
  '어덜트': ['adult', '어덜트', '성체', '성견', '성묘', '성견(15개월 이상)'],
  '시니어': ['senior', '시니어', '노령', '노령견', '노령묘'],
  '올스테이지': ['all', '올스테이지', '전연령'],
};

/**
 * 복합 건강 고민 라벨 → DB product_health_concerns 의 단일어 태그 후보.
 * overlaps 는 배열 원소의 정확 일치라서 '피부·모질' 같은 복합 라벨은 DB의
 * '피부' 태그와 매칭되지 않았다. 라벨 자체도 후보에 남겨 DB가 복합 라벨을
 * 쓰는 경우도 함께 매칭한다.
 */
const HEALTH_CONCERN_DB_TOKENS: Record<string, string[]> = {
  '피부·모질': ['피부', '모질', '피모'],
  '알러지': ['알러지', '알레르기', '저자극', '저알러지', '저알레르기'],
  '소화기': ['소화', '소화기', '장', '위장'],
  '비만·다이어트': ['비만', '다이어트', '체중', '체중관리'],
  '신장·비뇨기': ['신장', '비뇨기', '요로', '방광'],
  '스트레스·분리불안': ['스트레스', '분리불안', '안정'],
  '임신·수유': ['임신', '수유'],
  '눈': ['눈', '눈물'],
  '구강': ['구강', '치아', '치석'],
};

/**
 * 검색어와 이름이 겹치는 원료가 들어 있는 제품 id 를 찾는다.
 *
 * 제품 검색은 제품명·브랜드명만 훑고 있었다. 그런데 검색 자동완성은 성분명까지
 * 제안하기 때문에, "귀리" 같은 성분을 눌러도 제품명에 그 글자가 없어 0건이 떴다
 * (운영 데이터: 제품명 일치 0건, 실제로 원료로 쓰는 제품 43건).
 * 여기서 얻은 id 를 제품 검색의 or 조건에 더해, 필터는 서버에서 한 번만 적용한다.
 *
 * id 를 URL 쿼리에 싣는 구조라 상한을 둔다. 흔한 원료(닭고기 253건)는 목록에서
 * 다 훑어보지 않으므로 상한이 사용자 경험을 해치지 않는다.
 */
export const INGREDIENT_SEARCH_PRODUCT_LIMIT = 200;

export async function findProductIdsByIngredientName(
  term: string,
  limit = INGREDIENT_SEARCH_PRODUCT_LIMIT,
): Promise<string[]> {
  const trimmed = term.trim();
  if (!isSupabaseConfigured || !trimmed) return [];

  const pattern = toOrIlikePattern(trimmed);
  const { data: ingredientRows, error: ingredientError } = await supabase
    .from('ingredients')
    .select('id')
    .eq('is_visible', true)
    .or(`name_ko.ilike.${pattern},name_en.ilike.${pattern}`)
    .limit(50);

  if (ingredientError || !ingredientRows?.length) {
    if (ingredientError) console.error('findProductIdsByIngredientName error:', ingredientError.message);
    return [];
  }

  const { data: linkRows, error: linkError } = await supabase
    .from('product_ingredients')
    .select('product_id')
    .in('ingredient_id', ingredientRows.map((row) => row.id))
    .limit(2000);

  if (linkError) {
    console.error('findProductIdsByIngredientName error:', linkError.message);
    return [];
  }

  const ids = new Set<string>();
  for (const row of (linkRows ?? []) as { product_id: string | null }[]) {
    if (row.product_id) ids.add(row.product_id);
    if (ids.size >= limit) break;
  }
  return [...ids];
}

export interface ProductSearchFilters {
    sort?: 'relevance' | 'rating';
    subCategory?: string;
    targetLifeStage?: string;
    formulation?: string;
    healthConcerns?: string[];
    /** true이면 다이어트 관련 태그들과 건강 고민을 합쳐 overlaps */
    dietPreset?: boolean;
    /** 빈 문자열이면 종 필터 없음. 강아지/고양이 선택 시 해당 종 + 공용(all) 포함 */
    targetPetType?: '' | 'dog' | 'cat' | 'all';
    /** 정확 일치 브랜드 필터 (products.brand_name) */
    brand?: string;
}

export interface ProductSearchPage { products: Product[]; nextOffset: number | null; }

function currentIngredientSearchEvidence(row: SupabaseProductRow, product: Product) {
  const ids = new Set(product.ingredients.flatMap((ingredient) => [ingredient.id, ingredient.canonicalIngredientId]).filter(Boolean));
  const terms = product.ingredients.flatMap((ingredient) => [ingredient.nameKo, ingredient.nameEn, ingredient.rawLabelText]);
  terms.push(...(product.unknownIngredientTerms ?? []));
  // Identity matching can be usable even while risk evidence remains unresolved.
  // Never read legacy product links when a current label exists.
  const current = row.product_ingredient_label_sets?.find((label) => label.is_current);
  for (const item of current?.product_ingredient_label_items ?? []) {
    if (item.match_status === 'ignored') continue;
    terms.push(item.raw_ingredient_text);
    if (item.match_status !== 'matched') continue;
    const canonical = item.canonical_ingredients;
    if (canonical && canonical.status !== 'active') continue;
    const legacy = item.ingredients ?? canonical?.ingredients;
    if (canonical?.id) ids.add(canonical.id);
    if (legacy?.id) ids.add(legacy.id);
    terms.push(canonical?.canonical_name_ko, canonical?.canonical_name_en, legacy?.name_ko, legacy?.name_en);
  }
  return { ids, terms: terms.filter((term): term is string => Boolean(term)) };
}

function normalizedIngredientTerm(term: string): string {
  return term.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function hasExcludedIngredient(evidence: ReturnType<typeof currentIngredientSearchEvidence>, exclusions: string[]): boolean {
  return exclusions.some((raw) => {
    if (evidence.ids.has(raw)) return true;
    const term = normalizedIngredientTerm(raw);
    if (!term) return false;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // English tokens should not exclude unrelated words such as rice/licorice.
    const latin = /^[a-z0-9\s-]+$/.test(term) ? new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u') : null;
    return evidence.terms.some((value) => latin ? latin.test(normalizedIngredientTerm(value)) : normalizedIngredientTerm(value).includes(term));
  });
}

export async function searchProductsPage(
  query: string,
  category?: string,
  excludeIngredients: string[] = [],
  filters: ProductSearchFilters = {},
  offset = 0,
): Promise<ProductSearchPage> {
  if (!isSupabaseConfigured) return { products: [], nextOffset: null };
  const normalizedQuery = query.trim();
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  let healthOverlap: string[] = (filters.healthConcerns || []).flatMap((concern) => [
    concern,
    ...(HEALTH_CONCERN_DB_TOKENS[concern] ?? []),
  ]);
  if (filters.dietPreset) {
    healthOverlap = [...healthOverlap, ...DIET_HEALTH_TAGS];
  }
  healthOverlap = [...new Set(healthOverlap)];
  const buildProductQuery = (withVisibilityFilter: boolean, productIds: string[] | null) => {
    let builder = supabase.from('products').select(`
      id, name, display_name, variant_name, net_weight_text, slug, catalog_source, analysis_status, catalog_source_url, catalog_source_note, requires_veterinary_guidance,
      brand_name, manufacturer_name, product_type, main_category, sub_category,
      target_pet_type, target_life_stage, formulation, product_health_concerns, has_risk_factors,
      verification_status, verified_at, barcode, kcal_per_100g, image_url, review_count, avg_rating,
      product_ingredients (
        ingredient_id, sort_order,
        ingredients (id, name_ko, name_en, risk_level, description)
      ),
      product_ingredient_label_sets (
        id, is_current,
        product_ingredient_label_items (
          id, display_order, raw_ingredient_text, match_status,
          ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description),
          canonical_ingredients (id, canonical_name_ko, canonical_name_en, status,
            ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description))
        )
      ),
        nutritional_profiles (crude_protein, crude_fat, crude_fiber, crude_ash, moisture, calcium, phosphorus)
    `);

    if (productIds) builder = builder.in('id', productIds);

    if (category && category !== '전체') {
      builder = builder.eq('main_category', category);
    }

    const pet = filters.targetPetType?.toLowerCase();
    if (pet === 'dog') {
      builder = builder.in('target_pet_type', ['dog', 'all']);
    } else if (pet === 'cat') {
      builder = builder.in('target_pet_type', ['cat', 'all']);
    } else if (pet === 'all') {
      builder = builder.eq('target_pet_type', 'all');
    }

    if (filters.subCategory) {
      builder = builder.eq('sub_category', filters.subCategory);
    }

    if (filters.targetLifeStage) {
      const lifeStageValues = LIFE_STAGE_DB_VALUES[filters.targetLifeStage] ?? [filters.targetLifeStage];
      builder = builder.overlaps('target_life_stage', lifeStageValues);
    }

    if (filters.formulation) {
      builder = builder.eq('formulation', filters.formulation);
    }

    if (filters.brand) {
      builder = builder.eq('brand_name', filters.brand);
    }

    if (healthOverlap.length > 0) {
      builder = builder.overlaps('product_health_concerns', healthOverlap);
    }

    if (withVisibilityFilter) {
      builder = builder.eq('is_visible', true).in('verification_status', publicProductReviewStatuses());

    }
    return builder;
  };

  const { data: rankedData, error: rpcError } = await productQueryWithDeadline(() => supabase.rpc('search_catalog_products', {
    p_query: normalizedQuery,
    p_category: category && category !== '전체' ? category : null,
    p_pet_type: filters.targetPetType || null,
    p_limit: CATALOG_RESULT_PAGE_SIZE,
    p_offset: safeOffset,
    p_sort: filters.sort ?? 'relevance',
  }));

  type RankedCatalogRow = { product_id: string; rank: number | string | null };
  const rankedRows = (rankedData ?? []) as RankedCatalogRow[];
  const missingRpc = Boolean(
    rpcError &&
    (rpcError.code === 'PGRST202' ||
      rpcError.code === '42883' ||
      /search_catalog_products.*(?:not found|schema cache|does not exist)/i.test(rpcError.message)),
  );

  let rows: SupabaseProductRow[];
  let nextOffset: number | null = null;
  let rankById: Map<string, number> | null = null;

  if (rpcError && !missingRpc) {
    throw new Error('검색 결과를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }

  if (missingRpc) {
    // A partial first-100 scan cannot uphold global relevance/rating order.
    // Show a recoverable service error until the versioned RPC is installed.
    throw new ProductQueryError('configuration');
  } else {
    const rankedIds = rankedRows.map((row) => row.product_id).filter(Boolean);
    nextOffset = rankedIds.length === CATALOG_RESULT_PAGE_SIZE ? safeOffset + CATALOG_RESULT_PAGE_SIZE : null;
    if (rankedIds.length === 0) return { products: [], nextOffset: null };
    rankById = new Map(rankedIds.map((id, index) => [id, index]));

    const fastRows = await loadConfirmedCatalogRows(rankedIds, {
      category: category === '전체' ? undefined : category,
      species: filters.targetPetType?.toLowerCase(),
      subCategory: filters.subCategory, formulation: filters.formulation, brand: filters.brand,
      lifeStages: filters.targetLifeStage ? LIFE_STAGE_DB_VALUES[filters.targetLifeStage] ?? [filters.targetLifeStage] : [],
      healthConcerns: healthOverlap,
    });
    if (fastRows !== null) rows = fastRows;
    else {
      const { data, error } = await queryVisibleProducts((withVisibilityFilter) => buildProductQuery(withVisibilityFilter, rankedIds));
      if (error) throw new Error('제품 정보를 불러오지 못했습니다.');
      rows = asProductRows(data);
    }
  }

  const mappedProducts = await withLabelComparisons(rows.map(mapProductFromSupabaseRow));
  let filtered = rows.map((row, index) => {
    const product = mappedProducts[index];
    return { product, evidence: currentIngredientSearchEvidence(row, product) };
  });
  if (excludeIngredients.length > 0) {
    filtered = filtered.filter(({ evidence }) => !hasExcludedIngredient(evidence, excludeIngredients));
  }

  if (rankById) {
    filtered.sort(
      (a, b) => (rankById?.get(a.product.id) ?? Number.MAX_SAFE_INTEGER) -
        (rankById?.get(b.product.id) ?? Number.MAX_SAFE_INTEGER),
    );
  }

  // Secondary filters preserve the globally ranked raw pagination order.
  // Keep looking until there is a visible match or the catalog is exhausted.
  if (filtered.length === 0 && nextOffset !== null) {
    return searchProductsPage(query, category, excludeIngredients, filters, nextOffset);
  }

  return { products: filtered.map(({ product }) => product), nextOffset };
}

export async function searchProducts(
  query: string, category?: string, excludeIngredients: string[] = [], filters: ProductSearchFilters = {},
): Promise<Product[]> {
  return (await searchProductsPage(query, category, excludeIngredients, filters)).products;
}

// Ingredients
export async function getAllIngredients() {
  if (!isSupabaseConfigured) return [];
  const { data } = await supabase.from('ingredients').select('id, name_ko, risk_level').eq('is_visible', true).order('name_ko');
  return data || [];
}

// ─── Reviews ────────────────────────────────────────────────────────────────

export async function getReviews(productId: string) {
  const { data, error } = await supabase.from('product_ratings')
    .select('id, product_id, rating, created_at, is_mine').eq('product_id', productId)
    .order('created_at', { ascending: false });
  if (error) throw new Error('후기를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
  return data || [];
}

export async function createReview(userId: string, productId: string, rating: number, content = '') {
  if (content.trim() || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    notify.error('현재 별점만 등록할 수 있습니다.');
    return null;
  }
  const { data, error } = await supabase.from('reviews')
    .insert({ user_id: userId, product_id: productId, rating, content: '' })
    .select('id, product_id, rating, created_at').single();
  if (error) { notify.error('별점 등록에 실패했습니다.'); return null; }
  notify.success('별점이 등록되었습니다!');
  return { ...data, is_mine: true };
}

export async function deleteReview(reviewId: string, userId: string): Promise<boolean> {
  const { error } = await supabase.from('reviews').delete().match({ id: reviewId, user_id: userId });
  if (error) { notify.error('별점 삭제에 실패했습니다.'); return false; }
  notify.success('별점이 삭제되었습니다.');
  return true;
}

// ─── Favorites ──────────────────────────────────────────────────────────────

export async function getFavorites(userId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('favorites')
    .select('product_id')
    .eq('user_id', userId);
  if (error) return [];
  return ((data ?? []) as SupabaseFavoriteRow[]).map((r) => r.product_id);
}

export async function addFavorite(userId: string, productId: string): Promise<boolean> {
  const { error } = await supabase
    .from('favorites')
    .upsert({ user_id: userId, product_id: productId }, { onConflict: 'user_id,product_id' });
  if (error) {
    console.error('addFavorite error:', error.message);
    return false;
  }
  return true;
}

export async function removeFavorite(userId: string, productId: string): Promise<boolean> {
  const { error } = await supabase
    .from('favorites')
    .delete()
    .match({ user_id: userId, product_id: productId });
  if (error) {
    console.error('removeFavorite error:', error.message);
    return false;
  }
  return true;
}

// ─── Recent Views ────────────────────────────────────────────────────────────

export async function addRecentView(userId: string, productId: string) {
  const { error } = await supabase.from('recent_views').upsert(
    { user_id: userId, product_id: productId, viewed_at: new Date().toISOString() },
    { onConflict: 'user_id,product_id' }
  );
  if (error) throw new Error('최근 본 상품을 저장하지 못했습니다.');
}

export async function getRecentViews(userId: string, all = false) {
  const products: SupabaseProductRow[] = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await queryVisibleProducts((withVisibilityFilter) => {
      let builder = supabase
        .from('recent_views')
        .select(`
          product_id,
          viewed_at,
          products!inner (
            id, name, display_name, variant_name, net_weight_text, slug, catalog_source, analysis_status, catalog_source_url, catalog_source_note, requires_veterinary_guidance,
            brand_name, manufacturer_name, product_type, main_category, sub_category,
            target_pet_type, target_life_stage, formulation, product_health_concerns, has_risk_factors,
            verification_status, verified_at, barcode, kcal_per_100g, image_url, review_count, avg_rating,
            product_ingredients (
              ingredient_id, sort_order,
              ingredients (id, name_ko, name_en, risk_level, description)
            ),
            product_ingredient_label_sets (
              id, is_current,
              product_ingredient_label_items (
                id, display_order, raw_ingredient_text, match_status,
                ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description),
                canonical_ingredients (id, canonical_name_ko, canonical_name_en, status,
                  ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description))
              )
            ),
        nutritional_profiles (crude_protein, crude_fat, crude_fiber, crude_ash, moisture, calcium, phosphorus)
          )
        `)
        .eq('user_id', userId);
      if (withVisibilityFilter) builder = builder.eq('products.is_visible', true).in('products.verification_status', publicProductReviewStatuses());
      const ordered = builder.order('viewed_at', { ascending: false }).order('product_id', { ascending: true });
      return all ? ordered.range(offset, offset + pageSize - 1) : ordered.limit(10);
    });
    if (error) throw new Error('최근 본 상품을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    const rows = (data ?? []) as unknown as SupabaseRecentViewRow[];
    products.push(...rows.map(r => r.products).filter((p): p is SupabaseProductRow => Boolean(p)));
    if (!all || rows.length < pageSize) return [...new Map(products.map(product => [product.id, product])).values()];
  }
}

// ─── Brands ──────────────────────────────────────────────────────────────────

export async function getBrands(): Promise<string[]> {
  if (!isSupabaseConfigured) return [];
  const rows: SupabaseBrandNameRow[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await queryVisibleProducts((withVisibilityFilter) => {
      let builder = supabase.from('products').select('brand_name');
      if (withVisibilityFilter) builder = builder.eq('is_visible', true).in('verification_status', publicProductReviewStatuses());
      return builder.order('brand_name').order('id').range(offset, offset + pageSize - 1);
    });
    if (error) throw new ProductQueryError();
    const page = (data ?? []) as SupabaseBrandNameRow[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  const brands = [...new Set(rows.map((r) => r.brand_name).filter((name): name is string => Boolean(name)))];
  return brands.filter((brand) => !isSourceLabelBrand(brand));
}

export async function getProductsByBrand(brandName: string): Promise<Product[]> {
  if (!isSupabaseConfigured || !brandName.trim()) return [];
  const { data, error } = await queryVisibleProducts((withVisibilityFilter) => {
    let builder = supabase
      .from('products')
      .select(`
        id, name, display_name, variant_name, net_weight_text, slug, catalog_source, analysis_status, catalog_source_url, catalog_source_note, requires_veterinary_guidance,
        brand_name, manufacturer_name, product_type, main_category, sub_category,
        target_pet_type, target_life_stage, formulation, product_health_concerns, has_risk_factors,
        verification_status, verified_at, barcode, kcal_per_100g, image_url, review_count, avg_rating,
        product_ingredients (
          ingredient_id, sort_order,
          ingredients (id, name_ko, name_en, risk_level, description)
        ),
        product_ingredient_label_sets (
          id, is_current,
          product_ingredient_label_items (
            id, display_order, raw_ingredient_text, match_status,
            ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description),
            canonical_ingredients (id, canonical_name_ko, canonical_name_en, status,
              ingredients!legacy_ingredient_id (id, name_ko, name_en, risk_level, description))
          )
        ),
        nutritional_profiles (crude_protein, crude_fat, crude_fiber, crude_ash, moisture, calcium, phosphorus)
      `)
      .eq('brand_name', brandName);
    if (withVisibilityFilter) builder = builder.eq('is_visible', true).in('verification_status', publicProductReviewStatuses());
    return builder;
  });
  if (error) throw new ProductQueryError();
  return withLabelComparisons(asProductRows(data).map(mapProductFromSupabaseRow));
}

// ─── 식이 다이어리 (pet_feeding_logs) ────────────────────────────────────────
//
// 모든 함수는 로그인 세션의 auth.uid() 로 RLS 검증을 받는다. 클라이언트가 user_id
// 를 조작해도 서버(RLS)가 본인 데이터만 허용하므로 다른 사용자 기록에 접근할 수 없다.

const FEEDING_LOG_SELECT = `
  *,
  products (
    id,
    name,
    brand_name,
    image_url,
    product_type,
    kcal_per_100g
  )
` as const;

/** 다이어리 사진 스토리지 버킷 — 20260728104426_feeding_log_photo_storage.sql 로 생성 */
export const FEEDING_LOG_PHOTO_BUCKET = 'feeding-log-photos';

/** Upload returns an owner-scoped storage path, never a public URL. */
export async function uploadFeedingLogPhoto(userId: string, file: File, requestId?: string): Promise<string | null> {
  if (!isSupabaseConfigured || !userId) return null;
  const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic', 'image/heif': 'heif' })[file.type];
  if (!ext || file.size > 900 * 1024) return null;
  if (requestId && !/^[0-9a-f-]{36}$/i.test(requestId)) return null;
  const path = `${userId}/${requestId ?? crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(FEEDING_LOG_PHOTO_BUCKET).upload(path, file, {
    cacheControl: '0', contentType: file.type, upsert: false,
  });
  if (error) {
    if (requestId && String((error as { statusCode?: string }).statusCode) === '409') {
      const existing = await supabase.storage.from(FEEDING_LOG_PHOTO_BUCKET).createSignedUrl(path, 60);
      if (!existing.error && existing.data?.signedUrl) return path;
    }
    console.warn('Photo upload failed'); return null;
  }
  return path;
}

export async function removeUnattachedFeedingPhoto(userId: string, value: string): Promise<void> {
  const path = ownedPhotoPath(value, userId, supabaseUrl);
  if (!path) return;
  // A timed-out insert may already have committed. Never delete its photo.
  const linked = await supabase.from('pet_feeding_logs').select('id').eq('user_id', userId).eq('image_url', path).limit(1);
  if (linked.error || linked.data?.length) return;
  const { error } = await supabase.storage.from(FEEDING_LOG_PHOTO_BUCKET).remove([path]);
  if (error) console.warn('Unattached photo retained for account cleanup.');
}

async function mapPrivateFeedingRows(rows: SupabaseFeedingLogRow[]): Promise<PetFeedingLog[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user.id;
  if (!userId) return [];
  return Promise.all(rows.filter((row) => row.user_id === userId).map(async (row) => {
    const log = mapFeedingLogFromRow(row);
    const path = ownedPhotoPath(row.image_url, userId, supabaseUrl);
    if (path) {
      const { data, error } = await supabase.storage.from(FEEDING_LOG_PHOTO_BUCKET).createSignedUrl(path, 3600);
      log.imageUrl = error ? null : data.signedUrl;
    } else if (!row.image_url?.startsWith('data:image/')) {
      log.imageUrl = null;
    }
    return log;
  }));
}

export async function manageAccount(action: 'delete-account' | 'cleanup-photos'): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('로그인이 필요합니다.');
  const { data, error } = await supabase.functions.invoke('account-manage', {
    body: { action, ...(action === 'delete-account' ? { confirmation: 'DELETE' } : {}) },
  });
  if (error || !data?.ok) throw new Error(data?.error || '요청을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.');
}

export async function retryPhotoCleanup(): Promise<void> {
  try { await manageAccount('cleanup-photos'); }
  catch { notify.warning('기록은 저장했지만 이전 사진 정리가 지연되고 있습니다. 계정 화면에서 다시 시도해 주세요.'); }
}

/** 다이어리 제품 검색 — 유형(사료/간식/영양제) + 제품명/브랜드명. 기존 products DB 사용 */
export async function searchDiaryProducts(
  query: string,
  productType?: 'food' | 'snack' | 'supplement',
): Promise<Product[]> {
  if (!isSupabaseConfigured) return [];
  const q = query.trim();
  const { data, error } = await queryVisibleProducts((withVisibilityFilter) => {
    let builder = supabase
      .from('products')
      .select(`
        id, name, display_name, variant_name, net_weight_text, slug, catalog_source, analysis_status, catalog_source_url, catalog_source_note, requires_veterinary_guidance,
        brand_name, manufacturer_name, product_type, main_category, sub_category,
        target_pet_type, target_life_stage, formulation, product_health_concerns, has_risk_factors,
        verification_status, verified_at, barcode, kcal_per_100g, image_url, review_count, avg_rating,
        product_ingredients (
          ingredient_id, sort_order,
          ingredients (id, name_ko, risk_level)
        )
      `);

    if (productType) builder = builder.eq('product_type', productType);
    if (q) {
      const pattern = toOrIlikePattern(q);
      builder = builder.or(`name.ilike.${pattern},display_name.ilike.${pattern},brand_name.ilike.${pattern}`);
    }
    if (withVisibilityFilter) builder = builder.eq('is_visible', true).in('verification_status', publicProductReviewStatuses());
    return builder.limit(30);
  });
  if (error) {
    throw new ProductQueryError();
  }
  return withLabelComparisons(asProductRows(data).map(mapProductFromSupabaseRow));
}

/** 특정 반려동물의 특정 날짜 섭취 기록 목록 (시간 오름차순) */
export async function getFeedingLogsByDate(
  petId: string,
  date: string,
): Promise<PetFeedingLog[]> {
  if (!isSupabaseConfigured || !petId || !date) return [];
  const { data, error } = await supabase
    .from('pet_feeding_logs')
    .select(FEEDING_LOG_SELECT)
    .eq('pet_id', petId)
    .eq('feeding_date', date)
    .order('feeding_time', { ascending: true, nullsFirst: true })
    .order('created_at', { ascending: true });
  if (error) {
    console.error('getFeedingLogsByDate error:', error.message);
    return [];
  }
  return mapPrivateFeedingRows((data ?? []) as SupabaseFeedingLogRow[]);
}

/**
 * 특정 반려동물의 월간 기록 요약. 달력 점/아이콘 표기에 필요한 최소 필드만 조회.
 * @param month 1~12
 */
export async function getFeedingLogMonth(
  petId: string,
  year: number,
  month: number,
): Promise<{ feedingDate: string; productType: string }[]> {
  if (!isSupabaseConfigured || !petId) return [];
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  // 다음 달 1일 (미포함 상한)
  const endYear = month === 12 ? year + 1 : year;
  const endMonth = month === 12 ? 1 : month + 1;
  const end = `${endYear}-${String(endMonth).padStart(2, '0')}-01`;

  const { data, error } = await supabase
    .from('pet_feeding_logs')
    .select('feeding_date, product_type')
    .eq('pet_id', petId)
    .gte('feeding_date', start)
    .lt('feeding_date', end);
  if (error) {
    console.error('getFeedingLogMonth error:', error.message);
    return [];
  }
  return ((data ?? []) as { feeding_date: string; product_type: string | null }[]).map((r) => ({
    feedingDate: r.feeding_date,
    productType: r.product_type ?? 'food',
  }));
}

/** 월간 전체 기록(목록 보기용). 날짜 내림차순 → 시간 오름차순. @param month 1~12 */
export async function getFeedingLogsByMonthFull(
  petId: string,
  year: number,
  month: number,
): Promise<PetFeedingLog[]> {
  if (!isSupabaseConfigured || !petId) return [];
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const endYear = month === 12 ? year + 1 : year;
  const endMonth = month === 12 ? 1 : month + 1;
  const end = `${endYear}-${String(endMonth).padStart(2, '0')}-01`;

  const { data, error } = await supabase
    .from('pet_feeding_logs')
    .select(FEEDING_LOG_SELECT)
    .eq('pet_id', petId)
    .gte('feeding_date', start)
    .lt('feeding_date', end)
    .order('feeding_date', { ascending: false })
    .order('feeding_time', { ascending: true, nullsFirst: true });
  if (error) {
    console.error('getFeedingLogsByMonthFull error:', error.message);
    return [];
  }
  return mapPrivateFeedingRows((data ?? []) as SupabaseFeedingLogRow[]);
}

/** 임의 날짜 범위 [startKey, endKeyInclusive] 의 기록 (주간 뷰용). 날짜·시간 오름차순 */
export async function getFeedingLogsRange(
  petId: string,
  startKey: string,
  endKeyInclusive: string,
): Promise<PetFeedingLog[]> {
  if (!isSupabaseConfigured || !petId) return [];
  const { data, error } = await supabase
    .from('pet_feeding_logs')
    .select(FEEDING_LOG_SELECT)
    .eq('pet_id', petId)
    .gte('feeding_date', startKey)
    .lte('feeding_date', endKeyInclusive)
    .order('feeding_date', { ascending: true })
    .order('feeding_time', { ascending: true, nullsFirst: true });
  if (error) {
    console.error('getFeedingLogsRange error:', error.message);
    return [];
  }
  return mapPrivateFeedingRows((data ?? []) as SupabaseFeedingLogRow[]);
}

/** 특정 제품(공식 또는 직접 입력)의 급여 이력 — 최신순 */
export async function getFeedingLogsForProduct(
  petId: string,
  ref: { productId?: string | null; customName?: string | null },
  limit = 60,
): Promise<PetFeedingLog[]> {
  if (!isSupabaseConfigured || !petId) return [];
  let builder = supabase.from('pet_feeding_logs').select(FEEDING_LOG_SELECT).eq('pet_id', petId);
  if (ref.productId) {
    builder = builder.eq('product_id', ref.productId);
  } else if (ref.customName) {
    // 직접 입력 제품명은 대소문자 무시로 묶는다 — 월간 인사이트가
    // lower-case 로 합산하므로 이력 조회도 같은 기준을 써야 개수가 일치한다.
    builder = builder
      .eq('is_custom_product', true)
      .ilike('custom_product_name', toExactIlikePattern(ref.customName));
  } else {
    return [];
  }
  const { data, error } = await builder
    .order('feeding_date', { ascending: false })
    .order('feeding_time', { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) {
    console.error('getFeedingLogsForProduct error:', error.message);
    return [];
  }
  return mapPrivateFeedingRows((data ?? []) as SupabaseFeedingLogRow[]);
}

/** 메모·특이사항·직접 입력 제품명으로 기록 검색 — 최신순 */
export async function searchFeedingLogs(
  petId: string,
  query: string,
  limit = 50,
): Promise<PetFeedingLog[]> {
  const q = query.trim();
  if (!isSupabaseConfigured || !petId || !q) return [];
  const like = toOrIlikePattern(q);
  const { data, error } = await supabase
    .from('pet_feeding_logs')
    .select(FEEDING_LOG_SELECT)
    .eq('pet_id', petId)
    .or(`memo.ilike.${like},custom_product_name.ilike.${like},reaction_note.ilike.${like}`)
    .order('feeding_date', { ascending: false })
    .limit(limit);
  if (error) {
    console.error('searchFeedingLogs error:', error.message);
    return [];
  }
  return mapPrivateFeedingRows((data ?? []) as SupabaseFeedingLogRow[]);
}

function toFeedingLogRowPayload(userId: string, input: FeedingLogInput) {
  return {
    user_id: userId,
    pet_id: input.petId,
    product_id: input.isCustomProduct ? null : input.productId,
    product_type: input.productType,
    custom_product_name: input.isCustomProduct ? input.customProductName : null,
    is_custom_product: input.isCustomProduct,
    feeding_date: input.feedingDate,
    feeding_time: input.feedingTime || null,
    meal_period: input.mealPeriod,
    amount: input.amount,
    unit: input.unit,
    memo: input.memo,
    preference_level: input.preferenceLevel,
    reaction_note: input.reactionNote,
    image_url: ownedPhotoPath(input.imageUrl, userId, supabaseUrl) ?? (input.imageUrl?.startsWith('data:image/') ? input.imageUrl : null),
  };
}

/** 섭취 기록 생성 */
export async function createFeedingLog(
  userId: string,
  input: FeedingLogInput,
  requestId?: string,
): Promise<PetFeedingLog | null> {
  if (requestId && !/^[0-9a-f-]{36}$/i.test(requestId)) return null;
  const payload = toFeedingLogRowPayload(userId, input);
  let { data, error } = await supabase
    .from('pet_feeding_logs')
    .insert({ ...payload, ...(requestId ? { id: requestId } : {}) })
    .select(FEEDING_LOG_SELECT)
    .single();
  if (error?.code === '23505' && requestId) {
    const existing = await supabase.from('pet_feeding_logs').select(FEEDING_LOG_SELECT).eq('id', requestId).eq('user_id', userId).single();
    const same = existing.data && Object.entries(payload).every(([key, value]) => {
      const stored = existing.data[key];
      if (key === 'feeding_time') return (stored?.slice(0, 5) ?? null) === (value?.toString().slice(0, 5) ?? null);
      if (['amount', 'preference_level'].includes(key) && value != null) return Number(stored) === Number(value);
      return (stored ?? null) === (value ?? null);
    });
    if (!existing.error && same) { data = existing.data; error = null; }
  }
  if (error) {
    console.error('createFeedingLog error:', error.message);
    notify.error('섭취 기록 저장에 실패했습니다.');
    return null;
  }
  return (await mapPrivateFeedingRows([data as SupabaseFeedingLogRow]))[0] ?? null;
}

/** 섭취 기록 수정 — 본인 기록만(RLS + user_id 조건) */
export async function updateFeedingLog(
  logId: string,
  userId: string,
  input: FeedingLogInput,
): Promise<PetFeedingLog | null> {
  const payload = toFeedingLogRowPayload(userId, input);
  const { data, error } = await supabase
    .from('pet_feeding_logs')
    .update(payload)
    .match({ id: logId, user_id: userId })
    .select(FEEDING_LOG_SELECT)
    .single();
  if (error) {
    console.error('updateFeedingLog error:', error.message);
    notify.error('섭취 기록 수정에 실패했습니다.');
    return null;
  }
  await retryPhotoCleanup();
  return (await mapPrivateFeedingRows([data as SupabaseFeedingLogRow]))[0] ?? null;
}

/** 섭취 기록 삭제 — 본인 기록만 */
export async function deleteFeedingLog(logId: string, userId: string): Promise<boolean> {
  const { error } = await supabase
    .from('pet_feeding_logs')
    .delete()
    .match({ id: logId, user_id: userId });
  if (error) {
    console.error('deleteFeedingLog error:', error.message);
    notify.error('섭취 기록 삭제에 실패했습니다.');
    return false;
  }
  await retryPhotoCleanup();
  return true;
}



// ─── 제품 등록 요청 (product_requests) ──────────────────────────────────────

export interface ProductRequestInput {
  /** 등록을 요청하는 제품명. 검색어를 기본값으로 채워 준다. */
  requestedName: string;
  /** 요청 당시 검색어 — 요청명과 다를 수 있어 따로 남긴다. */
  searchQuery?: string;
  productUrl?: string;
  note?: string;
}

/**
 * 요청 결과.
 *
 * 성공 분기에도 `reason`/`message` 자리를 비워 둔다. 이 프로젝트의 tsconfig 는
 * strict(=strictNullChecks) 를 끄고 있어, `if (result.ok)` 같은 참·거짓 검사로는
 * 판별 유니온이 좁혀지지 않는다. 자리를 비워 두지 않으면 실패 분기의 필드를 읽는
 * 호출부가 빌드에서 막힌다(TS2339).
 */
export type ProductRequestResult =
  | { ok: true; reason?: undefined; message?: undefined }
  | { ok: false; reason: 'unauthenticated' | 'duplicate' | 'error'; message: string };

/**
 * 제품 등록 요청을 저장한다.
 *
 * 예전에는 mailto: 링크였다 — 메일 앱이 없는 기기에서는 아무 일도 일어나지 않고,
 * 열리더라도 기록이 남지 않아 무엇이 얼마나 요청됐는지 알 수 없었다. 지금은 행을
 * 남겨 관리자가 "어떤 제품을 먼저 채워야 하는지" 판단할 수 있게 한다.
 *
 * 같은 사람이 같은 제품을 반복 요청하면 DB 의 부분 UNIQUE 인덱스가 막는다.
 * 그건 오류가 아니라 "이미 접수됨"이므로 그렇게 구분해 돌려준다.
 */
export async function createProductRequest(
  input: ProductRequestInput,
): Promise<ProductRequestResult> {
  if (!isSupabaseConfigured) {
    return { ok: false, reason: 'error', message: '서버에 연결할 수 없습니다.' };
  }

  const name = input.requestedName.trim();
  if (!name) return { ok: false, reason: 'error', message: '제품명을 입력해 주세요.' };
  const productUrl = input.productUrl?.trim() || null;
  if (productUrl) {
    try {
      const parsedUrl = new URL(productUrl);
      if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) throw new Error('invalid_url');
    } catch {
      return { ok: false, reason: 'error', message: '제품 링크는 http:// 또는 https://로 시작하는 올바른 주소를 입력해 주세요.' };
    }
  }

  const { data: auth } = await supabase.auth.getUser();
  const userId = auth?.user?.id;
  if (!userId) {
    return { ok: false, reason: 'unauthenticated', message: '로그인 후 요청할 수 있습니다.' };
  }

  const { error } = await supabase.from('product_requests').insert({
    user_id: userId,
    requested_name: name.slice(0, 200),
    search_query: input.searchQuery?.trim()?.slice(0, 200) || null,
    product_url: productUrl?.slice(0, 500) || null,
    note: input.note?.trim()?.slice(0, 1000) || null,
  });

  if (error) {
    // 23505 = 부분 UNIQUE 인덱스 충돌 → 같은 사람의 같은 제품 대기 요청이 이미 있다.
    if (error.code === '23505') {
      return { ok: false, reason: 'duplicate', message: '이미 등록을 요청한 제품입니다.' };
    }
    console.error('createProductRequest error:', error.message);
    return { ok: false, reason: 'error', message: '요청을 저장하지 못했습니다.' };
  }
  return { ok: true };
}
