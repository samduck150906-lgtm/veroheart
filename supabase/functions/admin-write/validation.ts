/**
 * admin-write Edge Function 의 순수 검증 로직.
 *
 * Deno 런타임 API 에 의존하지 않는 함수만 둔다 — 그래야 프론트 테스트 러너(vitest)
 * 에서 그대로 import 해 서버 검증 규칙을 회귀 테스트할 수 있다.
 */

/** 사용자에게 그대로 보여줄 수 있는 검증 오류. 내부 DB 오류와 구분한다. */
import { productSpeciesConflict } from '../_shared/productSpecies.ts';
export class ValidationError extends Error {}

// 화이트리스트 — 임의 컬럼 주입 방지
export const PRODUCT_COLUMNS = [
  'name', 'brand_name', 'product_type', 'target_pet_type', 'image_url', 'min_price',
  'main_category', 'sub_category', 'target_life_stage', 'formulation',
  'product_health_concerns', 'manufacturer_name',
  'verification_status', 'coupang_product_id', 'coupang_link', 'barcode',
  'kcal_per_100g', 'packaging_weight_g', 'allergen_free_tags',
  'is_sponsored', 'sponsor_label', 'sponsor_order',
  'catalog_source_note', 'is_visible', 'is_pinned', 'pinned_order',
] as const;

export const NUTRITION_COLUMNS = [
  'crude_protein', 'crude_fat', 'crude_fiber', 'crude_ash', 'moisture', 'calcium', 'phosphorus',
] as const;

export const INGREDIENT_COLUMNS = [
  'name_ko', 'name_en', 'risk_level', 'description', 'category',
  'aliases', 'nutrition_tags', 'caution_conditions', 'allergy_triggers',
  'moisture_pct', 'crude_protein_pct', 'crude_fat_pct', 'crude_ash_pct', 'crude_fiber_pct',
  'nutrition_source', 'is_visible',
] as const;

export const RISK_LEVELS = new Set(['safe', 'caution', 'danger']);

/** app_settings 에서 관리자 콘솔이 바꿀 수 있는 키. 이 목록 밖의 키는 저장하지 않는다. */
export const SETTINGS_KEYS = new Set([
  'maintenance_mode',
  'signup_enabled',
  'viral_event_visible',
  'service_notice',
  'phase2_alias_observation_enabled',
  'hide_unverified_products',
]);

/** 인증 없이 호출할 수 없는 action 목록 — 여기 없는 action 은 거부된다. */
export const ALLOWED_ACTIONS = new Set([
  'createAdminSession',
  'verifyAdmin',
  'saveProduct',
  'setProductVisibility',
  'deleteProduct',
  'saveProductIngredients',
  'uploadProductImage',
  'saveIngredient',
  'deleteIngredient',
  'ingredientUsage',
  'listIngredientReviewQueue',
  'listUnmatchedIngredients',
  'mapUnmatchedIngredient',
  'ignoreUnmatchedIngredient',
  'reopenUnmatchedIngredient',
  'getSettings',
  'saveSettings',
  'dashboardMetrics',
  'saveProductSource',
  'updateEnrichmentStatus',
  'listMembers',
  'getMemberDetail',
  'correctPet', 'correctFeedingLog', 'moderateReview', 'getMemberActivity', 'listAdminAudit', 'listAdminReviews',
  'deleteMember',
  'listFeedingLogs',
  'listWaitlist',
  'listCategories',
  'saveCategory',
  'deleteCategory',
  'reorderCategories',
  'setProductPinned',
  'listTrash',
  'restoreTrash',
  'purgeTrash',
  'applyProductCleanup',
  'getLabelSourceWorkspace',
  'registerIngredientLabelSource',
  'getLabelItemWorkspace',
  'searchLabelItemCandidates',
  'reviewLabelItemMatch',
  'getIngredientLabelReview',
  'approveIngredientLabelReview',
]);

export const MAX_NAME_LEN = 200;
export const MAX_TEXT_LEN = 2000;
export const MAX_ARRAY_LEN = 50;
export const MAX_INGREDIENT_LINKS = 200;
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const MAX_PAGE_SIZE = 100;

