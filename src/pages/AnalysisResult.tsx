import { hasConfirmedIngredientSources } from '../utils/ingredientLabelCounts';
import { normalizeProductDisplayName } from '../utils/productDisplay';
import { useState, useMemo, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { PageMetadata as Helmet } from '../components/RouteMetadata';
import { PUBLIC_SCORES_ENABLED, SCORE_REVIEW_NOTICE } from '../analysis/scorePublicationPolicy';
import { hasRepresentativeNutrients, isMilkProduct, nutrientQualifier } from '../analysis/nutritionAssessmentScope';
import { AlertCircle, Check, Sparkles } from 'lucide-react';
import { useStore } from '../store/useStore';
import { generateAnalysisReport } from '../utils/analysis';
import type { CompatibilityGrade } from '../utils/score';
import { isRealPetProfile, resolveProductDisplayVerdict } from '../utils/displayVerdict';
import { analyzeFeed } from '../analysis/feedAnalysis';
import { analysisReadinessCopy, analysisReadinessNotice } from '../analysis/analysisReadiness';
import { describeIngredientAvailability } from '../utils/productDataCompleteness';
import { runScoringPipeline, type ScoringPipelineResult } from '../analysis/scoringPipeline';
import { evaluateDiseases, type ActiveDiseaseResult } from '../analysis/breedDiseaseEngine';
import { concernsToDiseaseIds, inferProductType } from '../analysis/adapter';
import { findIngredientByName } from '../analysis/ingredientDictionary';
import { classifyIngredientQuality } from '../analysis/ingredientQuality';
import { PURPOSE_STYLE } from '../analysis/nutrientClassification';
import type { IngredientCategory } from '../analysis/types';
import { isPhase2ObservationBuildEnabled } from '../lib/phase2ObservationFlag';
import BottomSheet from '../components/BottomSheet';
import StateView from '../components/StateView';
import { HealthConcernEvidence } from '../components/HealthConcernEvidence';
import { NutrientEvidenceDetails } from '../components/NutrientEvidenceDetails';
import { IngredientLabelList, IngredientLabelSummary } from '../components/IngredientLabelList';
import { MaterialCompositionDetails } from '../components/MaterialCompositionDetails';
import { assessIngredient } from '../analysis/ingredientAssessment';
import { buildHealthConcernPresentation } from '../health/concernPresentation';
import { buildAllergyDisplayState } from '../utils/allergyDisplay';
import { DEFAULT_USER_PET_PROFILE, type Ingredient, type Product } from '../types';

/* ── 등급·위험도 시각 토큰 (신호등) ───────────────────────── */
const RISK = {
  safe:    { color: 'var(--safe-strong)', bg: 'var(--safe-bg)', label: '안전' },
  caution: { color: 'var(--caution-strong)', bg: 'var(--caution-bg)', label: '주의' },
  danger:  { color: 'var(--danger-strong)', bg: 'var(--danger-bg)', label: '위험' },
} as const;

/* ── 원료 품질 등급 색상 (성분 사전 기반, 궁합 점수와 별개) ─────────── */
const RAW_GRADE_COLOR: Record<string, string> = {
  'A+': 'var(--grade-a)', A: 'var(--grade-a)', 'B+': 'var(--safe)', B: 'var(--safe)', C: 'var(--grade-c)', 주의: 'var(--danger-strong)',
};

/* ── 성분 사전 카테고리 → 한국어 라벨 ─────────────────────────────── */
const CATEGORY_LABEL: Record<IngredientCategory, string> = {
  animal_protein: '동물성 단백질',
  processed_protein: '가공 단백질',
  animal_fat: '동물성 지방',
  carbohydrate: '탄수화물',
  legume: '콩류',
  vegetable: '채소',
  fruit: '과일',
  oil: '오일·지방',
  additive: '첨가물',
  preservative: '보존료',
  vitamin_mineral: '비타민·미네랄',
  probiotic: '유산균',
  sweetener: '감미료',
  unknown: '기타',
};

/* ── 점수 링 (3초 판정 히어로) ───────────────────────────── */
/**
 * 분석 리포트 헤더 — 잉크 패널 위 등급 링과 A~F 스케일.
 * (디자인 핸드오프 Analysis 스크린)
 */
function ReportHero({
  score,
  grade,
  productName,
  headline,
  scopeLabel,
}: {
  score: number;
  grade: CompatibilityGrade;
  productName: string;
  headline: string;
  scopeLabel: string;
}) {
  const r = 50;
  const circumference = 2 * Math.PI * r; // ≈314 — 프로토타입 stroke-dasharray와 동일
  const offset = circumference - (Math.max(0, Math.min(100, score)) / 100) * circumference;

  return (
    <div className="vr-bleed" style={{ background: 'var(--vr-inverse)', padding: '24px 16px 28px', color: 'var(--vr-on-inverse)' }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: '#FFDD00', letterSpacing: '.05em' }}>분석 리포트</div>
      <div style={{ fontSize: 12.5, lineHeight: 1.5 }}>{scopeLabel} 등급 · 종합 영양 적합성 보장 아님</div>
      <div style={{ fontSize: 19, fontWeight: 800, letterSpacing: '-.03em', marginTop: 5, lineHeight: 1.3 }}>{productName}</div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 20, marginTop: 20 }}>
        <div style={{ position: 'relative', width: 118, height: 118, flexShrink: 0 }}>
          <svg width="118" height="118" viewBox="0 0 118 118" style={{ transform: 'rotate(-90deg)' }}>
            <circle cx="59" cy="59" r={r} fill="none" stroke="#2C2C24" strokeWidth="11" />
            <circle
              cx="59" cy="59" r={r} fill="none" stroke="#FFDD00" strokeWidth="11" strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={offset}
              style={{ animation: `vRing 1.1s cubic-bezier(.2,.8,.2,1)` }}
            />
          </svg>
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
            <span style={{ fontSize: 46, fontWeight: 800, letterSpacing: '-.06em', lineHeight: 1 }}>{grade}</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--vr-on-inverse-sub)' }}>{score}점</span>
          </div>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 800, letterSpacing: '-.03em', lineHeight: 1.4 }}>{headline}</div>
          <div style={{ display: 'flex', gap: 5, marginTop: 12 }}>
            {(['A', 'B', 'C', 'D', 'F'] as const).map((g) => (
              <div
                key={g}
                style={{
                  flex: 1, textAlign: 'center', padding: '5px 0', borderRadius: 7,
                  fontSize: 11.5, fontWeight: 800,
                  color: g === grade ? '#15150F' : '#77776B',
                  background: g === grade ? '#FFDD00' : '#2C2C24',
                }}
              >
                {g}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── 신호등 3줄 요약 ─────────────────────────────────────── */
function TrafficLightSummary({ safe, caution, danger }: { safe: number; caution: number; danger: number }) {
  const items = [
    { key: 'safe', n: safe, ...RISK.safe },
    { key: 'caution', n: caution, ...RISK.caution },
    { key: 'danger', n: danger, ...RISK.danger },
  ];
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      {items.map((it, i) => (
        <div
          key={it.key}
          style={{
            flex: 1, background: it.bg, borderRadius: 16, padding: '14px 10px', textAlign: 'center',
            animation: `veroFadeUp 0.4s ${0.06 * i}s both`,
          }}
        >
          <div style={{ fontSize: 24, fontWeight: 900, color: it.color, letterSpacing: '-0.02em' }}>{it.n}</div>
          <div style={{ fontSize: 12, fontWeight: 700, color: it.color, marginTop: 2 }}>{it.label} 성분</div>
        </div>
      ))}
    </div>
  );
}

/* ── 영양 도넛 (완전한 라벨 수치와 차감 계산만 표시) ─────────── */
function NutritionDonut({ n }: { n: { protein: number; fat: number; carbs: number; others: number } }) {
  const segs = [
    { label: '단백질', value: n.protein, color: '#15B36B' },
    { label: '지방', value: n.fat, color: '#F59E0B' },
    { label: '가용무질소물(NFE·추정)', value: n.carbs, color: '#3182F6' },
    { label: '기타', value: n.others, color: '#CBD2DA' },
  ];
  const total = segs.reduce((a, s) => a + s.value, 0) || 1;
  const R = 54, C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
      <svg width="132" height="132" viewBox="0 0 132 132" style={{ flexShrink: 0 }}>
        <g transform="rotate(-90 66 66)">
          {segs.map((s) => {
            const frac = s.value / total;
            const dash = frac * C;
            const el = (
              <circle
                key={s.label} cx="66" cy="66" r={R} fill="none" stroke={s.color} strokeWidth="18"
                strokeDasharray={`${dash} ${C - dash}`} strokeDashoffset={-acc}
              />
            );
            acc += dash;
            return el;
          })}
        </g>
      </svg>
      <div style={{ flex: 1, display: 'grid', gap: 8 }}>
        {segs.map((s) => (
          <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 10, height: 10, borderRadius: 3, background: s.color, flexShrink: 0 }} />
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-dark)', flex: 1 }}>{s.label}</span>
            <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--text-dark)' }}>{s.value}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const TABS = ['종합', '영양소', '전성분'] as const;
type Tab = (typeof TABS)[number];

export default function AnalysisResult() {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, products, selectedProduct, isLoggedIn, fetchProductDetail, isLoadingProducts, productDetailError } = useStore();

  const [activeTab, setActiveTab] = useState<Tab>('종합');
  const [selectedIng, setSelectedIng] = useState<Ingredient | null>(null);

  const queryId = new URLSearchParams(location.search).get('productId');
  const stateId = typeof location.state?.productId === 'string' ? location.state.productId : undefined;
  const [initialSelectionId] = useState(() => selectedProduct?.id);
  const productId = queryId || stateId || initialSelectionId;
  const product = useMemo<Product | undefined>(() => {
    if (!productId) return undefined;
    if (selectedProduct?.id === productId) return selectedProduct;
    return products.find((item) => item.id === productId);
  }, [productId, products, selectedProduct]);

  useEffect(() => {
    if (!productId || queryId === productId) return;
    const params = new URLSearchParams(location.search);
    params.set('productId', productId);
    navigate({ pathname: location.pathname, search: params.toString() }, { replace: true });
  }, [location.pathname, location.search, navigate, productId, queryId]);

  useEffect(() => {
    const selected = useStore.getState().selectedProduct;
    // Public receipts are snapshots, not permanent approval tokens: re-read on analysis entry.
    if (productId && (selected?.id !== productId || selected.detailedEvidenceLoaded === false || selected.ingredientLabelEvidence?.lookup)) void fetchProductDetail(productId);
  }, [fetchProductDetail, productId]);

  const hasPetProfile = isLoggedIn && isRealPetProfile(profile);

  const ingredients = product?.ingredients ?? [];
  const safeIngredients = ingredients.filter((i) => i.riskLevel === 'safe');
  const cautionIngredients = ingredients.filter((i) => i.riskLevel === 'caution');
  const dangerIngredients = ingredients.filter((i) => i.riskLevel === 'danger');

  const display = useMemo(
    () => product ? resolveProductDisplayVerdict(product, hasPetProfile ? profile : DEFAULT_USER_PET_PROFILE) : null,
    [product, profile, hasPetProfile],
  );
  const canShowScore = display?.canShowScore === true;
  const breakdown = display && hasPetProfile ? display.breakdown : null;
  // An unavailable analysis is not evidence of an empty ingredient list.
  // Reuse the detail page's loaded/registered-evidence distinction without
  // promoting stored analysis readiness or changing score eligibility.
  const readinessStatus = display?.analysisReadiness.status ?? 'unavailable';
  const sourceComplete = Boolean(product && readinessStatus !== 'blocked' && hasConfirmedIngredientSources(product));
  const readinessText = sourceComplete ? '전체 표시 원료 확인 완료' : product && (readinessStatus === 'unavailable' ||
    (readinessStatus === 'ready' && product.ingredientDataLoaded === false))
    ? describeIngredientAvailability(product).detail
    : display ? analysisReadinessNotice(display.analysisReadiness) : analysisReadinessCopy(readinessStatus);
  const feedAnalysis = useMemo(() => product ? analyzeFeed(product, profile) : null, [product, profile]);
  const report = useMemo(
    () => product && hasPetProfile ? generateAnalysisReport(product, profile) : null,
    [product, profile, hasPetProfile],
  );
  const concernPresentation = useMemo(
    () => {
      if (!breakdown) return null;
      const result = buildHealthConcernPresentation(breakdown.healthConcernPolicy);
      return canShowScore ? result : { ...result, items: result.items.filter(i =>
        ['contradiction_caution', 'legacy_review'].includes(i.state)) };
    },
    [breakdown, canShowScore],
  );
  const allergyDisplay = useMemo(
    () => breakdown
      ? buildAllergyDisplayState(breakdown, profile.name || '우리 아이', {
          hasIngredientData: ingredients.length + (product?.unknownIngredientTerms?.length ?? 0) > 0,
          hasAllergyProfile: hasPetProfile,
          analysisStatus: sourceComplete ? 'ready' : display?.analysisReadiness.status,
          unknownIngredientTerms: product?.unknownIngredientTerms,
        })
      : null,
    [breakdown, profile.name, ingredients.length, hasPetProfile, display, product, sourceComplete],
  );

  // ── Phase 2 별칭 관찰(기본 OFF) ──
  // 플래그가 꺼져 있으면 여기서 아무 일도 일어나지 않는다(네트워크 호출 0건).
  // 켜져 있어도 매칭 결과를 기록만 하며, 위 점수·등급·판정에는 관여하지 않는다.
  useEffect(() => {
    if (!isPhase2ObservationBuildEnabled()) return;
    if (!product || ingredients.length === 0) return;
    let cancelled = false;
    import('../lib/phase2Observation').then(({ observeIngredientLabels }) => {
      if (cancelled) return;
      observeIngredientLabels(
        ingredients.map((ing) => ing.nameKo).filter(Boolean),
        { productId: product.id },
      );
    });
    return () => {
      cancelled = true;
    };
    // 성분 목록의 내용이 같으면 다시 관찰하지 않는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id, ingredients.length]);

  // ── 잠들어 있던 성분 품질·기능성·안전 엔진을 결과 화면에 연결 ──
  const pipeline = useMemo<ScoringPipelineResult | null>(
    () => product && inferProductType(product) === 'complete_food' ? runScoringPipeline(product) : null,
    [product],
  );

  // ── 우리 아이 건강 고민 → 질환별 NRC 정량 규칙 평가 ──
  const diseaseResults = useMemo<ActiveDiseaseResult[]>(() => {
    if (!product || inferProductType(product) !== 'complete_food' || !hasPetProfile || !feedAnalysis?.macros) return [];
    const ids = concernsToDiseaseIds(profile.healthConcerns);
    const results = ids.length ? evaluateDiseases(ids, product) : [];
    return canShowScore ? results : results.filter(r => r.failCount > 0).map(r => ({
      ...r, passCount: 0, ruleChecks: r.ruleChecks.filter(rc => rc.status === 'fail'), supplementGaps: [],
    }));
  }, [product, profile.healthConcerns, hasPetProfile, feedAnalysis?.macros, canShowScore]);

  const capped = Boolean(breakdown && (breakdown.allergyHits.length > 0 || breakdown.dangerCount > 0));

  // ── 좋은 점 / 주의 사항 (엔진 하이라이트 + 파생값, 중복 제거) ──
  const positives = useMemo(() => {
    if (!canShowScore) return [];
    const base = [
      safeIngredients.length > 5 ? `등록 정보상 일반 성분 ${safeIngredients.length}가지 확인` : null,
      ingredients.length > 0 && cautionIngredients.length === 0 && dangerIngredients.length === 0 ? '현재 등록된 원료에서 주의·위험 항목은 확인되지 않았습니다' : null,
      allergyDisplay?.level === 'none' ? allergyDisplay.summaryText : null,
    ].filter(Boolean) as string[];
    const fromReport = (report?.highlights ?? []).filter((h) => h.type === 'positive').map((h) => h.text);
    return Array.from(new Set([...base, ...fromReport]));
  }, [safeIngredients.length, cautionIngredients.length, dangerIngredients.length, ingredients.length, allergyDisplay, report, canShowScore]);

  const cautions = useMemo(() => {
    const base = [
      breakdown?.speciesMismatch ? '다른 동물 종류 전용 제품입니다.' : null,
      cautionIngredients.length > 0 ? `${PUBLIC_SCORES_ENABLED ? '주의 성분' : '함량·용도 확인이 필요한 원료 표기'} ${cautionIngredients.length}가지: ${cautionIngredients.map((i) => i.nameKo).slice(0, 3).join(', ')}` : null,
      dangerIngredients.length > 0 ? `위험 성분 ${dangerIngredients.length}가지: ${dangerIngredients.map((i) => i.nameKo).slice(0, 2).join(', ')}` : null,
      breakdown && breakdown.allergyHits.length > 0 ? `알레르기 의심: ${breakdown.allergyHits.join(', ')}` : null,
      allergyDisplay?.level === 'caution' || allergyDisplay?.level === 'unknown' ? allergyDisplay.summaryText : null,
      pipeline?.hasDCMRisk ? `상위 원료의 콩류(${pipeline.dcmLegumes.join(', ')})와 확장성 심근병증(DCM)의 연관성이 논의되고 있습니다` : null,
      pipeline?.hasProteinInflation ? `식물성 단백(${pipeline.inflationDetails.join(', ')})이 단백질 수치를 실제보다 높여 보이게 할 수 있습니다` : null,
    ].filter(Boolean) as string[];
    const fromReport = (report?.highlights ?? []).filter((h) => h.type !== 'positive' && h.text !== readinessText).map((h) => h.text);
    return Array.from(new Set([...base, ...fromReport]));
  }, [cautionIngredients, dangerIngredients, breakdown, allergyDisplay, report, pipeline, readinessText]);

  const representativePanel = Boolean(product && product.category === 'food' && !isMilkProduct(product) && hasRepresentativeNutrients(product, ['crude_protein', 'crude_fat', 'crude_fiber', 'crude_ash', 'moisture']));
  const nutrition = representativePanel && feedAnalysis?.macros ? {
    protein: feedAnalysis.macros.protein,
    fat: feedAnalysis.macros.fat,
    carbs: feedAnalysis.macros.carb,
    others: Math.round((feedAnalysis.macros.fiber + feedAnalysis.macros.ash + feedAnalysis.macros.moisture) * 10) / 10,
  } : null;
  const reportedNutrients = useMemo(() => {
    const ga = product?.guaranteedAnalysis;
    if (!ga) return [];
    const fields = [['crudeProtein', '조단백질'], ['crudeFat', '조지방'], ['crudeFiber', '조섬유'], ['crudeAsh', '조회분'], ['moisture', '수분'], ['calcium', '칼슘'], ['phosphorus', '인']] as const;
    return fields.flatMap(([key, label]) => {
      const raw = ga[key];
      const value = Number(raw);
      const codes = {crudeProtein:'crude_protein',crudeFat:'crude_fat',crudeFiber:'crude_fiber',crudeAsh:'crude_ash',moisture:'moisture',calcium:'calcium',phosphorus:'phosphorus'};
      const qualifier = product ? nutrientQualifier(product, codes[key], value) : undefined;
      const prefix = qualifier === 'minimum' ? '≥' : qualifier === 'maximum' ? '≤' : qualifier === 'typical' ? '약 ' : '';
      return raw !== null && raw !== undefined && String(raw).trim() !== '' && Number.isFinite(value) && value >= 0 && value <= 100 ? [{ label, value: `${prefix}${value}` }] : [];
    });
  }, [product]);

  const lifeStage = product?.targetLifeStage?.length ? product.targetLifeStage.join(', ') : '등록된 연령 정보 없음';

  const recommendTargets = useMemo(() => {
    const t: string[] = [];
    if (product?.targetPetType === 'cat') t.push('고양이 보호자');
    else if (product?.targetPetType === 'dog') t.push('강아지 보호자');
    if (product?.targetLifeStage?.length) t.push(`${lifeStage} 반려동물`);
    if (product?.healthConcerns?.length) t.push(`${product.healthConcerns.slice(0, 2).join('·')} 관련 태그 등록`);
    return t.length ? t : ['등록된 대상 정보가 없습니다'];
  }, [product, lifeStage]);

  const notRecommendTargets = useMemo(() => {
    const t: string[] = [];
    if (breakdown && breakdown.allergyHits.length > 0) t.push(`${breakdown.allergyHits.join(', ')} 알레르기가 있는 경우`);
    if (dangerIngredients.length > 0) t.push('민감성·기저질환이 있어 위험 성분을 피해야 하는 경우');
    return t.length ? t : ['현재 등록 정보에서 별도 회피 대상은 확인되지 않았습니다'];
  }, [breakdown, dangerIngredients.length]);


  if (!product) {
    if (productId && isLoadingProducts) return <StateView variant="loading" title="제품 정보를 불러오고 있습니다" />;
    if (productId && productDetailError) return <StateView variant="error" title="제품 조회에 실패했습니다" description={productDetailError} />;
    return (
      <StateView
        variant="empty"
        title="분석할 제품이 없습니다"
        description="상품을 선택하면 성분 분석 결과를 볼 수 있습니다."
        action={{ label: '상품 탐색하기', onClick: () => navigate('/search') }}
      />
    );
  }

  return (
    <div style={{ padding: '0 0 120px' }}>
      <Helmet>
        <title>{`${normalizeProductDisplayName(product)} 성분 분석 결과 | 베로로`}</title>
        <meta name="description" content={canShowScore && display ? `${normalizeProductDisplayName(product)} 성분 분석 결과 — ${display.grade}등급` : `${normalizeProductDisplayName(product)} — ${readinessText}`} />
      </Helmet>

      <style>{`@keyframes veroFadeUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }`}</style>

      {canShowScore && display ? (
        <ReportHero score={display.score} grade={display.grade} productName={normalizeProductDisplayName(product)} headline={report?.summary || feedAnalysis?.summary || display.nutrition.detail} scopeLabel={display.nutrition.scopeLabel} />
      ) : (
        <section role="status" style={{ background: 'var(--secondary)', padding: 24, borderRadius: 16 }}>
          <h1 style={{ fontSize: 20 }}>{normalizeProductDisplayName(product)}</h1>
          <p>{readinessText}</p>
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>{PUBLIC_SCORES_ENABLED ? '현재 원료 정보로는 종합 점수·등급과 건강 적합성을 판정할 수 없습니다.' : SCORE_REVIEW_NOTICE}</p>
        </section>
      )}

      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '16px 0 12px' }}>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--vr-sub)' }}>{product.brand}</span>
        <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--vr-faint)' }}>{lifeStage}</span>
      </div>

      {!hasPetProfile && canShowScore && (
        <button
          type="button"
          onClick={() => navigate('/profile')}
          style={{ width: '100%', textAlign: 'left', background: 'rgba(254,229,0,0.14)', border: '1px solid rgba(229,206,0,0.35)', borderRadius: 16, padding: 14, marginBottom: 4, cursor: 'pointer', display: 'flex', gap: 10, alignItems: 'center' }}
        >
          <Sparkles size={18} color="var(--primary-dark)" style={{ flexShrink: 0 }} />
          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-dark)', lineHeight: 1.5 }}>
            우리 아이 프로필을 등록하면 알레르기·건강 고민까지 반영한 <b>맞춤 점수</b>를 볼 수 있습니다.
          </span>
        </button>
      )}

      {/* Hard-cap / allergy banner */}
      {capped && breakdown && (
        <div style={{
          display: 'flex', gap: 12, alignItems: 'flex-start', padding: 16, borderRadius: 16, marginBottom: 4,
          background: breakdown.allergyHits.length > 0 ? RISK.danger.bg : RISK.caution.bg,
          border: `1px solid ${breakdown.allergyHits.length > 0 ? 'var(--danger-line)' : 'var(--caution-line)'}`,
        }}>
          <AlertCircle size={20} color={breakdown.allergyHits.length > 0 ? RISK.danger.color : RISK.caution.color} style={{ flexShrink: 0, marginTop: 1 }} />
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: breakdown.allergyHits.length > 0 ? 'var(--danger-strong)' : 'var(--caution-strong)', marginBottom: 4 }}>
              {breakdown.allergyHits.length > 0
                ? `${breakdown.allergyHits.join(', ')}이(가) 들어 있습니다`
                : `주의가 필요한 성분 ${breakdown.dangerCount}개 포함`}
            </div>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: breakdown.allergyHits.length > 0 ? 'var(--danger-strong)' : 'var(--caution-strong)', opacity: 0.85, lineHeight: 1.5 }}>
              {breakdown.allergyHits.length > 0
                ? `${profile.name}는 이 성분을 피하는 것이 좋습니다. 급여 전 수의사와 상담해 주세요.`
                : '장기 급여 시 주의가 필요합니다. 수의사와 상담을 권장합니다.'}
            </div>
          </div>
        </div>
      )}

      {/* Traffic-light summary */}
      {canShowScore && <div style={{ margin: '12px 0 4px' }}>
        <TrafficLightSummary safe={safeIngredients.length} caution={cautionIngredients.length} danger={dangerIngredients.length} />
      </div>}

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, background: 'var(--secondary)', borderRadius: 14, padding: 4, margin: '16px 0' }}>
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setActiveTab(t)}
            style={{
              flex: 1, padding: '9px 0', borderRadius: 10, border: 'none', cursor: 'pointer',
              fontSize: 13.5, fontWeight: 800,
              background: activeTab === t ? 'var(--surface-elevated)' : 'transparent',
              color: activeTab === t ? 'var(--text-dark)' : 'var(--text-muted)',
              boxShadow: activeTab === t ? '0 1px 4px rgba(0,0,0,0.06)' : 'none',
              transition: 'all 0.15s ease',
            }}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Tab: 종합 */}
      {activeTab === '종합' && (
        <div style={{ display: 'grid', gap: 16 }}>
          {canShowScore && report?.summary && (
            <div style={{ background: 'var(--surface-elevated)', border: '1px solid rgba(28,25,23,0.06)', borderRadius: 16, padding: 16, fontSize: 14, fontWeight: 700, color: 'var(--text-dark)', lineHeight: 1.6 }}>
              {report.summary}
            </div>
          )}
          {canShowScore && pipeline && <IngredientEvidenceCard pipeline={pipeline} />}
          {diseaseResults.length > 0 && <DiseaseFitCard results={diseaseResults} petName={profile.name} />}
          <HealthConcernEvidence presentation={concernPresentation} />
          {canShowScore && <InfoBlock title="좋은 점" color={RISK.safe.color} items={positives} empty="특별히 강조할 좋은 점을 찾지 못했습니다." />}
          <InfoBlock title="주의 사항" color={RISK.caution.color} items={cautions} empty={readinessStatus === 'ready' ? '등록 정보에서 별도 주의 항목은 확인되지 않았습니다. 제품 안전성을 보장하지 않습니다.' : '아직 확인하지 못한 원료가 있어 주의 항목을 모두 안내할 수 없습니다.'} />
          {canShowScore && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <TargetCard title="등록 대상" tone="good" items={recommendTargets} />
            <TargetCard title="확인 필요" tone="bad" items={notRecommendTargets} />
          </div>}
        </div>
      )}

      {/* Tab: 영양소 — 실제 라벨 수치와 충분한 수치가 있을 때의 계산만 표시 */}
      {activeTab === '영양소' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ background: 'var(--surface-elevated)', border: '1px solid rgba(28,25,23,0.06)', borderRadius: 16, padding: 18 }}>
            <h2 style={{ fontSize: 14, fontWeight: 800, margin: '0 0 14px' }}>영양 구성</h2>
            {nutrition ? <>
              <NutritionDonut n={nutrition} />
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>NFE는 100에서 조단백질·조지방·조섬유·조회분·수분을 뺀 차감 추정치입니다. 전분 실측값이나 식이섬유를 포함한 총 탄수화물과 구분합니다.</p>
            </> : reportedNutrients.length > 0 ? <>
              <dl style={{ display: 'grid', gap: 8 }}>{reportedNutrients.map(({ label, value }) => <div key={label} style={{ display: 'flex', justifyContent: 'space-between' }}><dt>{label}</dt><dd>{value}%</dd></div>)}</dl>
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>등록된 수치와 보장조건을 표시했습니다. 단위·유형·출처를 확인해 주세요. 동일 기준의 대표 분석값이 확인되지 않아 전체 영양 구성·NFE·열량 추정을 표시하지 않습니다.</p>
            </> : <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>영양 수치가 등록되지 않았습니다.</p>}
            <NutrientEvidenceDetails evidence={product.nutrientEvidence} />
          </div>
          {feedAnalysis?.calories && (feedAnalysis.calories.measured || representativePanel) && <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--secondary)', borderRadius: 16, padding: 18 }}>
            <div style={{ fontSize: 32, fontWeight: 900 }}>{Math.round(feedAnalysis.calories.per100g * 10) / 10}</div>
            <div>
              <div style={{ fontSize: 14, fontWeight: 800 }}>kcal / 100g</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{feedAnalysis.calories.measured ? '라벨에 표시된 열량입니다' : '동일 기준의 대표 분석값으로 계산한 추정 열량입니다'}</div>
            </div>
          </div>}
          {feedAnalysis?.feedingBlockedReason && <p role="status" style={{ color: 'var(--caution-strong)', lineHeight: 1.6 }}>{feedAnalysis.feedingBlockedReason}</p>}
          {feedAnalysis?.caP.note && <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', background: RISK.caution.bg, borderRadius: 16, padding: 14 }}>
            <AlertCircle size={18} color={RISK.caution.color} style={{ flexShrink: 0, marginTop: 1 }} />
            <span style={{ fontSize: 12.5, color: 'var(--caution-strong)', lineHeight: 1.5 }}>{feedAnalysis.caP.note}</span>
          </div>}
        </div>
      )}

      {/* Tab: 전성분 */}
      {activeTab === '전성분' && (
        <div style={{ background: 'var(--surface-elevated)', border: '1px solid rgba(28,25,23,0.06)', borderRadius: 16, padding: 16 }}>
          <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 12 }}>성분을 누르면 상세 정보를 볼 수 있습니다</div>
          <IngredientLabelSummary product={product} />
          <div style={{ display: 'grid', gap: 8 }}>
            {ingredients.length === 0 && !product.unknownIngredientTerms?.length && (
              <div style={{ fontSize: 13, color: 'var(--text-muted)', textAlign: 'center', padding: '24px 0' }}>등록된 성분 정보가 없습니다.</div>
            )}
            <IngredientLabelList product={product} profile={hasPetProfile ? profile : null} onOpen={setSelectedIng} />
          </div>
        </div>
      )}

      {/* Medical disclaimer */}
      <p style={{ fontSize: 11, color: 'var(--text-light)', lineHeight: 1.5, margin: '20px 4px 0', fontWeight: 600 }}>
        본 분석은 참고용 정보이며 수의학적 진단을 대체하지 않습니다. 건강 이상이 의심되면 반드시 수의사와 상담해 주세요.
      </p>

      {/* Sticky bottom bar */}
      <div style={{
        position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(96px + env(safe-area-inset-bottom, 0px))',
        width: 'calc(100% - 32px)', maxWidth: 448, display: 'flex', gap: 10, zIndex: 40,
      }}>
        <button
          type="button"
          onClick={() => navigate('/search')}
          style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '15px 0', borderRadius: 16, border: '1px solid rgba(28,25,23,0.1)', background: 'rgba(255,255,255,0.96)', backdropFilter: 'blur(10px)', color: 'var(--text-dark)', fontSize: 14, fontWeight: 800, cursor: 'pointer', boxShadow: 'var(--shadow-md)' }}
        >
          <Check size={17} /> 다른 제품 찾아보기
        </button>
        <button
          type="button"
          onClick={() => product && navigate(`/product/${product.id}`)}
          style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '15px 0', borderRadius: 16, border: 'none', background: 'var(--primary)', color: 'var(--text-dark)', fontSize: 14, fontWeight: 900, cursor: 'pointer', boxShadow: 'var(--shadow-md)' }}
        >
          <Sparkles size={17} /> 상세 성분 분석
        </button>
      </div>

      {/* Ingredient detail sheet — 성분 사전 근거·설명·분류 */}
      <BottomSheet isOpen={Boolean(selectedIng)} onClose={() => setSelectedIng(null)} title={selectedIng?.nameKo ?? '성분 정보'}>
        {selectedIng && <IngredientDetail ing={selectedIng} allowVerdict={canShowScore} profile={hasPetProfile ? profile : null} />}
      </BottomSheet>
    </div>
  );
}

