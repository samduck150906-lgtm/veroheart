/**
 * 베로로 — 사료성분 분석 엔진 (규칙 기반 · AI 미사용)
 *
 * 입력: 제품(보장성분 + 원재료 목록) + 반려동물 프로필
 * 처리: 라벨 실측치(보장성분)와 원재료명 키워드를 결정형(deterministic) 규칙으로 판정
 *   1) 영양 계산(건물기준 환산 · Modified Atwater 열량 · AAFCO 최소기준 · Ca:P)
 *   2) 원료 품질 판정(제1원료 동물성 여부 · 충전제/부산물/합성첨가물/기능성 원료)
 *   3) 위 신호를 가중합해 0~100 사료 품질 점수 + 등급 산출
 *   4) 사람이 읽는 좋은 점/주의할 점 문장 생성(템플릿, 생성형 AI 아님)
 *   5) 실제 열량 기반 1일 권장 급여량 계산
 *
 * 모든 함수는 순수(pure)하며 외부 호출/랜덤/시간에 의존하지 않는다.
 */
import type { Product, UserPetProfile } from '../types';
import { hasSupportedPetWeight } from '../utils/petWeight';
import { adultDietScope, hasRepresentativeNutrients } from './nutritionAssessmentScope';
import { inferProductType } from './adapter';
import { allergyCautionMatches, allergyIngredientNames } from './allergyFamilyMatcher';
import type { GuaranteedAnalysis } from './types';
import { getNutritionPresentation, getNutritionReadiness, isObservedPercent } from './nutritionReadiness';
import {
  productAnalysisReadiness,
  analysisReadinessNotice,
  type AnalysisReadiness,
} from './analysisReadiness';
import {
  toDryMatter,
  toPercent,
  calculateCalories,
  validateAAFCO,
  checkCalciumPhosphorusRatio,
} from './nutrition';

export type FeedGrade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
export type FeedProductType = 'complete' | 'treat' | 'supplement';

export interface FeedMacros {
  /** as-fed 기준 % */
  protein: number;
  fat: number;
  fiber: number;
  ash: number;
  moisture: number;
  /** 추정 탄수화물(NFE) = 100 - 나머지 */
  carb: number;
}

export interface FeedIngredientQuality {
  total: number;
  firstIngredient: string | null;
  firstIsAnimalProtein: boolean;
  animalProteins: string[];
  fillers: string[];
  byProducts: string[];
  artificial: string[];
  functional: string[];
  safeCount: number;
  cautionCount: number;
  dangerCount: number;
  allergyHits: string[];
}

export interface FeedAnalysis {
  species: 'dog' | 'cat';
  productType: FeedProductType;
  analysisReadiness: AnalysisReadiness;
  hasNutritionData: boolean;
  /** as-fed 기준 % */
  macros: FeedMacros | null;
  /** 건물기준 매크로(%) — 제품 간 비교용 */
  macrosDMB: { protein: number; fat: number; fiber: number | null; carb: number | null } | null;
  calories: { per100g: number; perKg: number; distribution: { protein: number; fat: number; carb: number } | null; measured: boolean } | null;
  aafco: { evaluated: boolean; passed: boolean; details: string[]; label: string };
  caP: { ratio: number | null; note: string | null };
  ingredientQuality: FeedIngredientQuality;
  score: number;
  grade: FeedGrade;
  summary: string;
  positives: string[];
  cautions: string[];
  /** 1일 권장 급여량(g) — 체중 + 열량 있을 때만 */
  feeding: { gramsPerDay: number; kcalPer100g: number; measured: boolean; derKcal: number } | null;
  feedingBlockedReason: string | null;
  disclaimer: string;
}

const DISCLAIMER =
  '등록된 원료명과 영양 수치의 참고 정보입니다. 제조사 분석값과 포장의 보장조건은 다를 수 있으므로 단위·유형·출처를 확인해 주세요. 수의학적 진단을 대체하지 않습니다.';

