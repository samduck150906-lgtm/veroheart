import { Capacitor } from '@capacitor/core';
import { ingredientDisplayName } from '../utils/ingredientDisplay';
import { ingredientCompatibility, ingredientCompatibilityText } from '../utils/ingredientCompatibility';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getPublicOrigin, publicUrl } from '../lib/publicUrls';
import { adultDietScope, isMilkProduct } from '../analysis/nutritionAssessmentScope';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronUp,
  Shield,
  ShieldCheck,
  AlertTriangle,
  Ban,
  Check,
  Flame,
  Globe,
  Dog,
  Cat,
  Calendar,
  Layers,
  Star,
  Trash2,
  MessageSquare,
  Share2,
} from 'lucide-react';
import { PageMetadata as Helmet } from '../components/RouteMetadata';
import { useStore } from '../store/useStore';
import { DEFAULT_USER_PET_PROFILE, type Ingredient } from '../types';
import PetCompatibilityPrompt from '../components/PetCompatibilityPrompt';
import { SCORE_REVIEW_NOTICE } from '../analysis/scorePublicationPolicy';
import FeedingLogForm from '../components/diary/FeedingLogForm';
import { productTypeToFeedingType } from '../components/diary/feedingConstants';
import { generateAnalysisReport } from '../utils/analysis';
import BottomSheet from '../components/BottomSheet';
import ShareLink from '../components/ShareLink';
import { useShareLink } from '../hooks/useShareLink';
import { MaterialCompositionDetails } from '../components/MaterialCompositionDetails';
import { NutrientEvidenceDetails } from '../components/NutrientEvidenceDetails';
import { IngredientLabelList, IngredientLabelSummary } from '../components/IngredientLabelList';
import { ingredientLabelCounts, hasConfirmedIngredientSources } from '../utils/ingredientLabelCounts';
import { TossCard } from '../components/TossUI';
import { getReviews, createReview, deleteReview } from '../lib/supabase';
import { notify } from '../store/useNotification';
import { buildProductConclusion } from '../utils/productConclusion';
import { buildAllergyDisplayState } from '../utils/allergyDisplay';
import { isAllergyIngredient } from '../utils/score';
import { assessIngredient } from '../analysis/ingredientAssessment';
import { isRealPetProfile, resolveProductDisplayVerdict } from '../utils/displayVerdict';
import { getAppScrollEl, getAppScrollTop, scrollAppToTop } from '../utils/scroll';
import { analyzeFeed } from '../analysis/feedAnalysis';
import FeedAnalysisCard from '../components/FeedAnalysisCard';
import {
  GlanceGrid,
  FitForPetCard,
  StickyCtaBar,
  StickyScoreBar,
  VerdictCard,
  PdpSkeleton,
  AltProductCarousel,
  ReviewSummaryCard,
  EmptyState,
  OfflineBanner,
  type GlanceTileData,
  type AltCardData,
} from '../components/pdp/PdpParts';
import ProductThumb from '../components/ProductThumb';
import ProductVerificationBadge from '../components/ProductVerificationBadge';
import { HealthConcernEvidence } from '../components/HealthConcernEvidence';
import { buildHealthConcernPresentation } from '../health/concernPresentation';
import { getProductDisplayParts } from '../utils/productDisplay';
import { gradePalette } from '../lib/veroroDesign';
import {
  describeProductCompleteness,
  describeIngredientAvailability,
  type ProductDataCompleteness,
} from '../utils/productDataCompleteness';
import { buildProductMetadata } from '../lib/productMetadata';

/**
 * 정보 충실도 배지의 색.
 *
 * 예전에는 운영자용 검수 상태(verification_status)를 그대로 '검수 대기' 로 띄웠다.
 * 보호자에게는 뜻이 통하지 않는 내부 상태이고, 운영 DB 에서 verified 인 제품이
 * 0건이라 사실상 모든 제품에 붙어 있었다. utils/productDataCompleteness 참고.
 */
function getCompletenessPalette(level: ProductDataCompleteness) {
  if (level === 'full') return { bg: '#E7F8F0', color: '#15B36B' };
  if (level === 'partial') return { bg: '#FEF6E0', color: '#B45309' };
  return { bg: 'var(--surface-alt)', color: 'var(--text-muted)' };
}