export function pick<T extends Record<string, unknown>>(
  src: T,
  keys: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (k in src && src[k] !== undefined) out[k] = src[k];
  return out;
}

export function requireText(value: unknown, label: string, max = MAX_NAME_LEN): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new ValidationError(`${label}은(는) 필수입니다.`);
  if (s.length > max) throw new ValidationError(`${label}이(가) 너무 깁니다. (최대 ${max}자)`);
  return s;
}

export function optionalText(value: unknown, label: string, max = MAX_TEXT_LEN): string | null {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (s.length > max) throw new ValidationError(`${label}이(가) 너무 깁니다. (최대 ${max}자)`);
  return s;
}

export function textArray(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError(`${label}은(는) 배열이어야 합니다.`);
  if (value.length > MAX_ARRAY_LEN) {
    throw new ValidationError(`${label} 항목이 너무 많습니다. (최대 ${MAX_ARRAY_LEN}개)`);
  }
  return value
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .map((v) => {
      if (v.length > MAX_NAME_LEN) throw new ValidationError(`${label} 항목이 너무 깁니다.`);
      return v;
    });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireUuid(value: unknown, label: string): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!UUID_RE.test(s)) throw new ValidationError(`${label} 형식이 올바르지 않습니다.`);
  return s;
}

export function optionalUuid(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  return requireUuid(value, label);
}

export function clampPageSize(value: unknown, fallback = 20): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), MAX_PAGE_SIZE);
}

export function clampPage(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

/** 토큰에서 관리자 아이디만 추출한다(감사 로그용). 비밀번호는 저장하지 않는다. */
export function actorFromToken(token: string): string {
  try {
    const decoded = atob(token);
    const id = decoded.split(':')[0]?.trim();
    return id && id.length <= 64 ? id : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** ilike 패턴 메타문자를 이스케이프해 사용자 입력이 패턴이 되지 않게 한다. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}

export function normalizeProductPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const product = pick(raw, PRODUCT_COLUMNS);
  product.name = requireText(product.name, '제품명');
  product.brand_name = requireText(product.brand_name, '브랜드');
  if ('catalog_source_note' in product) product.catalog_source_note = optionalText(product.catalog_source_note, '제품 안내', 2000);

  if (product.main_category !== undefined) {
    const mainCategory = requireText(product.main_category, '대분류', 40).replace(/\s+/g, ' ');
    product.main_category = mainCategory;
    const typeByCategory: Record<string, string> = { '사료': 'food', '간식': 'snack', '영양제': 'supplement' };
    if (typeByCategory[mainCategory]) product.product_type = typeByCategory[mainCategory];
  }
  if (product.sub_category !== undefined) product.sub_category = optionalText(product.sub_category, '소분류', 40)?.replace(/\s+/g, ' ') ?? null;
  if (product.product_type !== undefined && !['food', 'snack', 'supplement', 'custom'].includes(String(product.product_type))) {
    throw new ValidationError('제품 유형 값이 올바르지 않습니다.');
  }

  for (const key of ['min_price', 'kcal_per_100g', 'packaging_weight_g', 'sponsor_order', 'pinned_order']) {
    if (product[key] === undefined || product[key] === null || product[key] === '') continue;
    const value = Number(product[key]);
    if (!Number.isFinite(value) || value < 0) throw new ValidationError(`${key} 값이 올바르지 않습니다.`);
    product[key] = value;
  }

  if (product.target_pet_type && !['dog', 'cat', 'all'].includes(String(product.target_pet_type))) {
    throw new ValidationError('대상 반려동물 값이 올바르지 않습니다.');
  }
  if (product.target_pet_type === '') product.target_pet_type = null;
  if (product.verification_status === 'reviewed' || product.verification_status === 'verified') {
    if (!['dog','cat','all'].includes(String(product.target_pet_type))) throw new ValidationError('공개 검토를 완료하려면 공식 자료에서 대상 동물을 확인해 주세요.');
    if (productSpeciesConflict(String(product.name),product.target_pet_type)) throw new ValidationError('제품명과 대상 동물이 충돌합니다. 공식 제품 자료를 대조해 수정해 주세요.');
  }
  if (product.verification_status && !['pending', 'reviewed', 'verified'].includes(String(product.verification_status))) {
    throw new ValidationError('검수 상태 값이 올바르지 않습니다.');
  }
  if (product.is_visible !== undefined && typeof product.is_visible !== 'boolean') {
    throw new ValidationError('제품 노출 상태는 불리언이어야 합니다.');
  }
  if (product.is_pinned !== undefined && typeof product.is_pinned !== 'boolean') {
    throw new ValidationError('제품 상단 고정 상태는 불리언이어야 합니다.');
  }
  return product;
}

export const MAX_CATEGORY_REORDER = 100;

export interface CategoryPayload {
  name: string;
  hint: string | null;
  is_active: boolean;
  /** NULL 이면 메인 카테고리, 값이 있으면 그 카테고리의 서브 카테고리. */
  parent_id: string | null;
}

/**
 * 카테고리 이름은 products.main_category 의 텍스트와 그대로 대조되므로
 * 앞뒤 공백과 내부 연속 공백을 정리해 "사료 " 같은 값이 따로 생기지 않게 한다.
 */
export function normalizeCategoryPayload(raw: Record<string, unknown>): CategoryPayload {
  const name = requireText(raw.name, '카테고리 이름', 40).replace(/\s+/g, ' ');
  return {
    name,
    hint: optionalText(raw.hint, '카테고리 설명', 80),
    is_active: raw.isActive === undefined && raw.is_active === undefined
      ? true
      : Boolean(raw.isActive ?? raw.is_active),
    parent_id: optionalUuid(raw.parentId ?? raw.parent_id, '상위 카테고리 ID'),
  };
}

/** 순서 변경 요청의 id 배열 — 중복 없이 UUID 만 허용한다. */
export function normalizeCategoryOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new ValidationError('카테고리 순서 형식이 올바르지 않습니다.');
  if (raw.length === 0) throw new ValidationError('순서를 변경할 카테고리가 없습니다.');
  if (raw.length > MAX_CATEGORY_REORDER) {
    throw new ValidationError(`카테고리는 최대 ${MAX_CATEGORY_REORDER}개까지 정렬할 수 있습니다.`);
  }
  const seen = new Set<string>();
  return raw.map((value) => {
    const id = requireUuid(value, '카테고리 ID');
    if (seen.has(id)) throw new ValidationError('같은 카테고리가 순서에 중복으로 들어 있습니다.');
    seen.add(id);
    return id;
  });
}