/* ── 재사용 소블록 ───────────────────────────────────────── */
function InfoBlock({ title, color, items, empty }: { title: string; color: string; items: string[]; empty: string }) {
  return (
    <div style={{ background: 'var(--surface-elevated)', border: '1px solid rgba(28,25,23,0.06)', borderRadius: 16, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <span style={{ width: 8, height: 8, borderRadius: 999, background: color }} />
        <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--text-dark)' }}>{title}</span>
      </div>
      {items.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--text-light)', fontWeight: 600 }}>{empty}</div>
      ) : (
        <ul style={{ listStyle: 'none', display: 'grid', gap: 8 }}>
          {items.map((t, i) => (
            <li key={i} style={{ display: 'flex', gap: 8, fontSize: 13.5, fontWeight: 600, color: 'var(--text-dark)', lineHeight: 1.5 }}>
              <span style={{ color, flexShrink: 0, fontWeight: 900 }}>·</span>
              <span>{t}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TargetCard({ title, tone, items }: { title: string; tone: 'good' | 'bad'; items: string[] }) {
  const color = tone === 'good' ? RISK.safe.color : RISK.danger.color;
  const bg = tone === 'good' ? RISK.safe.bg : RISK.danger.bg;
  return (
    <div style={{ background: bg, borderRadius: 16, padding: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 800, color, marginBottom: 8 }}>{title}</div>
      <ul style={{ listStyle: 'none', display: 'grid', gap: 6 }}>
        {items.map((t, i) => (
          <li key={i} style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-dark)', lineHeight: 1.45 }}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

/* ── 원료 품질 근거 카드 (성분 사전 기반 · 궁합 점수와 별개) ────────── */
export function IngredientEvidenceCard({ pipeline }: { pipeline: ScoringPipelineResult }) {
  const gradeColor = RAW_GRADE_COLOR[pipeline.rawMaterialGrade] ?? '#8B95A1';
  const hasStrengths = pipeline.strengths.length > 0;
  const hasFunctional = pipeline.functionalIngredients.length > 0;
  return (
    <div style={{ background: 'var(--surface-elevated)', border: '1px solid rgba(28,25,23,0.06)', borderRadius: 16, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <Sparkles size={16} color="var(--text-muted)" />
        <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--text-dark)' }}>원료 품질 근거</span>
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--text-light)', fontWeight: 600, lineHeight: 1.5, marginBottom: 14 }}>
        위 궁합 점수와 별개로, 원료 자체의 품질을 성분 사전 기준으로 평가했습니다.
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: hasStrengths || hasFunctional ? 14 : 0 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 44, height: 44, padding: '0 12px', borderRadius: 12, background: gradeColor, color: '#fff', fontSize: 18, fontWeight: 900, flexShrink: 0 }}>
          {pipeline.rawMaterialGrade}
        </span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text-dark)' }}>원료 품질 {pipeline.rawMaterialGrade}등급</div>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginTop: 2 }}>
            품질 지표 {pipeline.ingredientScoreDisplay} · 기준 {pipeline.rawMaterialCriteriaScore}/6 충족
          </div>
        </div>
      </div>

      {hasStrengths && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: hasFunctional ? 14 : 0 }}>
          {pipeline.strengths.map((s) => (
            <span key={s} style={{ fontSize: 12, fontWeight: 700, color: RISK.safe.color, background: RISK.safe.bg, borderRadius: 999, padding: '5px 11px' }}>✓ {s}</span>
          ))}
        </div>
      )}

      {hasFunctional && (
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--text-muted)', marginBottom: 8 }}>기능성 성분</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {pipeline.functionalIngredients.map((fi) => {
              const st = PURPOSE_STYLE[fi.purposes[0]];
              return (
                <span
                  key={fi.name}
                  title={fi.purposes.join(', ')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 700, color: st.text, background: st.bg, border: `1px solid ${st.border}`, borderRadius: 999, padding: '5px 10px' }}
                >
                  <span aria-hidden>{st.emoji}</span>{fi.name}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── 질환별 맞춤 분석 (프로필 건강 고민 × NRC 정량 규칙) ─────────────── */
const RULE_STATUS = {
  pass: { color: 'var(--safe-strong)', bg: 'var(--safe-bg)', label: '충족' },
  fail: { color: 'var(--danger-strong)', bg: 'var(--danger-bg)', label: '기준 밖' },
  unknown: { color: 'var(--text-sub)', bg: 'var(--surface-alt)', label: '정보 없음' },
} as const;

function diseaseTone(r: ActiveDiseaseResult) {
  if (r.failCount > 0) return { color: 'var(--caution-strong)', bg: 'var(--caution-bg)', label: '주의 필요' };
  if (r.passCount > 0) return { color: 'var(--safe-strong)', bg: 'var(--safe-bg)', label: '잘 맞습니다' };
  return { color: 'var(--text-sub)', bg: 'var(--surface-alt)', label: '정보 부족' };
}

export function DiseaseFitCard({ results, petName }: { results: ActiveDiseaseResult[]; petName: string }) {
  const name = petName && petName !== '우리 아이' ? petName : '우리 아이';
  return (
    <div style={{ background: 'var(--surface-elevated)', border: '1px solid rgba(28,25,23,0.06)', borderRadius: 16, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <span aria-hidden style={{ fontSize: 16 }}>🩺</span>
        <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--text-dark)' }}>{name} 건강 고민 맞춤 분석</span>
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--text-light)', fontWeight: 600, lineHeight: 1.5, marginBottom: 14 }}>
        NRC 영양 가이드라인을 참고해 등록한 건강 고민별 주의할 점을 확인했습니다. 참고용이며 수의 진단을 대체하지 않습니다.
      </div>
      <div style={{ display: 'grid', gap: 12 }}>
        {results.map((r) => <DiseaseRow key={r.disease.id} r={r} />)}
      </div>
    </div>
  );
}

function DiseaseRow({ r }: { r: ActiveDiseaseResult }) {
  const tone = diseaseTone(r);
  const { disease, ruleChecks, supplementGaps } = r;
  const hasBody = ruleChecks.length > 0 || supplementGaps.length > 0 || Boolean(disease.clinicalNote);
  return (
    <div style={{ background: 'var(--secondary)', borderRadius: 14, padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: hasBody ? 10 : 0 }}>
        <span aria-hidden style={{ fontSize: 16 }}>{disease.emoji}</span>
        <span style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--text-dark)', flex: 1 }}>{disease.name}</span>
        <span style={{ fontSize: 11, fontWeight: 800, color: tone.color, background: tone.bg, borderRadius: 999, padding: '4px 10px' }}>{tone.label}</span>
      </div>

      {ruleChecks.length > 0 ? (
        <div style={{ display: 'grid', gap: 7 }}>
          {ruleChecks.map((rc, i) => {
            const st = RULE_STATUS[rc.status];
            return (
              <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: 999, background: st.color, flexShrink: 0, marginTop: 5 }} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-dark)' }}>{rc.rule.displayName}</span>
                    <span style={{ fontSize: 10.5, fontWeight: 800, color: st.color, background: st.bg, borderRadius: 999, padding: '2px 8px' }}>{st.label}</span>
                  </div>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', lineHeight: 1.45, marginTop: 2 }}>{rc.message}</div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', lineHeight: 1.5 }}>
          정량 기준 대신 아래 권장 성분으로 관리를 안내합니다.
        </div>
      )}

      {supplementGaps.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', marginBottom: 6 }}>이런 성분이 더 있으면 도움이 됩니다</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {supplementGaps.map((s) => (
              <span key={s} style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-dark)', background: 'var(--surface-elevated)', border: '1px solid var(--line)', borderRadius: 999, padding: '4px 10px' }}>{s}</span>
            ))}
          </div>
        </div>
      )}

      {disease.clinicalNote && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 10 }}>
          <AlertCircle size={14} color={RISK.caution.color} style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', lineHeight: 1.45 }}>{disease.clinicalNote}</span>
        </div>
      )}
    </div>
  );
}

