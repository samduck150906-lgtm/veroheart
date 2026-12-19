// 제품 표시명 정규화 단일 소스.
// 쿠팡 등 판매처 원문 제목에 붙는 광고·배송·수량 문구를 제거해 사람이 읽기 좋은
// 공식 제품명에 가깝게 정제한다. 단, 제품 구분에 필요한 정보(주원료·연령·기능·맛·
// 제형)는 보존하고 용량·판매 수량은 별도 메타에 표시한다. 원본 데이터는 보존한다.

interface NameSource {
  name?: string | null;
  /** 정제된 공식 제품명이 이미 있으면 최우선 사용 */
  displayName?: string | null;
  brand?: string | null;
  variantName?: string | null;
  netWeightText?: string | null;
  catalogSource?: string | null;
}

export interface ProductDisplayParts {
  brand: string;
  name: string;
  meta: string;
}

/** 통째로 제거할 광고/배송/판매 홍보 토큰 (공백 분리 기준, 소문자 비교) */
const PROMO_TOKENS = new Set([
  '무료배송', '로켓배송', '로켓와우', '오늘출발', '당일발송', '당일출고', '내일도착', '새벽배송',
  '정품', '공식', '공식판매', '본사직영', '최저가', '특가', '초특가', '할인', '세일', 'sale',
  '사은품', '증정', '무료', '쿠폰', '이벤트', '한정', '베스트', 'best', '인기', '추천', '신상',
  '단독', '단독특가', '대박', '강력추천', '핫딜', '득템', '가성비', '무배',
]);

/** 수량/묶음 패턴 (제품 구분과 무관한 판매 단위) */
const QUANTITY_RE = /^(?:\d+개|\d+개입|\d+매|\d+팩|\d+포|\d+입|묶음\d*|x\d+|\d+x)$/i;

/** 괄호류 안이 광고/배송 문구일 때 통째 제거 */
const PROMO_BRACKET_RE =
  /[[(【「{][^\])】」}]*(?:무료|로켓|배송|정품|공식|할인|특가|사은품|증정|쿠폰|택배|당일|오늘출발|이벤트|한정|최저가|환불\s*보장|순차\s*출고)[^\])】」}]*[\])】」}]/g;