/** 제품명 일괄 정리는 한 번에 이만큼까지만 받는다(요청 하나가 너무 길어지지 않게). */
export const MAX_PRODUCT_CLEANUP_ITEMS = 100;

export interface ProductCleanupItem {
  id: string;
  expected_name: string;
  expected_brand_name: string;
  name: string | null;
  brand_name: string | null;
}

/**
 * 제품명·브랜드 일괄 정리 payload.
 *
 * 값 자체는 관리자가 화면에서 보고 고른 결과이므로 여기서 다시 문구를 고치지
 * 않는다. 다만 빈 이름이나 잘못된 id 가 섞여 제품이 망가지는 것만 막는다.
 */
export function normalizeProductCleanupItems(raw: unknown): ProductCleanupItem[] {
  if (!Array.isArray(raw)) throw new ValidationError('정리할 제품 목록 형식이 올바르지 않습니다.');
  if (raw.length === 0) throw new ValidationError('정리할 제품이 없습니다.');
  if (raw.length > MAX_PRODUCT_CLEANUP_ITEMS) {
    throw new ValidationError(`한 번에 최대 ${MAX_PRODUCT_CLEANUP_ITEMS}개까지 정리할 수 있습니다.`);
  }

  const seen = new Set<string>();
  return raw.map((item) => {
    const row = (item ?? {}) as Record<string, unknown>;
    const allowed = new Set([
      'id', 'expectedName', 'expected_name', 'expectedBrandName', 'expected_brand_name',
      'name', 'brandName', 'brand_name',
    ]);
    const rejected = Object.keys(row).filter((key) => !allowed.has(key));
    if (rejected.length > 0) {
      throw new ValidationError(`제품 정리에 허용되지 않은 필드입니다: ${rejected.join(', ')}`);
    }
    const id = requireUuid(row.id, '제품 ID');
    if (seen.has(id)) throw new ValidationError('같은 제품이 목록에 중복으로 들어 있습니다.');
    seen.add(id);
    const hasName = Object.hasOwn(row, 'name');
    const hasBrand = Object.hasOwn(row, 'brandName') || Object.hasOwn(row, 'brand_name');
    if (!hasName && !hasBrand) throw new ValidationError('변경할 제품명 또는 브랜드가 필요합니다.');
    return {
      id,
      expected_name: requireText(row.expectedName ?? row.expected_name, '기존 제품명'),
      expected_brand_name: requireText(row.expectedBrandName ?? row.expected_brand_name, '기존 브랜드'),
      name: hasName ? requireText(row.name, '제품명') : null,
      brand_name: hasBrand ? requireText(row.brandName ?? row.brand_name, '브랜드') : null,
    };
  });
}