/* ── 성분 상세 — 사전 설명·분류·품질등급·출처 근거 ─────────────────── */
export function IngredientDetail({ ing, allowVerdict = true, profile }: { ing: Ingredient; allowVerdict?: boolean; profile?: import('../types').UserPetProfile | null }) {
  const dict = findIngredientByName(ing.nameKo);
  const quality = classifyIngredientQuality(ing.nameKo, dict);
  const assessment = assessIngredient(ing,profile);
  const r = assessment.kind === 'allergy' || assessment.kind === 'danger' ? RISK.danger
    : assessment.kind === 'caution' ? RISK.caution : RISK.safe;
  const desc = ing.purpose || dict?.explanation || '원료의 구체적인 성분·용도 정보가 아직 등록되지 않았습니다.';
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {(allowVerdict || assessment.kind !== 'general') && <span style={{ fontSize: 12, fontWeight: 800, color: r.color, background: r.bg, borderRadius: 999, padding: '5px 12px' }}>{assessment.label}</span>}
        {allowVerdict && dict && <span style={{ fontSize: 12, fontWeight: 800, color: quality.color, background: 'var(--secondary)', borderRadius: 999, padding: '5px 12px' }}>{quality.label}</span>}
        {ing.nameEn && <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-muted)' }}>{ing.nameEn}</span>}
      </div>
      <SheetBlock title="설명">{desc}</SheetBlock>
      <SheetBlock title="급여 시 확인">{assessment.message}</SheetBlock>
      <MaterialCompositionDetails name={ing.nameKo} edges={ing.materialComposition} references={ing.nutrientReference} />
      {ing.purpose && <SheetBlock title="역할">{ing.purpose}</SheetBlock>}
      {dict && <SheetBlock title="분류">{CATEGORY_LABEL[dict.category]}</SheetBlock>}
      <div style={{ fontSize: 11, color: 'var(--text-light)', fontWeight: 600, lineHeight: 1.5 }}>
        분류·설명은 베로로 성분 사전(수의·영양 가이드라인 기반) 기준이며 참고용입니다.
      </div>
    </div>
  );
}

function SheetBlock({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--text-muted)', marginBottom: 4 }}>{title}</div>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-dark)', lineHeight: 1.6 }}>{children}</div>
    </div>
  );
}