// Some marketplace titles contain reversed brackets: ")당일발송(".
const REVERSED_PROMO_BRACKET_RE = /[\])](?:당일\s*(?:발송|출고)|무료\s*배송|오늘\s*출발)[[(]/g;

function removePromotions(value: string): string {
  return value.replace(REVERSED_PROMO_BRACKET_RE, ' ').replace(PROMO_BRACKET_RE, ' ')
    .split(/\s+/).filter((token) => token && !stripToken(token)).join(' ').trim();
}

/** Keep the original title intact; separate explicit package units for display. */
export function splitProductPackaging(value: string): { name: string; packaging: string[] } {
  const packaging: string[] = [];
  let name = value.replace(/\b\d+\s*[xX×*]\s*\d+(?:\.\d+)?\s*(?:kg|g|ml|l|oz|lb|㎏|㎖|그램|킬로그램|밀리리터|리터)(?=$|[\s,)(])/gi, match => {
    packaging.push(match.replace(/\s+/g, ''));
    return ' ';
  }).replace(/\b\d+(?:\.\d+)?\s*(?:kg|g|ml|l|oz|lb|㎏|㎖|그램|킬로그램|밀리리터|리터)(?=$|[\s,xX×*)(]|[가-힣]|\/(?=\s|$))(?:\/(?=\s|$))?/gi, match => {
    packaging.push(match.replace(/[\s/]+/g, ''));
    return ' ';
  }).replace(/(?:[xX×*]\s*|\b)\d+\s*(?:개입|입|개|정|캡슐|스틱|매|팩|포|봉|통|세트|ea|pcs|box)(?=$|[\s,)(·+xX×*])/gi, match => {
    packaging.push(match.replace(/\s+/g, ''));
    return ' ';
  });
  name = name.replace(/(?:\s+[xX×*]\s*|\(\s*[xX×*+·,\s]*\)|\[\s*\]|,\s*(?=,|$))/g, ' ')
    .replace(/\s{2,}/g, ' ').replace(/^[\s,·-]+|[\s,·-]+$/g, '').trim();
  return { name: name.length >= 2 ? name : value.trim(), packaging: [...new Set(packaging)] };
}

function stripToken(tokenRaw: string): boolean {
  const t = tokenRaw.trim();
  if (!t) return true;
  const low = t.toLowerCase();
  if (PROMO_TOKENS.has(low)) return true;
  if (QUANTITY_RE.test(low)) return true;
  return false;
}

/**
 * 표시용 제품명을 정제한다.
 * 우선순위: displayName → 정제한 name → 원본 name.
 * 정제 결과가 비면(과도 제거) 원본으로 안전 폴백한다.
 */
export function normalizeProductDisplayName(product: NameSource): string {
  const explicit = (product.displayName ?? '').trim();
  const raw = (product.name ?? '').trim();
  // Imported display names can still contain marketplace promotions.
  if (explicit) return splitProductPackaging(removePromotions(explicit) || removePromotions(raw) || raw).name;
  if (!raw) return '';

  // 1) 광고성 괄호 블록 제거
  let s = removePromotions(raw);

  // 2) 토큰 단위로 광고/수량 제거
  let tokens = s.split(/\s+/).filter((tok) => tok && !stripToken(tok));

  // 3) 선행 브랜드명 중복 제거 (브랜드는 별도 라인에 표시되므로)
  const brand = (product.brand ?? '').trim().toLowerCase();
  if (brand && tokens.length > 1 && tokens[0].toLowerCase() === brand) {
    tokens = tokens.slice(1);
  }

  s = tokens.join(' ').replace(/\s{2,}/g, ' ').replace(/^[\s,·-]+|[\s,·-]+$/g, '').trim();

  // 4) 과도 제거로 비었으면 원본 폴백
  return splitProductPackaging(s.length >= 2 ? s : raw).name;
}

/**
 * 브랜드 자리에 들어온 '수집 출처' 라벨.
 *
 * 대량 임포트가 판매처 이름을 brand_name 에 그대로 넣어서, 운영 DB 의 제품 458개가
 * 전부 '쿠팡검색'(438) 또는 '쿠팡상품'(20) 을 브랜드로 갖고 있다. 이건 브랜드가 아니라
 * 데이터를 어디서 가져왔는지를 뜻하는 내부 값이라 사용자에게 보여줄 것이 아니다.
 *
 * 진짜 브랜드는 긴 제품명 안에 섞여 있어 추출이 필요하다 — 그건 데이터 작업이고,
 * 여기서는 내부 라벨을 화면에 내보내지 않는 것까지만 한다.
 */
const SOURCE_LABEL_BRANDS = new Set([
  '쿠팡검색', '쿠팡상품', '쿠팡', 'coupang',
  '네이버쇼핑', '스마트스토어', '11번가', 'g마켓', '옥션', '롯데온', 'ssg',
  '쇼핑몰', '온라인몰', '수집', '크롤링',
  '강아지', '고양이', '반려동물', '영국1위', 'new',
]);

/**
 * 화면에 쓸 브랜드명. 수집 출처 라벨이면 빈 문자열을 돌려주고, 호출부는 브랜드 줄을 숨긴다.
 */
export function resolveBrandLabel(product: NameSource): string {
  const brand = (product.brand ?? '').trim();
  if (!brand) return '';
  return SOURCE_LABEL_BRANDS.has(brand.toLowerCase()) ? '' : brand;
}

/** 브랜드로 쓸 수 없는 수집 출처 라벨인지 — 브랜드 목록·자동완성에서 걸러낸다. */
export function isSourceLabelBrand(brand: string | null | undefined): boolean {
  const value = (brand ?? '').trim().toLowerCase();
  return value.length > 0 && SOURCE_LABEL_BRANDS.has(value);
}

/** 카드·목록·상세에서 공통으로 쓰는 공개 제품 식별 정보. */
export function getProductDisplayParts(product: NameSource): ProductDisplayParts {
  const extracted = [...splitProductPackaging(product.displayName || '').packaging,
    ...splitProductPackaging(product.name || '').packaging];
  const meta = [...new Set([product.variantName, product.netWeightText, ...extracted]
    .map((value) => (value ?? '').trim())
    .filter(Boolean))]
    .join(' · ');

  return {
    brand: resolveBrandLabel(product),
    name: normalizeProductDisplayName(product),
    meta,
  };
}

/** 카드 등에서 너무 긴 제목을 안전하게 자를 때 (CSS clamp 보조용, 말줄임 포함) */
export function truncateName(name: string, max = 60): string {
  const n = name.trim();
  return n.length <= max ? n : `${n.slice(0, max - 1).trimEnd()}…`;
}