/** 보장성분은 모두 백분율이므로 0~100 범위의 유한한 숫자만 허용한다. */
export function normalizeNutritionPayload(raw: Record<string, unknown>): Record<string, number> {
  const picked = pick(raw, NUTRITION_COLUMNS);
  const normalized: Record<string, number> = {};
  for (const [key, rawValue] of Object.entries(picked)) {
    if (rawValue === null || rawValue === undefined || rawValue === '') continue;
    const value = Number(rawValue);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new ValidationError(`${key} 값은 0에서 100 사이의 숫자여야 합니다.`);
    }
    normalized[key] = value;
  }
  return normalized;
}

export function normalizeIngredientPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const ingredient = pick(raw, INGREDIENT_COLUMNS);

  ingredient.name_ko = requireText(ingredient.name_ko, '한글 성분명');
  if ('is_visible' in ingredient && typeof ingredient.is_visible !== 'boolean') throw new ValidationError('원료 노출 상태가 올바르지 않습니다.');
  ingredient.name_en = optionalText(ingredient.name_en, '영문 성분명', MAX_NAME_LEN);
  ingredient.description = optionalText(ingredient.description, '설명');
  ingredient.category = optionalText(ingredient.category, '성분 분류', MAX_NAME_LEN);
  // 구버전 관리자 화면이 새 영양 컬럼을 보내지 않아도 기존 값을 지우지 않는다.
  if ('nutrition_source' in ingredient) {
    ingredient.nutrition_source = optionalText(ingredient.nutrition_source, '영양정보 출처', MAX_NAME_LEN);
  }

  const risk = typeof ingredient.risk_level === 'string' ? ingredient.risk_level.trim() : 'safe';
  if (!RISK_LEVELS.has(risk)) throw new ValidationError('위험도 값이 올바르지 않습니다.');
  ingredient.risk_level = risk;

  for (const [key, label] of [
    ['aliases', '동의어'],
    ['nutrition_tags', '영양 태그'],
    ['caution_conditions', '주의 조건'],
    ['allergy_triggers', '알레르기 트리거'],
  ] as const) {
    if (key in ingredient) ingredient[key] = textArray(ingredient[key], label);
  }

  for (const key of [
    'moisture_pct',
    'crude_protein_pct',
    'crude_fat_pct',
    'crude_ash_pct',
    'crude_fiber_pct',
  ]) {
    if (!(key in ingredient)) continue;
    if (ingredient[key] === undefined || ingredient[key] === null || ingredient[key] === '') {
      ingredient[key] = null;
      continue;
    }
    const value = Number(ingredient[key]);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new ValidationError(`${key} 값은 0에서 100 사이의 숫자여야 합니다.`);
    }
    ingredient[key] = value;
  }

  return ingredient;
}

export interface ProductIngredientItem {
  ingredient_id: string;
  sort_order: number;
}