/* ── 원재료명 키워드 사전 (정규화 후 부분일치) ────────────────── */
const ANIMAL_PROTEIN = [
  '닭', '계육', '오리', '칠면조', '소고기', '쇠고기', '우육', '양고기', '램', '돼지', '돈육',
  '연어', '참치', '명태', '북어', '황태', '대구', '청어', '고등어', '정어리', '멸치', '가다랑어',
  '새우', '게살', '꽃게', '조개', '홍합', '계란', '난백', '난황', '달걀', '생선', '어류', '캥거루', '사슴',
  '토끼', '메추리', '오리고기', '연어살', 'chicken', 'beef', 'duck', 'turkey', 'lamb', 'pork',
  'salmon', 'tuna', 'fish', 'egg', 'herring', 'mackerel', 'sardine', 'venison', 'rabbit', 'quail',
];
const BY_PRODUCT = ['부산물', '부산분', '4d', 'byproduct', 'by-product', '가금부산', '동물성부산'];
const FILLER = [
  '옥수수', '콘글루텐', '옥수수글루텐', '밀', '소맥', '밀글루텐', '대두', '콩', '글루텐', '쌀겨',
  '밀기울', '설탕', '액상과당', '시럽', 'corn', 'wheat', 'soy', 'gluten', 'sugar', 'syrup',
];
const ARTIFICIAL = [
  'bha', 'bht', '에톡시퀸', 'ethoxyquin', '합성', '인공', '적색', '황색', '청색', '녹색',
  '타르색소', '아질산나트륨', '아질산염', '소르빈산', '프로필렌글리콜', '이산화티타늄', 'msg',
  '아황산', '화학보존료', '합성보존료', '합성착색료', '합성향료', 'propyleneglycol', 'sodiumnitrite',
];
const FUNCTIONAL = [
  '유산균', '프로바이오틱', '프리바이오틱', '오메가', '생선오일', '연어오일', '어유', '정제어유', '글루코사민',
  '콘드로이틴', 'msm', '타우린', '크랜베리', '블루베리', '프락토올리고당', '유카', '루테인', '비오틴',
  '뮤신', '초유', 'probiotic', 'prebiotic', 'omega', 'glucosamine', 'chondroitin', 'taurine',
  'cranberry', 'blueberry', 'yucca', 'lutein', 'biotin',
  // 영문 오메가/어유 라벨 누락 보강 (norm 이 공백을 제거하므로 'fish oil'→'fishoil').
  // 3글자 이하 축약어(dha/epa 등)는 substring 오탐 위험이 있어 넣지 않는다.
  'fish oil', 'salmon oil', 'krill oil', 'menhaden oil',
];

/** 공백·괄호·대소문자 차이를 흡수한 매칭용 정규화 */
function norm(s: string): string {
  return (s || '').toLowerCase().replace(/[\s()[\]·,./-]/g, '');
}
function hitsAny(haystack: string, needles: string[]): boolean {
  const h = norm(haystack);
  return needles.some((n) => h.includes(norm(n)));
}

function detectProductType(product: Product): FeedProductType {
  const type = inferProductType(product);
  return type === 'complete_food' || type === 'unknown' ? 'complete' : type;
}

function gradeFromScore(score: number): FeedGrade {
  if (score >= 90) return 'A+';
  if (score >= 82) return 'A';
  if (score >= 70) return 'B';
  if (score >= 58) return 'C';
  if (score >= 45) return 'D';
  return 'F';
}

/** RER→DER 배수 (생애주기/중성화 미상 가정, 보수적 평균값) */
function derFactor(profile: UserPetProfile): number {
  if (profile.age <= 1) return 2.5; // 성장기(퍼피·키튼)
  if (profile.age >= 8) return 1.4; // 노령
  return 1.6; // 성체 유지(평균)
}