export default function Detail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const {
    profile: storedProfile,
    isLoggedIn,
    selectedProduct: product,
    productDetailError,
    productDetailFetchedAt,
    isLoadingDetail,
    fetchProductDetail,
    products,
    userId,
    pets,
    activePetId,
    selectPet,
    trackRecentView,
    favorites,
    toggleFavorite,
  } = useStore();
  const profile = isLoggedIn ? storedProfile : DEFAULT_USER_PET_PROFILE;

  const [logFormOpen, setLogFormOpen] = useState(false);
  const shareLink = useShareLink();

  type ReviewRow = {
    id: string;
    is_mine: boolean;
    rating: number;
    created_at: string;
  };
  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [reviewLoadError, setReviewLoadError] = useState(false);
  const [reviewRating, setReviewRating] = useState(0);
  const reviewSubmitLock = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedIngredient, setSelectedIngredient] = useState<(Ingredient & { description?: string }) | null>(null);
  const [scrollY, setScrollY] = useState(0);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const refreshInFlight = useRef(false);
  const refreshCurrent = useCallback(() => {
    if (!id || refreshInFlight.current) return;
    refreshInFlight.current = true;
    void fetchProductDetail(id, true).finally(() => { refreshInFlight.current = false; });
  }, [id, fetchProductDetail]);

  useEffect(() => {
    const on = () => { setOnline(true); refreshCurrent(); };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, [refreshCurrent]);

  useEffect(() => {
    if (id) {
      void fetchProductDetail(id).then(() => {
        if (useStore.getState().selectedProduct?.id === id) trackRecentView(id);
      });
    }
  }, [id, fetchProductDetail, trackRecentView]);

  useEffect(() => {
    let active = true;
    setReviews([]);
    setReviewLoadError(false);
    if (id) void getReviews(id).then((rows) => { if (active) setReviews(rows); })
      .catch(() => { if (active) setReviewLoadError(true); });
    return () => { active = false; };
  }, [id, userId]);

  // Sticky Score 노출 + 스크롤 진행률 (spec §21 P0)
  // 스크롤 영역은 window 가 아니라 .app-main 컨테이너다(app shell: one scroll area).
  useEffect(() => {
    const el = getAppScrollEl();
    const target: HTMLElement | Window = el ?? window;
    const onScroll = () => setScrollY(getAppScrollTop());
    target.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => target.removeEventListener('scroll', onScroll);
  }, []);

  // §13: 새 상품 진입 시 항상 최상단에서 시작. 명시적 hash(#섹션)가 있으면 예외.
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash) return;
    scrollAppToTop(false); // 즉시 이동(진입 점프감 방지)
  }, [id]);

  const handleSubmitReview = async () => {
    if (!userId) { navigate('/login'); return; }
    if (reviewSubmitLock.current || reviewRating < 1 || reviewRating > 5) return;
    reviewSubmitLock.current = true;
    setIsSubmitting(true);
    try {
      const review = await createReview(userId, id!, reviewRating);
      if (review) { setReviews(prev => [review, ...prev]); setReviewRating(0); }
    } catch { notify.error('별점을 저장하지 못했습니다. 선택한 별점은 유지됩니다.'); }
    finally { setIsSubmitting(false); reviewSubmitLock.current = false; }
  };

  const handleDeleteReview = async (reviewId: string) => {
    if (!userId) return;
    const deleted = await deleteReview(reviewId, userId);
    if (deleted) setReviews(prev => prev.filter(r => r.id !== reviewId));
  };

  const handleScrollTop = () => {
    scrollAppToTop(true); // reduced-motion 사용자는 유틸이 즉시 이동으로 처리
  };

  // 섭취 기록 추가 — 로그인/반려동물 확인 후 기록 시트 열기
  const openFeedingLog = () => {
    if (!userId) {
      navigate('/login');
      return;
    }
    if (pets.length === 0) {
      notify.info('먼저 반려동물을 등록해 주세요.');
      navigate('/profile?tab=pets');
      return;
    }
    setLogFormOpen(true);
  };

  const handleShare = async () => {
    if (!product) return;
    const url = publicUrl(`/product/${encodeURIComponent(product.id)}`);
    const display = getProductDisplayParts(product);
    const title = [display.brand, display.name].filter(Boolean).join(' ');
    await shareLink.share({ title: 'VeRoRo', text: `${title} · 베로로 성분 분석`, url });
  };

  if (isLoadingDetail && (!product || product.id !== id)) {
    return <div className="detail-page-root"><PdpSkeleton /></div>;
  }

  if (!product || product.id !== id) return (
    <div className="detail-page-root" style={{ padding: '40px 0' }}>
      <OfflineBanner online={online} />
      <EmptyState
        emoji={online ? '🔍' : '📡'}
        title={productDetailError ? '제품 조회에 실패했습니다' : online ? '제품을 찾을 수 없습니다' : '오프라인 상태입니다'}
        desc={productDetailError || (online ? '주소가 변경되었거나 삭제된 제품일 수 있습니다.' : '연결이 복구되면 다시 불러옵니다.')}
        actionLabel="다시 불러오기"
        onAction={() => id && void fetchProductDetail(id)}
      />
      <Helmet><meta name="robots" content="noindex,follow" /></Helmet>
      <Link to="/search" style={{ display: 'block', textAlign: 'center', padding: 16 }}>제품 검색으로 돌아가기</Link>
    </div>
  );

  const report = product ? generateAnalysisReport(product, profile) : null;
  const personalized = isLoggedIn && isRealPetProfile(profile);
  const compatibility = personalized ? ingredientCompatibility(product, profile) : null;
  const isFav = favorites.includes(product?.id || '');
  const productDisplay = getProductDisplayParts(product);
  const firstLabel = product.ingredientLabelEvidence?.multipleCurrent ? undefined : product.ingredientLabelEntries?.find(entry => entry.ingredient && entry.traitResolved);
  const brandLabel = productDisplay.brand;
  const metadata = buildProductMetadata(
    product,
    getPublicOrigin(),
  );
  const completeness = describeProductCompleteness(product);
  const completenessPalette = getCompletenessPalette(completeness.level);

  // ── PDP 판단 스택 데이터 (점수 게이지 · 요약 · 우리 아이 적합도) ──
  // 표시 점수는 카드·분석결과와 동일한 하드캡(위험≤69, 알레르기≤9, 종 불일치=0)을
  // 거친 값을 쓴다. 게스트에게는 개인화 감점 없는 객관 점수를 보여준다.
  const { breakdown, score: safetyScore, grade: displayGrade, analysisReadiness, canShowScore: analysisReady, nutrition } = resolveProductDisplayVerdict(product, profile);
  const hasIngredientData = (product.ingredients?.length ?? 0) + (product.unknownIngredientTerms?.length ?? 0) > 0;
  const analysisStatus = analysisReadiness.status;
  const sourceComplete = analysisStatus !== 'blocked' && hasConfirmedIngredientSources(product);
  const allergyDisplay = buildAllergyDisplayState(breakdown, profile.name || '우리 아이', {
    hasIngredientData,
    // A saved pet with an empty allergy list explicitly means "none".
    hasAllergyProfile: personalized,
    analysisStatus: sourceComplete ? 'ready' : analysisStatus,
    unknownIngredientTerms: product.unknownIngredientTerms,
  });
  const concernPresentation = personalized
    ? buildHealthConcernPresentation(breakdown.healthConcernPolicy)
    : null;
  const conclusion = report && analysisReady && personalized
    ? buildProductConclusion(product, profile, { ...report, score: safetyScore }, { personalized })
    : null;
  const petTypeLabel =
    product.targetPetType === 'cat'
      ? '고양이용'
      : product.targetPetType === 'all'
        ? '공용'
        : product.targetPetType === 'dog'
          ? '강아지용'
          : '미표기';
  const glanceTiles: GlanceTileData[] = [
    breakdown.dangerCount > 0
      ? { icon: <AlertTriangle size={18} />, label: '원료 확인', value: `우선 확인 ${breakdown.dangerCount}개`, tone: 'caution' }
      : breakdown.cautionCount > 0
        ? { icon: <AlertTriangle size={18} />, label: '원료 확인', value: `함량·용도 확인 ${breakdown.cautionCount}개`, tone: 'caution' }
        : analysisStatus === 'partial'
          ? { icon: <AlertTriangle size={18} />, label: '안전도', value: '부분 분석', tone: 'caution' }
          : analysisStatus === 'blocked'
            ? { icon: <AlertTriangle size={18} />, label: '안전도', value: '정보 확인 필요', tone: 'caution' }
            : analysisStatus === 'unavailable'
              ? { icon: <AlertTriangle size={18} />, label: '안전도', value: describeIngredientAvailability(product).label, tone: 'caution' }
        : { icon: <ShieldCheck size={18} />, label: '안전도', value: '등록 정보상 미확인', tone: 'excellent' },
    allergyDisplay.level === 'hard'
      ? { icon: <Ban size={18} />, label: '알레르기', value: `${breakdown.allergyHits.length}개 주의`, tone: 'danger' }
      : allergyDisplay.level === 'caution'
        ? { icon: <Ban size={18} />, label: '알레르기', value: allergyDisplay.shortText, tone: 'caution' }
        : allergyDisplay.level === 'unknown'
          ? { icon: <Ban size={18} />, label: '알레르기', value: allergyDisplay.shortText, tone: 'caution' }
          : { icon: <Ban size={18} />, label: '알레르기', value: allergyDisplay.shortText, tone: 'excellent' },
    { icon: <Dog size={18} />, label: '대상 동물', value: petTypeLabel, tone: 'neutral' },
    { icon: <Calendar size={18} />, label: '맞춤 연령', value: (product.targetLifeStage && product.targetLifeStage[0]) || '미표기', tone: 'neutral' },
    { icon: <Flame size={18} />, label: '제형', value: product.formulation || '미표기', tone: 'neutral' },
    // 브랜드 자리에 수집 출처 라벨('쿠팡검색')만 있는 제품이 많아 그대로 쓰면 제조사로 오해된다.
    { icon: <Globe size={18} />, label: '제조', value: product.manufacturerName || brandLabel || '정보 없음', tone: 'neutral' },
  ];
  const fitChips = [
    profile.name,
    profile.species === 'Cat' ? '고양이' : '강아지',
    `${profile.age}살`,
    ...(profile.healthConcerns || []).slice(0, 2),
  ].filter(Boolean) as string[];

  // Sticky Score 노출/진행률 — 이 앱의 유일한 스크롤 영역은 .app-main이다
  const showStickyScore = scrollY > 420;
  const appScrollEl = getAppScrollEl();
  const scrollMax = appScrollEl
    ? Math.max(1, appScrollEl.scrollHeight - appScrollEl.clientHeight)
    : typeof document !== 'undefined'
      ? Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
      : 1;
  const scrollProgress = Math.min(100, (scrollY / scrollMax) * 100);

  // 종합 의견 3줄 (breakdown 기반, 신규 데이터 불필요)
  const verdictLines = [
    {
      icon: <ShieldCheck size={16} />,
      text: analysisReady
        ? `안전성: ${breakdown.dangerCount === 0 ? '현재 등록 원료에서 위험 성분 미확인' : `위험 성분 ${breakdown.dangerCount}개`}${breakdown.cautionCount ? `, 주의 ${breakdown.cautionCount}개` : ''} — ${nutrition.scopeLabel} ${displayGrade}등급입니다.`
        : sourceComplete
          ? `안전성: 확인된 원료 ${product.ingredients.length}개 중 주의 ${breakdown.cautionCount}개, 위험 ${breakdown.dangerCount}개입니다. 원료별 분류를 제공합니다.`
          : analysisStatus === 'partial'
          ? '안전성: 확인되지 않은 원료가 있어 부분 분석만 제공합니다.'
          : analysisStatus === 'blocked'
            ? '안전성: 원료 정보가 서로 달라 확인이 필요합니다.'
            : `안전성: ${describeIngredientAvailability(product).detail}`,
    },
    {
      icon: <Flame size={16} />,
      text: `성분 구성: 등록 원료 ${(product.ingredients?.length ?? 0) + (product.unknownIngredientTerms?.length ?? 0)}개, ${allergyDisplay.summaryText}.`,
    },
    {
      icon: <Check size={16} />,
      text: !analysisReady
        ? analysisStatus === 'ready' || sourceComplete ? `결론: ${SCORE_REVIEW_NOTICE}` : '결론: 제품 원료 정보가 부족하거나 충돌해 궁합 판정을 보류합니다. 반려동물을 등록해도 제품 정보 보완이 먼저 필요합니다.'
        : !personalized
        ? '결론: 반려동물을 등록하면 제품 궁합을 확인할 수 있습니다.'
        : analysisReady
        ? nutrition.limited ? `결론: ${nutrition.notice}` : `결론: ${profile.name}의 현재 궁합 점수는 ${safetyScore}점입니다. ${safetyScore >= 75 ? '아래 근거와 정보 부족 항목을 함께 확인해 주세요.' : safetyScore >= 60 ? '급여 시 소량부터 확인해 주세요.' : '대체 상품을 함께 검토해 주세요.'}`
        : '결론: 원료 검토가 끝난 뒤 전체 궁합 판정을 제공합니다.',
    },
  ];

  // ── 대체 상품 (점수 우위 / 등록 정보상 주의 미확인 / 정보 확인) ──
  const currentScore = safetyScore;
  const expectedPet = profile.species === 'Cat' ? 'cat' : 'dog';
  const altPool = products
    .filter(p => p.id !== product.id && p.category === product.category && (!p.targetPetType || p.targetPetType === expectedPet || p.targetPetType === 'all'))
    .filter(p => analysisReady && !product.requiresVeterinaryGuidance && !p.requiresVeterinaryGuidance && resolveProductDisplayVerdict(p, profile).canShowScore)
    .map(p => ({ p, score: resolveProductDisplayVerdict(p, profile).score }));
  const altUsed = new Set<string>();
  const altCards: AltCardData[] = [];
  const pickAlt = (cands: { p: typeof product; score: number }[], tag: string, tagTone: AltCardData['tagTone']) => {
    const c = cands.find(x => !altUsed.has(x.p.id));
    if (!c) return;
    altUsed.add(c.p.id);
    const display = getProductDisplayParts(c.p);
    altCards.push({
      id: c.p.id, brand: display.brand, name: display.name, imageUrl: c.p.imageUrl,
      score: c.score, deltaScore: Math.max(0, Math.round(c.score - currentScore)),
      tag, tagTone,
    });
  };
  const riskCount = (p: typeof product) => (p.ingredients ?? []).filter(i => i.riskLevel === 'danger' || i.riskLevel === 'caution').length;
  pickAlt(altPool.filter(x => x.score > currentScore).sort((a, b) => b.score - a.score), '등록 원료 기준 점수 우위', 'excellent');
  pickAlt(altPool.filter(x => riskCount(x.p) === 0 && x.score >= 60).sort((a, b) => b.score - a.score), '등록 정보상 주의 성분 미확인', 'good');
  pickAlt(altPool.filter(x => x.p.verificationStatus === 'verified' && x.score >= 75).sort((a, b) => b.score - a.score), '정보가 확인된 제품', 'neutral');

  // 사료성분 분석(규칙 기반) — 급여량은 제품 실제 열량 기반으로 계산
  const feed = analyzeFeed(product, profile);
  const feedingGrams = feed.feeding?.gramsPerDay ?? null;
  const selectedIngredientAssessment = selectedIngredient ? assessIngredient(selectedIngredient, personalized ? profile : null) : null;

  // Create Toss-style Headline Data
  const dangerIngs = product.ingredients?.filter(i => i.riskLevel === 'danger') || [];
  const cautionIngs = product.ingredients?.filter(i => i.riskLevel === 'caution') || [];
  // 점수 엔진과 동일한 HARD 매처 사용 — 개별 성분의 확정 회피 플래그는 caution과 구분한다.
  const allergyIngs = product.ingredients?.filter(ing => isAllergyIngredient(ing, profile.allergies)) || [];
  const { headline, headlineColor } = (() => {
    if (allergyIngs.length > 0 || dangerIngs.length > 0) {
      const count = new Set([...allergyIngs, ...dangerIngs]).size;
      return { headline: `주의 성분이 ${count}개 발견되었습니다`, headlineColor: '#F04452' };
    }
    if (allergyDisplay.level === 'caution') {
      return { headline: '알레르기 관련 원료를 확인해 주세요', headlineColor: '#F59E0B' };
    }
    if (cautionIngs.length > 0) {
      return { headline: `확인해야 할 성분이 ${cautionIngs.length}개 있습니다`, headlineColor: '#F59E0B' };
    }
    if (allergyDisplay.level === 'unknown') {
      return {
        headline: allergyDisplay.notice?.title ?? '알레르기 분석을 준비하고 있습니다',
        headlineColor: 'var(--pdp-ink)',
      };
    }
    return { headline: '현재 등록된 원료에서 주의 항목을 확인하지 못했습니다', headlineColor: 'var(--text-dark)' };
  })();
  const headlineNotice = allergyDisplay.level === 'unknown' && allergyIngs.length === 0 && dangerIngs.length === 0
    ? allergyDisplay.notice
    : undefined;
  const hasKnownIngredientWarning = cautionIngs.length > 0 || allergyDisplay.level === 'caution';
  const isProfileNotice = allergyDisplay.unknownReason === 'missing_profile';

  // ── 리뷰 요약(별점 분포·태그) — 실제 reviews 데이터에서 파생 ──
  const reviewRatings = reviews.map(r => r.rating);
  const topReviewTags: string[] = [];
  const avgRating = reviewRatings.length ? reviewRatings.reduce((s, r) => s + r, 0) / reviewRatings.length : 0;
  const reviewSummary = reviewLoadError ? '후기를 불러오지 못했습니다.' : reviews.length
    ? `후기 ${reviews.length}개 요약 · 평균 ${avgRating.toFixed(1)}점${topReviewTags.length ? ` · 자주 언급: ${topReviewTags.slice(0, 3).map(t => t.replace(/\s\d+$/, '')).join(', ')}` : ''}`
    : undefined;

  return (
    <div className="animate-fade-in detail-page-root" style={{ paddingBottom: '96px' }}>
      <Helmet>
        <title>{metadata.title}</title>
        <meta name="description" content={metadata.description} />
        <link rel="canonical" href={metadata.canonicalUrl} />
        <meta name="robots" content={hasIngredientData && product.analysisStatus === 'ready' ? 'index,follow' : 'noindex,follow'} />
        <script type="application/ld+json">{JSON.stringify(metadata.jsonLd)}</script>
      </Helmet>

      <OfflineBanner online={online} />
      {analysisReady && <StickyScoreBar score={safetyScore} name={productDisplay.name} visible={showStickyScore} progress={scrollProgress} scopeLabel={nutrition.scopeLabel} />}

      {isLoggedIn && userId && pets.length > 1 && (
        <section style={{ padding: 16, marginBottom: 16, borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)' }}>
          <h2 style={{ margin: '0 0 5px', fontSize: 16, fontWeight: 800 }}>궁합을 확인할 아이</h2>
          <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-muted)' }}>등록순 · 반려동물을 선택하면 궁합이 바뀝니다</p>
          <div role="group" aria-label="궁합을 확인할 반려동물" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {pets.map(pet => {
              const active = activePetId === pet.id;
              const PetIcon = pet.species === 'Cat' ? Cat : Dog;
              return (
                <button
                  key={pet.id}
                  type="button"
                  aria-label={`${pet.name} 선택`}
                  aria-pressed={active}
                  onClick={() => selectPet(pet.id)}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 7, minHeight: 44, maxWidth: '100%',
                    padding: '9px 13px', borderRadius: 14, cursor: 'pointer', textAlign: 'left',
                    border: active ? '2px solid var(--vr-ink)' : '2px solid var(--line)',
                    background: active ? 'var(--primary)' : 'var(--surface)', color: active ? '#15150F' : 'var(--text-dark)',
                    fontSize: 14, fontWeight: active ? 800 : 600,
                  }}
                >
                  <PetIcon size={18} style={{ flexShrink: 0 }} aria-hidden />
                  <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{pet.name}</span>
                  {active && <Check size={16} style={{ flexShrink: 0 }} aria-hidden />}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {conclusion && (
        <section
          aria-label="맞춤 결론"
          style={{
            marginBottom: '20px',
            padding: '22px 20px',
            borderRadius: '22px',
            background:
              conclusion.tone === 'alert'
                ? 'var(--pdp-danger-bg)'
                : conclusion.tone === 'match'
                  ? 'var(--pdp-safe-bg)'
                  : 'var(--pdp-caution-bg)',
            border:
              conclusion.tone === 'alert'
                ? '1px solid var(--pdp-danger-line)'
                : conclusion.tone === 'match'
                  ? '1px solid rgba(21, 179, 107, 0.3)'
                  : '1px solid var(--pdp-caution-line)',
            boxShadow: 'var(--pdp-e2)',
          }}
        >
          <p
            style={{
              margin: '0 0 8px',
              fontSize: '20px',
              fontWeight: 900,
              color: 'var(--pdp-ink)',
              lineHeight: 1.35,
              letterSpacing: '-0.02em',
            }}
          >
            {conclusion.headline}
          </p>
          {conclusion.subline ? (
            <p style={{ margin: 0, fontSize: '14px', fontWeight: 600, color: 'var(--pdp-ink-muted)', lineHeight: 1.55 }}>
              {conclusion.subline}
            </p>
          ) : null}
        </section>
      )}

      <div className="vr-bleed" style={{ position: 'relative', height: '250px', background: 'var(--vr-soft)', marginBottom: '18px', overflow: 'hidden' }}>
        <ProductThumb
          src={product.imageUrl}
          alt={productDisplay.name}
          monoSource={brandLabel || productDisplay.name}
          height={250}
          radius={0}
          fontSize={56}
        />
        <button
          type="button"
          onClick={() => toggleFavorite(product.id)}
          aria-pressed={isFav}
          aria-label="찜하기"
          style={{
            position: 'absolute', top: '14px', right: '16px', width: '40px', height: '40px', borderRadius: '50%',
            background: 'var(--surface)', border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 3px 10px rgba(0,0,0,.1)',
          }}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" stroke="var(--vr-ink)" strokeWidth="2" fill={isFav ? 'var(--danger-strong)' : 'none'}>
            <path d="M12 20s-7-4.5-7-9.5A4 4 0 0112 8a4 4 0 017 2.5C19 15.5 12 20 12 20z" />
          </svg>
        </button>
      </div>

      <TossCard style={{ marginBottom: '24px', padding: '20px' }}>
        {brandLabel && (
          <div style={{ marginBottom: '8px', fontSize: '13px', color: 'var(--text-light)', fontWeight: 700 }}>{brandLabel}</div>
        )}
        <h1 style={{ fontSize: '26px', lineHeight: 1.3, marginBottom: productDisplay.meta ? '6px' : '12px', fontWeight: 900 }}>{productDisplay.name}</h1>
        {!Capacitor.isNativePlatform() && <a href={`com.veroro.app://product/${encodeURIComponent(product.id)}`} style={{ display: 'inline-block', fontSize: 12, marginBottom: 8 }}>설치된 앱에서 열기</a>}
        {productDisplay.meta && (
          <div style={{ marginBottom: '12px', color: 'var(--text-muted)', fontSize: '13px', fontWeight: 650 }}>
            {productDisplay.meta}
          </div>
        )}
      
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '18px' }}>
          <ProductVerificationBadge
            catalogSource={product.catalogSource}
            verificationStatus={product.verificationStatus}
          />
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              fontWeight: 800,
              padding: '7px 10px',
              borderRadius: '999px',
              background: completenessPalette.bg,
              color: completenessPalette.color,
            }}
            title={completeness.detail || undefined}
          >
            <Shield size={14} />
            {completeness.label}
          </div>
          {product.targetPetType && (
            <div className="ui-badge ui-badge-muted" style={{ display: 'inline-flex' }}>
              {product.targetPetType === 'dog' ? <Dog size={14} /> : (product.targetPetType === 'cat' ? <Cat size={14} /> : <Layers size={14} />)}
              {product.targetPetType === 'dog' ? '강아지용' : (product.targetPetType === 'cat' ? '고양이용' : '공용')}
            </div>
          )}
          {product.targetLifeStage && product.targetLifeStage.length > 0 && (
            <div className="ui-badge ui-badge-muted" style={{ display: 'inline-flex' }}>
              <Calendar size={14} />
              {product.targetLifeStage.join(', ')}
            </div>
          )}
          {product.formulation && (
            <div className="ui-badge ui-badge-muted" style={{ display: 'inline-flex' }}>
              <Layers size={14} />
              {product.formulation}
            </div>
          )}
        </div>
      </TossCard>

      {compatibility && <div className="card" style={{ marginBottom: 16 }}><strong style={{ fontSize: 20 }}>{ingredientCompatibilityText(compatibility)}</strong><p style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>등록 회피원료와 원료별 주의 정보를 대조한 비율입니다. 영양 균형이나 제품 안전성을 보장하는 지표가 아닙니다.</p></div>}
      {!personalized && <div style={{ marginBottom: 16 }}><PetCompatibilityPrompt /></div>}

      {/* ── 등급 배너: 종합 점수·판정 → 분석 리포트 진입 (디자인 Detail 스크린) ── */}
      <button
        type="button"
        onClick={() => navigate('/analysis')}
        style={{
          width: '100%', marginBottom: '12px', border: 'none', cursor: 'pointer', textAlign: 'left',
          borderRadius: '18px', background: 'var(--vr-inverse)', padding: '17px',
          display: 'flex', alignItems: 'center', gap: '14px',
        }}
      >
        <span style={{
          width: '56px', height: '56px', borderRadius: '16px', flex: 'none',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: analysisReady ? gradePalette(displayGrade).fg : 'var(--text-muted)',
        }}>
          {analysisReady
            ? <span style={{ fontSize: '28px', fontWeight: 800, color: '#fff', letterSpacing: '-0.04em' }}>{displayGrade}</span>
            : <AlertTriangle size={26} color="#fff" aria-hidden />}
        </span>
        <span style={{ flex: 1 }}>
          <span style={{ display: 'block', fontSize: '16.5px', fontWeight: 800, color: 'var(--vr-on-inverse)', letterSpacing: '-0.03em' }}>
            {analysisReady ? `${nutrition.scopeLabel} ${safetyScore}점 · ${displayGrade}등급` : allergyDisplay.notice?.title ?? '원료 분석 확인이 필요합니다'}
          </span>
          <span style={{ display: 'block', fontSize: '12.5px', color: 'var(--vr-on-inverse-sub)', marginTop: '3px' }}>
            {analysisReady
              ? nutrition.limited ? nutrition.notice : nutrition.detail
              : `${product.confirmedLabelIngredientCount === undefined ? `등록 원료 ${ingredientLabelCounts(product).declared}개` : `확인된 원료 ${product.confirmedLabelIngredientCount}개`} · 원료별 정보 보기`}
          </span>
        </span>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FFDD00" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>

      <GlanceGrid tiles={glanceTiles} />
      {analysisReady && personalized && <FitForPetCard key={profile.id} petName={profile.name} percent={safetyScore} chips={fitChips} reasons={breakdown.reasons} scopeLabel={nutrition.scopeLabel} />}
      <div style={{ marginBottom: 16 }}>
        <HealthConcernEvidence presentation={concernPresentation} />
      </div>



      {/* Toss-style Ingredient Analysis */}
      <section style={{ marginBottom: '40px' }}>
        {headlineNotice ? (
          <div
            role="status"
            aria-label={headlineNotice.title}
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '14px',
              padding: '19px',
              marginBottom: '24px',
              borderRadius: '22px',
              background: isProfileNotice ? 'var(--pdp-surface-soft)' : 'var(--pdp-caution-bg)',
              border: isProfileNotice ? '1px solid var(--pdp-line)' : '1px solid var(--pdp-caution-line)',
              boxShadow: 'var(--pdp-e1)',
            }}
          >
            <div
              aria-hidden
              style={{
                width: '42px',
                height: '42px',
                flex: '0 0 42px',
                display: 'grid',
                placeItems: 'center',
                borderRadius: '14px',
                color: isProfileNotice ? 'var(--pdp-ink)' : 'var(--pdp-caution-fg)',
                background: isProfileNotice ? 'var(--pdp-surface)' : 'rgba(255,255,255,.55)',
                border: isProfileNotice ? '1px solid var(--pdp-line)' : '1px solid var(--pdp-caution-line)',
              }}
            >
              {isProfileNotice ? <Dog size={21} strokeWidth={2.3} /> : <AlertTriangle size={21} strokeWidth={2.3} />}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  minHeight: '24px',
                  padding: '3px 9px',
                  marginBottom: '8px',
                  borderRadius: '999px',
                  fontSize: '11px',
                  fontWeight: 900,
                  letterSpacing: '-0.01em',
                  color: isProfileNotice ? 'var(--pdp-ink-muted)' : 'var(--pdp-caution-fg)',
                  background: isProfileNotice ? 'var(--pdp-surface)' : 'rgba(255,255,255,.55)',
                }}
              >
                {headlineNotice.badge}
              </span>
              <h2 style={{ margin: 0, fontSize: '21px', fontWeight: 900, color: 'var(--pdp-ink)', lineHeight: 1.35, letterSpacing: '-0.025em' }}>
                {headlineNotice.title}
              </h2>
              <p style={{ margin: '7px 0 0', fontSize: '14px', fontWeight: 600, color: 'var(--pdp-ink-muted)', lineHeight: 1.55 }}>
                {headlineNotice.description}
              </p>
              {headlineNotice.actionLabel ? (
                <button
                  type="button"
                  onClick={() => navigate('/profile?tab=pets')}
                  style={{
                    minHeight: '42px',
                    marginTop: '14px',
                    padding: '0 16px',
                    border: 'none',
                    borderRadius: '13px',
                    background: 'var(--pdp-ink)',
                    color: 'var(--pdp-surface)',
                    fontSize: '13px',
                    fontWeight: 900,
                    cursor: 'pointer',
                  }}
                >
                  {headlineNotice.actionLabel}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        {!headlineNotice || hasKnownIngredientWarning ? (
          <h2 style={{ fontSize: '26px', fontWeight: 900, color: headlineColor, lineHeight: 1.4, marginBottom: '24px', letterSpacing: '-0.02em' }}>
            {headline}
          </h2>
        ) : null}
        
        <div className="card" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: '0 0 10px', fontSize: 17 }}>원료 확인</h3>
          <p style={{ margin: '0 0 10px', lineHeight: 1.6 }}>
            일반 원료 {product.ingredients.filter(i => i.riskLevel === 'safe').length}개 · 주의 {cautionIngs.length}개 · 위험 {dangerIngs.length}개
          </p>
          <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>등록된 원료 분류 기준입니다. 원료 개수만으로 제품 안전성을 판단할 수 없습니다.</p>
          <details>
            <summary style={{ cursor: 'pointer', fontWeight: 700, padding: '10px 0' }}>주의·위험 원료 확인</summary>
            {[...dangerIngs, ...cautionIngs].length ? <ul>{[...dangerIngs, ...cautionIngs].map((ingredient, index) => <li key={`${ingredient.id}-${index}`}>{ingredientDisplayName(ingredient.rawLabelText || ingredient.nameKo, ingredient.nameKo, ingredient.nameEn)} · {ingredient.riskLevel === 'danger' ? '위험' : '주의'}</li>)}</ul> : <p>등록 원료 중 해당 분류가 없습니다.</p>}
          </details>
        </div>
        <div className="card" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: '0 0 8px', fontSize: 17 }}>주요 성분</h3>
          <p style={{ margin: '4px 0' }}>첫 표시 원료 {firstLabel
            ? ingredientDisplayName(firstLabel.rawName, firstLabel.ingredient?.nameKo, firstLabel.ingredient?.nameEn)
            : feed.ingredientQuality.firstIngredient
              ? ingredientDisplayName(product.ingredients[0]?.rawLabelText || feed.ingredientQuality.firstIngredient, feed.ingredientQuality.firstIngredient, product.ingredients[0]?.nameEn)
              : '정보 없음'}</p>
          {firstLabel && !firstLabel.traitResolved && <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>등록된 원문 표기입니다. 원료 특성은 확인 중입니다.</p>}
          <p style={{ margin: '4px 0' }}>조단백질 {product.guaranteedAnalysis?.crudeProtein != null ? `라벨 표시 ${product.guaranteedAnalysis.crudeProtein}%` : '정보 없음'}</p>
        <details>
          <summary style={{ cursor: 'pointer', fontWeight: 800, padding: '8px 0' }}>사료 성분 분석 자세히 보기</summary>
          <FeedAnalysisCard product={product} profile={profile} />
          <NutrientEvidenceDetails evidence={product.nutrientEvidence} />
        </details>
        </div>
        <details className="card" style={{ marginBottom: 12 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 800, padding: '8px 0' }}>전성분 상세 보기</summary>
          <IngredientLabelSummary product={product} />
          <IngredientLabelList product={product} profile={personalized ? profile : null} onOpen={setSelectedIngredient} />
        </details>
      </section>


      <VerdictCard lines={verdictLines} />

      <AltProductCarousel items={altCards} onOpen={(pid) => navigate(`/product/${pid}`)} />

      <ShareLink url={shareLink.manualLink} onClose={shareLink.close} />

      {/* Bottom Sheet for Ingredient Details */}
      <BottomSheet
        isOpen={!!selectedIngredient} 
        onClose={() => setSelectedIngredient(null)}
        title={selectedIngredient ? ingredientDisplayName(selectedIngredient.rawLabelText || selectedIngredient.nameKo, selectedIngredient.nameKo, selectedIngredient.nameEn) : ''}
      >
        {selectedIngredient && (
          <div>
            <div style={{ fontSize: '15px', color: 'var(--text-muted)', marginBottom: '24px', fontWeight: 500 }}>
              {selectedIngredient.nameEn} · {selectedIngredient.purpose}
            </div>
            
            <div role={selectedIngredientAssessment?.kind === 'allergy' || selectedIngredientAssessment?.kind === 'caution' ? 'alert' : undefined}
              style={{ backgroundColor: selectedIngredientAssessment?.kind === 'allergy' || selectedIngredientAssessment?.kind === 'danger' ? '#FEE2E2' : selectedIngredientAssessment?.kind === 'caution' ? '#FEF3C7' : 'var(--secondary)', padding: 20, borderRadius: 16, fontWeight: 700, lineHeight: 1.6 }}>
              {selectedIngredientAssessment?.message}
            </div>

            <MaterialCompositionDetails name={selectedIngredient.nameKo} edges={selectedIngredient.materialComposition} references={selectedIngredient.nutrientReference} />
            {selectedIngredient.description && (
              <p style={{ marginTop: '24px', fontSize: '15px', color: 'var(--text-dark)', lineHeight: 1.6, fontWeight: 500 }}>
                {selectedIngredient.description}
              </p>
            )}
          </div>
        )}
      </BottomSheet>

      {/* 브랜드 바로가기 — 수집 출처 라벨뿐이면 링크할 브랜드가 없으므로 숨긴다. */}
      {brandLabel && (
      <div style={{ marginBottom: '32px' }}>
        <Link to={`/brand/${encodeURIComponent(product.brand)}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', background: 'var(--surface-alt)', borderRadius: '16px', textDecoration: 'none', color: 'var(--text-dark)', border: '1px solid var(--surface-alt)' }}>
          <div>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, marginBottom: '2px' }}>브랜드</div>
            <div style={{ fontSize: '16px', fontWeight: 800 }}>{brandLabel}의 다른 제품 보기</div>
          </div>
          <ArrowLeft size={18} style={{ transform: 'rotate(180deg)', color: 'var(--text-muted)' }} />
        </Link>
      </div>
      )}

      {/* 리뷰 섹션 */}
      <section style={{ marginBottom: '40px' }}>
        <h2 style={{ fontSize: '18px', fontWeight: 900, marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-dark)' }}>
          <MessageSquare size={20} /> 후기 <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>{reviewLoadError ? '—' : reviews.length}</span>
        </h2>
        <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px', fontWeight: 600 }}>
          실제로 급여해 본 제품의 별점을 남겨 주세요.
        </p>

        <ReviewSummaryCard ratings={reviewRatings} topTags={topReviewTags} summary={reviewSummary} />

        {/* 리뷰 작성 */}
        <div style={{ background: 'var(--surface-alt)', borderRadius: '20px', padding: '20px', marginBottom: '24px', border: '1px solid var(--surface-alt)' }}>
          {/* 등록 조건을 미리 알려 준다 — '(선택)'과 실제 검증이 어긋나 보이지 않게. */}
          <p style={{ margin: '0 0 12px', fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700 }}>
            제품의 별점을 남길 수 있습니다.
          </p>
          <div style={{ display: 'flex', gap: '4px', marginBottom: '12px' }}>
            {[1, 2, 3, 4, 5].map(star => (
              <button key={star} type="button" aria-label={`별점 ${star}점`} aria-pressed={reviewRating === star} onClick={() => setReviewRating(star)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px' }}>
                <Star size={24} fill={star <= reviewRating ? '#FCD34D' : 'none'} color={star <= reviewRating ? '#FCD34D' : 'var(--line)'} />
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '10px' }}>
            {userId ? (
              <button onClick={handleSubmitReview} disabled={isSubmitting || reviewRating === 0} style={{ padding: '12px 24px', background: 'var(--text-dark)', color: 'var(--bg-color)', borderRadius: '12px', fontWeight: 700, fontSize: '14px', border: 'none', cursor: 'pointer', opacity: isSubmitting || reviewRating === 0 ? 0.5 : 1 }}>
                {isSubmitting ? '등록 중...' : '별점 등록'}
              </button>
            ) : (
              <Link to="/login" style={{ padding: '12px 24px', background: 'var(--text-dark)', color: 'var(--bg-color)', borderRadius: '12px', fontWeight: 700, fontSize: '14px', textDecoration: 'none' }}>
                로그인하고 별점 남기기
              </Link>
            )}
          </div>
        </div>

        {/* 리뷰 목록 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {reviewLoadError ? <p role="alert">후기를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p> : reviews.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--text-muted)', background: 'var(--surface-alt)', borderRadius: '16px' }}>
              아직 별점이 없습니다. 첫 별점을 남겨 주세요.
            </div>
          ) : reviews.map(review => (
            <div key={review.id} style={{ padding: '16px 20px', background: 'var(--surface-elevated)', border: '1px solid var(--line)', borderRadius: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
                <div>
                  <div style={{ display: 'flex', gap: '2px', marginBottom: '4px' }}>
                    {[1, 2, 3, 4, 5].map(s => (
                      <Star key={s} size={14} fill={s <= review.rating ? '#FCD34D' : 'none'} color={s <= review.rating ? '#FCD34D' : 'var(--line)'} />
                    ))}
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    {review.is_mine ? '내 별점' : '별점'} · {new Date(review.created_at).toLocaleDateString()}
                  </div>
                </div>
                {review.is_mine && userId && (
                  <button type="button" aria-label="내 별점 삭제" onClick={() => handleDeleteReview(review.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--line)' }}>
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section aria-label="제품 정보 조회 상태" style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '0 0 12px', padding: 12, borderRadius: 14, background: 'var(--surface-alt)' }}>
        <p style={{ flex: 1, margin: 0, fontSize: 11.5, lineHeight: 1.6, color: 'var(--text-muted)' }}>
          {productDetailFetchedAt && Number.isFinite(Date.parse(productDetailFetchedAt))
            ? `마지막 성공 조회: ${new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(productDetailFetchedAt))} KST`
            : '마지막 성공 조회 시각을 확인할 수 없습니다.'}
          <br />이 시각 이후 변경 사항은 다시 조회해 확인해 주세요.
        </p>
        <button type="button" className="btn btn-outline" disabled={isLoadingDetail} onClick={refreshCurrent} style={{ fontSize: 11.5, padding: '9px 12px', flexShrink: 0 }}>{isLoadingDetail ? '다시 불러오는 중…' : '최신 정보 다시 불러오기'}</button>
      </section>
      <p role="note" style={{ padding: 14, borderRadius: 12, background: 'var(--vr-soft)', lineHeight: 1.6 }}>{SCORE_REVIEW_NOTICE} 원료 이름이나 개수만으로 제품 전체의 위해성을 판단하지 않습니다.</p>
      <section aria-label="제품 정보 및 급여 안내" style={{ fontSize: 12, lineHeight: 1.65, color: 'var(--text-muted)', padding: '16px 4px', borderTop: '1px solid var(--line)' }}>
      {(product.catalogSourceUrl || product.catalogSourceNote) && (
        <section style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: 13 }}>{product.catalogSourceUrl ? '제조사 공개 정보' : '제품 안내'}</h2>
          <p>{product.catalogSourceNote || '실제 구매 제품의 포장 표시를 함께 확인해 주세요.'}</p>
          {product.requiresVeterinaryGuidance && <p><strong>수의사 상담이 필요한 제품입니다. 처방과 급여량은 담당 수의사의 안내를 따라 주세요.</strong></p>}
          {product.catalogSourceUrl && <a href={product.catalogSourceUrl} target="_blank" rel="noopener noreferrer">제조사 원문 확인</a>}
        </section>
      )}

      {/* 일일 급여량 계산기 */}
      {feed.productType === 'complete' && !isMilkProduct(product) ? <section style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: '13px', fontWeight: 800, marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-dark)' }}>
          <Dog size={16} color="var(--safe)" /> {personalized && !breakdown.speciesMismatch ? `${profile.name} 열량 기준 참고 급여량` : '열량 기준 참고 급여량 안내'}
        </h2>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '16px', lineHeight: 1.6 }}>
          {product.requiresVeterinaryGuidance
            ? '수의사 상담이 필요한 제품입니다. 처방과 급여량은 담당 수의사의 안내를 따라 주세요.'
            : '수의사 상담 필요 여부가 확인된 것은 아닙니다. 이 계산은 일반식 여부나 급여 안전성을 확인하지 않으며, 처방식·질환 관련 급여는 수의사와 상담해 주세요.'}
        </p>
        {personalized && breakdown.speciesMismatch ? (
          <p role="status" style={{ color: 'var(--caution-strong)', lineHeight: 1.6 }}>
            {profile.name}의 종과 제품의 급여 대상이 다릅니다. {petTypeLabel} 제품이므로 맞춤 급여량을 제공하지 않습니다.
          </p>
        ) : feed.feedingBlockedReason ? <p role="status" style={{ color: 'var(--caution-strong)', lineHeight: 1.6 }}>{feed.feedingBlockedReason}</p> : feedingGrams ? (
          <div>
            <div style={{ fontSize: '16px', fontWeight: 900, color: 'var(--text-muted)', marginBottom: '8px' }}>
              하루 약 {feedingGrams}g
            </div>
            <p style={{ fontSize: '14px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
              {profile.weightKg}kg · {profile.age <= 1 ? '성장기' : profile.age >= 8 ? '노령' : '성체 유지'} 기준 (RER×{profile.age <= 1 ? '2.5' : profile.age >= 8 ? '1.4' : '1.6'})<br/>
              <span style={{ fontSize: '12px', opacity: 0.8 }}>
                *{feed.feeding?.measured ? `라벨 열량 ${feed.feeding.kcalPer100g}kcal/100g` : `보장성분으로 추정한 열량 ${feed.feeding?.kcalPer100g}kcal/100g`} 기준 · 하루 필요 열량 약 {feed.feeding?.derKcal}kcal
              </span>
            </p>
          </div>
        ) : (
          <div>
            <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '16px' }}>
              {product.requiresVeterinaryGuidance ? '이 제품의 일반 급여량 계산은 제공하지 않습니다.' : !adultDietScope(product) ? '제품의 대상 동물·맞춤 연령·일반 주식 여부가 확인되지 않아 하루 급여량을 계산하지 않습니다. 실제 포장의 급여 안내를 확인해 주세요.' : profile.weightKg ? '제품 열량 정보가 부족해 급여량을 계산할 수 없습니다. 제품 포장의 급여 안내를 확인해 주세요.' : '몸무게와 제품 열량이 있으면 참고용 급여량을 계산할 수 있습니다.'}
            </p>
            {!profile.weightKg && adultDietScope(product) && <button
              className="btn btn-outline"
              style={{ borderRadius: 'var(--border-radius-sm)', width: '100%' }}
              onClick={() => navigate('/profile')}
            >
              몸무게 입력하러 가기
            </button>}
          </div>
        )}
      </section>

      : <section style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 13 }}>제품 포장의 급여 안내를 확인해 주세요</h2>
        <p>{isMilkProduct(product) ? '분유는 제조사의 조유 비율과 성장기 급여 안내를 따릅니다. 일반 성체 주식의 점수·급여량 기준을 적용하지 않습니다.' : '간식·영양제는 제조사가 안내한 g·개·정·스푼 등 급여 단위를 따릅니다. 완전사료용 하루 급여량이나 영양 충족 판정을 적용하지 않습니다.'}</p>
      </section>}

      </section>

      <div className="detail-page-tools" role="group" aria-label="빠른 이동 버튼">
        <button
          type="button"
          className="detail-back-fab"
          onClick={() => navigate(-1)}
          aria-label="뒤로 가기"
        >
          <ArrowLeft size={24} strokeWidth={2.25} aria-hidden />
        </button>
        <button
          type="button"
          className="detail-scroll-top-fab"
          onClick={handleShare}
          aria-label="공유하기"
        >
          <Share2 size={20} strokeWidth={2.25} aria-hidden />
        </button>
        {scrollY > 320 && (
          <button
            type="button"
            className="detail-scroll-top-fab"
            onClick={handleScrollTop}
            aria-label="맨 위로 이동"
          >
            <ChevronUp size={22} strokeWidth={2.4} aria-hidden />
          </button>
        )}
      </div>

      <StickyCtaBar
        isFav={isFav}
        onFav={() => toggleFavorite(product.id)}
        onLog={openFeedingLog}
      />

      <FeedingLogForm
        key={userId ?? 'guest'}
        isOpen={logFormOpen}
        onClose={() => setLogFormOpen(false)}
        pets={pets}
        initialPetId={activePetId}
        userId={userId}
        presetProduct={{
          id: product.id,
          name: productDisplay.name,
          brand: brandLabel,
          imageUrl: product.imageUrl,
          productType: productTypeToFeedingType(product.category),
        }}
        onSaved={() => {
          notify.success(`${profile.name}의 섭취 기록에 추가했습니다.`);
        }}
      />
    </div>
  );
}