/** 원재료 연결 목록 정규화 — 중복 성분과 잘못된 id 를 여기서 막는다. */
export function normalizeProductIngredientItems(rawItems: unknown): ProductIngredientItem[] {
  if (!Array.isArray(rawItems)) throw new ValidationError('원재료 목록 형식이 올바르지 않습니다.');
  if (rawItems.length > MAX_INGREDIENT_LINKS) {
    throw new ValidationError(`원재료는 최대 ${MAX_INGREDIENT_LINKS}개까지 연결할 수 있습니다.`);
  }

  const seen = new Set<string>();
  return rawItems.map((item, index) => {
    const row = (item ?? {}) as Record<string, unknown>;
    const ingredientId = requireUuid(row.ingredient_id ?? row.ingredientId, '원재료 ID');
    if (seen.has(ingredientId)) throw new ValidationError('같은 원재료를 중복으로 연결할 수 없습니다.');
    seen.add(ingredientId);
    const order = Number(row.sort_order ?? row.sortOrder ?? index);
    return {
      ingredient_id: ingredientId,
      sort_order: Number.isFinite(order) ? Math.max(0, Math.floor(order)) : index,
    };
  });
}

/** 저장 가능한 설정만 남긴다. 허용되지 않은 키가 하나라도 있으면 전체를 거부한다. */
export function normalizeSettingsPayload(raw: unknown): [string, unknown][] {
  const settings = (raw ?? {}) as Record<string, unknown>;
  const entries = Object.entries(settings);
  if (entries.length === 0) throw new ValidationError('저장할 설정이 없습니다.');
  if (entries.length > SETTINGS_KEYS.size) throw new ValidationError('설정 항목이 너무 많습니다.');

  const rejected = entries.filter(([key]) => !SETTINGS_KEYS.has(key)).map(([key]) => key);
  if (rejected.length > 0) {
    throw new ValidationError(`허용되지 않은 설정 키입니다: ${rejected.join(', ')}`);
  }

  for (const [key, value] of entries) {
    if (JSON.stringify(value ?? null).length > 4000) {
      throw new ValidationError(`설정 값이 너무 큽니다: ${key}`);
    }

    if (key === 'service_notice') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new ValidationError('서비스 공지 형식이 올바르지 않습니다.');
      }
      const notice = value as Record<string, unknown>;
      if (typeof notice.enabled !== 'boolean' || typeof notice.message !== 'string') {
        throw new ValidationError('서비스 공지의 노출 여부와 문구를 확인해 주세요.');
      }
      if (notice.message.length > 300) {
        throw new ValidationError('서비스 공지는 300자 이내로 입력해 주세요.');
      }
      if (notice.enabled && notice.message.trim().length === 0) {
        throw new ValidationError('공지를 노출하려면 문구를 입력해 주세요.');
      }
    }
  }
  return entries;
}

// ── 이미지 검증 ─────────────────────────────────────────────────────────────

const IMAGE_SIGNATURES: { mime: string; ext: string; test: (b: Uint8Array) => boolean }[] = [
  {
    mime: 'image/jpeg',
    ext: 'jpg',
    test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: 'image/png',
    ext: 'png',
    test: (b) =>
      b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
      b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a,
  },
  {
    mime: 'image/webp',
    ext: 'webp',
    test: (b) =>
      b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
  },
];

/** 확장자·Content-Type 을 믿지 않고 매직 바이트로 실제 포맷을 판별한다. */
export function detectImage(bytes: Uint8Array): { mime: string; ext: string } {
  if (bytes.length < 12) throw new ValidationError('이미지 파일이 올바르지 않습니다.');
  const hit = IMAGE_SIGNATURES.find((sig) => sig.test(bytes));
  if (!hit) throw new ValidationError('JPG, PNG, WebP 이미지만 업로드할 수 있습니다.');
  return { mime: hit.mime, ext: hit.ext };
}

export function decodeBase64(input: unknown): Uint8Array {
  if (typeof input !== 'string' || !input) throw new ValidationError('이미지 데이터가 없습니다.');
  // data URL 접두사가 있으면 제거
  const raw = input.includes(',') ? input.slice(input.indexOf(',') + 1) : input;
  let binary: string;
  try {
    binary = atob(raw);
  } catch {
    throw new ValidationError('이미지 데이터를 읽을 수 없습니다.');
  }
  if (binary.length > MAX_IMAGE_BYTES) {
    throw new ValidationError(
      `이미지 용량이 너무 큽니다. (최대 ${Math.floor(MAX_IMAGE_BYTES / 1024 / 1024)}MB)`,
    );
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