export function analyzeFeed(product: Product, profile: UserPetProfile): FeedAnalysis {
  const petSpecies = profile.species === 'Cat' ? 'cat' : 'dog';
  const species: 'dog' | 'cat' = product.targetPetType === 'cat' || product.targetPetType === 'dog' ? product.targetPetType : petSpecies;
  const speciesMismatch = product.targetPetType === 'cat' || product.targetPetType === 'dog'
    ? product.targetPetType !== petSpecies : false;
  const productType = detectProductType(product);
  const growthOrReproduction = product.targetLifeStage?.some(stage => /puppy|kitten|growth|reproduction|all_life|퍼피|키튼|자견|자묘|임신|수유|올스테이지/i.test(stage)) ?? false;
  const ingredients = product.ingredients ?? [];
  const analysisReadiness = productAnalysisReadiness(product);

  // ── 1) 영양 계산 (보장성분 실측치가 있을 때만) ──
  const ga: GuaranteedAnalysis | undefined = product.guaranteedAnalysis;
  const nutritionPresentation = getNutritionPresentation(ga, product.nutrientEvidence);
  const hasNutritionData = Boolean(
    ga && [ga.crudeProtein, ga.crudeFat].some(isObservedPercent),
  );

  let macros: FeedMacros | null = null;
  let macrosDMB: FeedAnalysis['macrosDMB'] = null;
  const labelKcal = Number(product.caloriesPer100g);
  const measuredKcal = Number.isFinite(labelKcal) && labelKcal > 0;
  let calories: FeedAnalysis['calories'] = measuredKcal
    ? { per100g: labelKcal, perKg: labelKcal * 10, distribution: null, measured: true }
    : null;
  let aafco: FeedAnalysis['aafco'] = { evaluated: false, passed: false, details: [], label: species === 'cat' ? '고양이 성묘 유지' : '강아지 성견 유지' };
  let caP: FeedAnalysis['caP'] = { ratio: null, note: null };

  if (hasNutritionData && ga) {
    // 보장성분은 문자열·null·범위 밖 값이 섞여 들어올 수 있어 숫자로 정리한 뒤 쓴다.
    const protein = toPercent(ga.crudeProtein);
    const fat = toPercent(ga.crudeFat);
    const fiber = toPercent(ga.crudeFiber);
    const ash = toPercent(ga.crudeAsh);
    const moisture = toPercent(ga.moisture);
    const carb = Math.max(0, Math.round((100 - protein - fat - fiber - ash - moisture) * 10) / 10);
    const { canEstimateEnergy, canEvaluateProteinFat } = getNutritionReadiness(ga);
    macros = canEstimateEnergy ? { protein, fat, fiber, ash, moisture, carb } : null;

    macrosDMB = canEvaluateProteinFat ? {
      protein: Math.round((toDryMatter(protein, moisture) ?? 0) * 10) / 10,
      fat: Math.round((toDryMatter(fat, moisture) ?? 0) * 10) / 10,
      fiber: isObservedPercent(ga.crudeFiber) ? Math.round((toDryMatter(fiber, moisture) ?? 0) * 10) / 10 : null,
      carb: canEstimateEnergy ? Math.round((toDryMatter(carb, moisture) ?? 0) * 10) / 10 : null,
    } : null;

    const calc = calculateCalories(ga);
    // 라벨 열량도 문자열로 들어올 수 있다 — 유한한 양수일 때만 실측치로 인정한다.
    calories = measuredKcal || calc ? {
      per100g: measuredKcal ? labelKcal : calc!.kcalPer100g,
      perKg: measuredKcal ? Math.round(labelKcal * 10) : calc!.kcalPerKg,
      distribution: calc ? { protein: calc.distribution.protein, fat: calc.distribution.fat, carb: calc.distribution.carbs } : null,
      measured: measuredKcal,
    } : null;

    if (productType === 'complete' && canEvaluateProteinFat && !growthOrReproduction && adultDietScope(product)
        && hasRepresentativeNutrients(product, ['crude_protein', 'crude_fat', 'moisture'])) {
      const res = validateAAFCO(ga, species);
      aafco = { evaluated: true, passed: res.passed, details: res.details, label: aafco.label };
    }

    const calciumPct = toPercent(ga.calcium);
    const phosphorusPct = toPercent(ga.phosphorus);
    caP = {
      ratio: calciumPct > 0 && phosphorusPct > 0 ? calciumPct / phosphorusPct : null,
      note: adultDietScope(product) && hasRepresentativeNutrients(product, ['calcium', 'phosphorus']) ? checkCalciumPhosphorusRatio(ga) : null,
    };
  }

  // ── 2) 원료 품질 판정 ──
  const names = ingredients.map((i) => `${i.nameKo} ${i.nameEn ?? ''} ${i.rawLabelText ?? ''}`);
  const isAnimal = (n: string) => hitsAny(n, ANIMAL_PROTEIN) && !hitsAny(n, BY_PRODUCT)
    && !/(지방|기름|유지|oil|fat)/.test(norm(n));
  const animalProteins = ingredients.filter((_, i) => isAnimal(names[i])).map((i) => i.nameKo);
  const fillers = ingredients.filter((_, i) => hitsAny(names[i], FILLER)).map((i) => i.nameKo);
  const byProducts = ingredients.filter((_, i) => hitsAny(names[i], BY_PRODUCT)).map((i) => i.nameKo);
  const artificial = ingredients.filter((_, i) => hitsAny(names[i], ARTIFICIAL)).map((i) => i.nameKo);
  const functional = ingredients.filter((_, i) => hitsAny(names[i], FUNCTIONAL)).map((i) => i.nameKo);

  const allergyHits = Array.from(
    new Set(profile.allergies.flatMap((allergy) => allergyIngredientNames(ingredients, allergy))),
  );
  const allergyCautions = allergyCautionMatches(ingredients, profile.allergies);

  const iq: FeedIngredientQuality = {
    total: ingredients.length,
    firstIngredient: product.firstIngredientResolved === false ? null : ingredients[0]?.nameKo ?? null,
    firstIsAnimalProtein: product.firstIngredientResolved !== false && ingredients.length > 0 && isAnimal(names[0]),
    animalProteins,
    fillers: Array.from(new Set(fillers)),
    byProducts: Array.from(new Set(byProducts)),
    artificial: Array.from(new Set(artificial)),
    functional: Array.from(new Set(functional)),
    safeCount: ingredients.filter((i) => i.riskLevel === 'safe').length,
    cautionCount: ingredients.filter((i) => i.riskLevel === 'caution').length,
    dangerCount: ingredients.filter((i) => i.riskLevel === 'danger').length,
    allergyHits,
  };

  // ── 3) 사료 품질 점수 (객관 지표 · 프로필 무관) ──
  let score = 55;
  if (iq.firstIsAnimalProtein) score += 14;
  else if (iq.animalProteins.length > 0) score += 5;
  if (iq.animalProteins.length >= 2) score += 5;
  score += Math.min(8, iq.functional.length * 3);
  score -= Math.min(12, iq.fillers.length * 4);
  if (iq.byProducts.length > 0) score -= 10;
  score -= Math.min(14, iq.artificial.length * 7);
  score -= Math.min(20, iq.dangerCount * 8);
  score -= Math.min(12, iq.cautionCount * 3);

  if (hasNutritionData && macrosDMB) {
    if (aafco.evaluated) score += aafco.passed ? 10 : -12;
    const pMin = species === 'cat' ? 26 : 18;
    const pHigh = species === 'cat' ? 40 : 28;
    const pMid = species === 'cat' ? 32 : 22;
    if (macrosDMB.protein >= pHigh) score += 6;
    else if (macrosDMB.protein >= pMid) score += 3;
    else if (macrosDMB.protein < pMin && !aafco.evaluated) score -= 6;
    if (macros && macros.carb >= 55) score -= 6;
    else if (macros && macros.carb >= 45) score -= 3;
    if (caP.note) score -= 5;
  }

  // 간식/영양제는 완전사료 기준(AAFCO/탄수화물)을 적용하지 않으므로 소폭 상향 보정
  if (productType !== 'complete') score = Math.max(score, 50);

  score = Math.max(0, Math.min(100, Math.round(score)));
  const grade = gradeFromScore(score);

  // ── 4) 좋은 점 / 주의할 점 (규칙 기반 문장) ──
  const positives: string[] = [];
  const cautions: string[] = [];

  if (iq.firstIsAnimalProtein && iq.firstIngredient) positives.push(`제1원료가 동물성 단백질(${iq.firstIngredient})입니다`);
  if (iq.animalProteins.length >= 2) positives.push(`동물성 단백질 원료 ${iq.animalProteins.length}종 확인`);
  if (iq.functional.length > 0) positives.push(`기능성 원료 포함: ${iq.functional.slice(0, 3).join(', ')}`);
  if (hasNutritionData && aafco.evaluated && aafco.passed) positives.push('성체 유지의 단백질·지방 참고 기준 이상입니다. 전체 영양 충족 판정은 아닙니다');
  if (analysisReadiness.status === 'ready' && iq.dangerCount === 0 && iq.cautionCount === 0 && iq.artificial.length === 0) positives.push('위험·주의·합성첨가물 성분이 확인되지 않았습니다');
  if (macrosDMB && macrosDMB.protein >= (species === 'cat' ? 32 : 22)) positives.push(`건물기준 조단백질 ${macrosDMB.protein}%로 단백질이 풍부합니다`);

  if (allergyHits.length > 0) cautions.push(`${profile.name}의 회피 성분이 들어 있습니다: ${allergyHits.join(', ')}`);
  else if (allergyCautions.length > 0) cautions.push(`${profile.name}의 알레르기와 관련된 원료가 있어 급여 전 확인이 필요합니다`);
  if (iq.dangerCount > 0) cautions.push(`위험 등급 성분 ${iq.dangerCount}개 포함`);
  if (iq.artificial.length > 0) cautions.push(`합성 첨가물 의심 원료: ${iq.artificial.slice(0, 3).join(', ')}`);
  if (iq.byProducts.length > 0) cautions.push(`부산물 원료 포함: ${iq.byProducts.slice(0, 2).join(', ')}`);
  if (iq.fillers.length >= 2) cautions.push(`곡물·충전제 계열 원료 다수: ${iq.fillers.slice(0, 3).join(', ')}`);
  if (hasNutritionData && aafco.evaluated && !aafco.passed) cautions.push(...aafco.details);
  if (caP.note) cautions.push(caP.note);
  if (macros && macros.carb >= 55) cautions.push(`추정 탄수화물이 ${Math.round(macros.carb)}%로 다소 높습니다`);
  const readinessMessage = analysisReadiness.status === 'unavailable' && iq.total > 0
    && !analysisReadiness.reasonCodes.some(code => code.startsWith('label_'))
    ? '전성분은 등록되어 있지만 원료별 분석 정보가 아직 준비되지 않았습니다'
    : analysisReadinessNotice(analysisReadiness);
  if (iq.total === 0 && !product.unknownIngredientTerms?.length) cautions.push('전성분이 아직 등록되지 않아 원료 품질은 평가하지 못했습니다');
  else if (analysisReadiness.status !== 'ready') cautions.push(readinessMessage);
  if (nutritionPresentation.limited) cautions.push(nutritionPresentation.notice);

  // ── 요약(한 줄) ──
  const primarySummary = (() => {
    // 데이터 부족을 "미포함"으로 단정하지 않는다. 원재료·보장성분이 모두 없으면
    // grade 기반 부정 문장("주의가 필요한 성분…") 대신 정보 부족을 명시한다.
    if (iq.total === 0 && !hasNutritionData && !nutritionPresentation.hasLabelEvidence && !product.unknownIngredientTerms?.length) return '원재료·영양 정보가 부족해 아직 정확히 평가하기 어렵습니다.';
    if (allergyHits.length > 0) return `${profile.name}가 피해야 할 성분이 있어 급여 전 확인이 필요합니다.`;
    if (allergyCautions.length > 0) return `${profile.name}의 알레르기와 관련된 원료가 있어 급여 전 확인이 필요합니다.`;
    if (iq.dangerCount > 0) return `위험 등급 성분 ${iq.dangerCount}개가 확인돼 급여 전 확인이 필요합니다.`;
    if (iq.cautionCount > 0) return `주의 등급 성분 ${iq.cautionCount}개가 확인돼 성분표 확인이 필요합니다.`;
    if (product.requiresVeterinaryGuidance) return '수의사 상담이 필요한 제품입니다. 처방과 급여량은 담당 수의사의 안내를 따라 주세요.';
    if (aafco.evaluated && !aafco.passed) return aafco.details.join(' ');
    if (caP.note) return caP.note;
    if (analysisReadiness.status !== 'ready') return readinessMessage.endsWith('.') ? readinessMessage : `${readinessMessage}.`;
    if (nutritionPresentation.limited) return nutritionPresentation.notice;
    if (grade === 'A+' || grade === 'A') return '등록된 원료·기초 영양 지표 기준으로 점수가 높은 편입니다.';
    if (grade === 'B') return '등록된 원료·기초 영양 지표와 주의 항목을 함께 참고해 주세요.';
    if (grade === 'C') return '나쁘지 않지만 확인할 점이 몇 가지 있습니다.';
    return '등록된 원료·기초 영양 지표에서 확인할 항목이 있습니다.';
  })();
  const summary = nutritionPresentation.limited && !primarySummary.includes(nutritionPresentation.notice)
    ? `${primarySummary} ${nutritionPresentation.notice}` : primarySummary;

  // ── 5) 1일 권장 급여량 (실제 열량 기반) ──
  let feeding: FeedAnalysis['feeding'] = null;
  // 몸무게는 프로필 입력값이라 문자열·0·비정상 값이 들어올 수 있다. 유한한 양수일
  // 때만 계산하고, 결과가 유한하지 않으면 급여량을 내보내지 않는다(화면 NaN 방지).
  const weightKg = Number(profile.weightKg);
  const feedingBlockedReason = speciesMismatch ? '반려동물의 종과 제품의 급여 대상이 달라 맞춤 급여량을 제공하지 않습니다.'
    : allergyHits.length > 0 ? '회피해야 할 알레르기 원료가 있어 맞춤 급여량을 제공하지 않습니다. 해당 제품의 급여를 피하고 수의사와 상담해 주세요.'
    : iq.dangerCount > 0 ? '위험 등급 원료가 있어 맞춤 급여량을 제공하지 않습니다. 급여 전 수의사와 확인해 주세요.'
    : profile.weightKg != null && !hasSupportedPetWeight(profile.species, profile.weightKg) ? '저장된 몸무게의 단위와 수치를 확인해 주세요. 확인 전에는 급여량을 계산하지 않습니다.' : null;
  if (hasSupportedPetWeight(profile.species, profile.weightKg) && !feedingBlockedReason && adultDietScope(product) && analysisReadiness.status === 'ready' && productType === 'complete' && !product.requiresVeterinaryGuidance
      && calories && (calories.measured || hasRepresentativeNutrients(product, ['crude_protein', 'crude_fat', 'crude_fiber', 'crude_ash', 'moisture']))
      && Number.isFinite(calories.per100g) && calories.per100g > 0) {
    const measured = calories.measured;
    const kcalPer100g = calories.per100g;
    const rer = 70 * Math.pow(weightKg, 0.75);
    const der = rer * derFactor(profile);
    const grams = Math.round((der / kcalPer100g) * 100);
    if (Number.isFinite(grams) && grams > 0) {
      feeding = { gramsPerDay: grams, kcalPer100g: Math.round(kcalPer100g), measured, derKcal: Math.round(der) };
    }
  }

  return {
    species,
    productType,
    analysisReadiness,
    hasNutritionData,
    macros,
    macrosDMB,
    calories,
    aafco,
    caP,
    ingredientQuality: iq,
    score,
    grade,
    summary,
    positives,
    cautions,
    feeding,
    feedingBlockedReason,
    disclaimer: DISCLAIMER,
  };
}
