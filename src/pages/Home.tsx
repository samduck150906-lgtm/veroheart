import { Heart } from 'lucide-react';
import { ingredientCompatibilityText } from '../utils/ingredientCompatibility';
import { useEffect, useMemo, useState } from 'react';
import { PageMetadata as Helmet } from '../components/RouteMetadata';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store/useStore';
import ProductThumb from '../components/ProductThumb';
import { isRealPetProfile, resolveProductDisplayVerdict } from '../utils/displayVerdict';
import PetCompatibilityPrompt from '../components/PetCompatibilityPrompt';
import { normalizeProductDisplayName, resolveBrandLabel } from '../utils/productDisplay';
import { gradePalette, VR } from '../lib/veroroDesign';
import { useProductCategories } from '../lib/productCategories';
import { PUBLIC_SCORES_ENABLED, SCORE_REVIEW_NOTICE } from '../analysis/scorePublicationPolicy';
import { HOME_RECOMMENDATION_MIN_SCORE } from '../lib/homeRecommendations';
import { useHomeRecommendations } from '../hooks/useHomeRecommendations';
import { describeIngredientAvailability } from '../utils/productDataCompleteness';
import type { PetSafetyScan } from '../utils/petSafety';
import { DEFAULT_USER_PET_PROFILE, type Product } from '../types';

// 카테고리 목록·순서는 관리자 콘솔(카테고리 관리)이 단일 원본이다.
// name 은 DB products.main_category 값과 글자 그대로 대조된다.
// 부제는 등록 건수 대신 카테고리가 무엇인지 알려 준다. 건수는 보호자에게 의미가 없고,
// DB 가 작아 보이는 역효과만 있었다.

export default function Home() {
  const { profile, recentViews, isLoggedIn, catalogRevision, catalogError, favorites, toggleFavorite } = useStore();
  const navigate = useNavigate();
  const [productQuery, setProductQuery] = useState('');
  const categories = useProductCategories();
  const hasPetProfile = isLoggedIn && isRealPetProfile(profile);

  const [safetyScan, setSafetyScan] = useState<PetSafetyScan | null>(null);
  useEffect(() => {
    if (!hasPetProfile || recentViews.length === 0) {
      setSafetyScan(null);
      return;
    }
    let cancelled = false;
    import('../utils/petSafety').then(({ scanIngredientRisks }) => {
      if (!cancelled) setSafetyScan(scanIngredientRisks(recentViews, profile));
    });
    return () => {
      cancelled = true;
    };
  }, [recentViews, profile, hasPetProfile]);

  const petLabel = isLoggedIn && profile.name ? profile.name : '우리 아이';

  const recommendations = useHomeRecommendations(profile, isLoggedIn, catalogRevision);

  /** 최근 본 제품에서 걸린 성분들 — 위험/주의 두 단계로 나눠 보여준다 */
  const alertRows = useMemo(() => {
    if (!hasPetProfile || !safetyScan) return [];
    const dangerSet = new Set(safetyScan.dangerNames);
    return safetyScan.flagged
      .flatMap((f) =>
        f.hits.map((hit) => ({
          key: `${f.id}-${hit}`,
          productId: f.id,
          level: dangerSet.has(hit) ? '위험' : '주의',
          ingredient: hit,
          product: f.name,
        }))
      )
      .slice(0, 3);
  }, [safetyScan, hasPetProfile]);

  const openProduct = (id: string) => navigate(`/product/${id}`);
  const favoriteButton = (id: string) => <button type="button" aria-label={favorites.includes(id) ? '찜 해제' : '찜하기'} aria-pressed={favorites.includes(id)}
    onClick={() => toggleFavorite(id)} style={{ position: 'absolute', top: 6, right: 6, width: 34, height: 34, display: 'grid', placeItems: 'center', border: 'none', borderRadius: '50%', background: 'var(--surface)', color: favorites.includes(id) ? 'var(--danger-strong)' : 'var(--text-muted)', cursor: 'pointer' }}><Heart size={18} fill={favorites.includes(id) ? 'currentColor' : 'none'} /></button>;

  const goCategory = (category: string) =>
    navigate({ pathname: '/search', search: `?category=${encodeURIComponent(category)}` });

  const gradeOf = (product: Product) => resolveProductDisplayVerdict(product, hasPetProfile ? profile : DEFAULT_USER_PET_PROFILE);

  return (
    <div style={{ padding: '6px 0 28px' }}>
      <Helmet>
        <title>베로로 — 사료·간식·영양제 성분 분석</title>
        <meta name="description" content="반려동물 사료·간식·영양제의 원재료와 성분을 분석하고, 먹은 제품을 기록해 주세요." />
      </Helmet>

      {catalogError && <p role="alert" style={{ padding: 14, borderRadius: 12, background: 'var(--caution-bg)', lineHeight: 1.5 }}>{catalogError}</p>}

      <h1 style={{ margin: '14px 0 4px', fontSize: '29px', fontWeight: 800, letterSpacing: '-0.045em', lineHeight: 1.18 }}>
        우리 아이에게<br />맞는지 확인해 주세요
      </h1>
      <p style={{ margin: '0 0 18px', fontSize: '14px', color: VR.muted, lineHeight: 1.5 }}>
        등록된 원료·영양 정보와 확인이 필요한 항목을 안내합니다. 제품마다 확인 범위가 다릅니다.
      </p>

      <form role="search" onSubmit={event => {
        event.preventDefault();
        const query = productQuery.trim();
        if (query) navigate(`/search?q=${encodeURIComponent(query)}`);
      }} style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
        <input aria-label="제품명 또는 브랜드 검색" value={productQuery} onChange={event => setProductQuery(event.target.value)}
          placeholder="제품명·브랜드로 찾아보세요" maxLength={200}
          style={{ flex: 1, minWidth: 0, padding: 14, borderRadius: 14, border: '1px solid var(--border)', fontSize: 16 }} />
        <button type="submit" disabled={!productQuery.trim()} style={{ padding: '12px 18px', borderRadius: 14, border: '1px solid var(--border)' }}>검색</button>
      </form>

      {/* 1순위 액션 — 바코드 스캔 */}
      <button
        type="button"
        onClick={() => navigate('/scan')}
        className="vr-sheen"
        style={{
          width: '100%', border: 'none', textAlign: 'left', cursor: 'pointer',
          background: 'var(--vr-yellow)', borderRadius: '20px', padding: '20px',
          display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '14px',
        }}
      >
        <span style={{
          width: '52px', height: '52px', borderRadius: '15px', background: '#15150F', flex: 'none',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#FFD90A" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M3 7V4h3M21 7V4h-3M3 17v3h3M21 17v3h-3" />
            <path d="M7 8v8M11 8v8M15 8v8M18 8v8" strokeWidth="1.6" />
          </svg>
        </span>
        <span style={{ position: 'relative' }}>
          <span style={{ display: 'block', fontSize: '19px', fontWeight: 800, letterSpacing: '-0.03em', color: '#15150F' }}>
            바코드 스캔하기
          </span>
          <span style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#6B5C00', marginTop: '2px' }}>
            바코드로 등록된 제품의 성분 정보 확인
          </span>
        </span>
      </button>

      <section aria-label="제품 카테고리" style={{ marginBottom: 22 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', margin: '6px 0 12px' }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>카테고리로 찾아보기</h2>
        <button type="button" onClick={() => navigate('/search')}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: VR.sub, fontSize: 12, padding: 8 }}>
          전체 제품 보기 →
        </button>
      </div>
      <div style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${Math.min(3, Math.max(1, categories.length))}, 1fr)`,
        gap: '9px',
      }}>
        {categories.map(({ name, hint }) => (
          <button
            key={name}
            type="button"
            onClick={() => goCategory(name)}
            style={{
              background: 'var(--vr-soft)', borderRadius: '15px', padding: '16px 12px',
              border: '1px solid var(--border)', cursor: 'pointer', textAlign: 'left', minHeight: 104,
            }}
          >
            <span aria-hidden="true" style={{ display: 'block', fontSize: 24, marginBottom: 8 }}>
              {name === '사료' ? '🥣' : name === '간식' ? '🦴' : name === '영양제' ? '💊' : '🐾'}
            </span>
            <span style={{ display: 'block', fontSize: '15px', fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--vr-ink)' }}>
              {name}
            </span>
            {hint && (
              <span style={{ display: 'block', fontSize: '11.5px', color: VR.sub, marginTop: '3px', fontWeight: 600 }}>
                {hint}
              </span>
            )}
          </button>
        ))}
      </div>
      </section>

      {/* 최근 본 제품에서 걸린 성분 */}
      {alertRows.length > 0 && (
        <section aria-label="최근 본 제품 주의 성분"
          style={{
            width: '100%', textAlign: 'left', cursor: 'pointer',
            border: '1.5px solid var(--danger-line)', background: 'var(--danger-bg)',
            borderRadius: '18px', padding: '16px', marginBottom: '24px',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span
              className="vr-pulse"
              style={{
                width: '22px', height: '22px', borderRadius: '50%', background: 'var(--danger-strong)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: '#fff', fontSize: '13px', fontWeight: 800, flex: 'none',
              }}
            >
              !
            </span>
            <span style={{ fontSize: '14.5px', fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--vr-ink)' }}>
              최근 본 제품에서 주의 성분 {alertRows.length}건
            </span>
          </span>

          <span style={{ display: 'flex', flexDirection: 'column', gap: '7px', marginTop: '11px' }}>
            {alertRows.map((row) => (
              <button type="button" key={row.key} onClick={() => navigate(`/analysis?productId=${encodeURIComponent(row.productId)}`)} aria-label={`${row.product} ${row.ingredient} 분석 보기`} style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'var(--surface)', border: 0, cursor: 'pointer', textAlign: 'left', borderRadius: '11px', padding: '9px 11px' }}>
                <span style={{
                  fontSize: '11px', fontWeight: 800, color: 'var(--danger-strong)', background: 'var(--danger-bg)',
                  padding: '2px 6px', borderRadius: '5px', flex: 'none',
                }}>
                  {row.level}
                </span>
                <span style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--vr-ink)' }}>{row.ingredient}</span>
                <span style={{
                  fontSize: '11.5px', color: VR.sub, marginLeft: 'auto', minWidth: 0,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  {row.product}
                </span>
              </button>
            ))}
          </span>

          <span style={{ display: 'block', marginTop: '11px', fontSize: '12.5px', fontWeight: 800, color: 'var(--danger-strong)' }}>
            {petLabel} 프로필 기준으로 다시 확인했습니다 →
          </span>
        </section>
      )}

      {/* 최근 본 상품 */}
      {recentViews.length > 0 && (
        <section>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '11px' }}>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, letterSpacing: '-0.03em' }}>최근 본 상품</h2>
            <button
              type="button"
              onClick={() => navigate('/recent')}
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '12.5px', fontWeight: 700, color: VR.sub }}
            >
              더 보기
            </button>
          </div>
          <div className="vr-rail vr-bleed" style={{ padding: '0 16px 4px', marginBottom: '24px' }}>
            {recentViews.slice(0, 8).map((p) => {
              const { grade, canShowScore, nutrition } = gradeOf(p);
              const palette = canShowScore ? gradePalette(grade) : { fg: 'var(--text-muted)', bg: 'var(--vr-soft)' };
              return (
                <div key={p.id} style={{ width: 132, flex: 'none', position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => openProduct(p.id)}
                  style={{ width: '132px', flex: 'none', border: 'none', background: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
                >
                  <span style={{ position: 'relative', display: 'block' }}>
                    <ProductThumb src={p.imageUrl} alt={p.name} monoSource={resolveBrandLabel(p) || p.name} height={132} radius={15} fontSize={26} />
                    <span
                      className="vr-grade-pill"
                      style={{ position: 'absolute', left: '8px', top: '8px', color: palette.fg, background: palette.bg }}
                    >
                      {canShowScore ? `참고 ${grade}` : describeIngredientAvailability(p).label}
                    </span>
                  </span>
                  <span style={{ display: 'block', fontSize: '11.5px', color: VR.sub, fontWeight: 700, marginTop: '8px' }}>{resolveBrandLabel(p)}</span>
                  <span className="line-clamp-2" style={{ display: 'block', fontSize: '13px', fontWeight: 700, lineHeight: 1.35, letterSpacing: '-0.02em', color: 'var(--vr-ink)' }}>
                    {normalizeProductDisplayName(p)}
                  </span>
                  {canShowScore && <span style={{ display: 'block', fontSize: 11, lineHeight: 1.5, color: VR.sub }}>{nutrition.scopeLabel}{nutrition.limited ? ' · 영양 균형 미평가' : ''}</span>}
                </button>
                {favoriteButton(p.id)}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 프로필 기반 추천 */}
      {!recommendations.enabled && (
        <div style={{ marginBottom: '24px' }}><PetCompatibilityPrompt /></div>
      )}
      {recommendations.enabled && (
        <section aria-labelledby="home-recommendations-title" aria-busy={recommendations.status === 'loading'} style={{ marginBottom: '24px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '8px' }}>
            <h2 id="home-recommendations-title" style={{ margin: 0, fontSize: '18px', fontWeight: 800, letterSpacing: '-0.03em' }}>
              {petLabel} 기준 참고 제품
            </h2>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: VR.sub }}>{PUBLIC_SCORES_ENABLED ? `궁합 점수 ${HOME_RECOMMENDATION_MIN_SCORE}점 이상` : '등록 원료 대조 기준'}</span>
          </div>
          <p style={{ margin: '0 0 12px', fontSize: '12px', color: VR.sub, lineHeight: 1.5 }}>
            {PUBLIC_SCORES_ENABLED ? '등록된 원료·프로필을 바탕으로 계산한 참고 점수입니다.' : '등록 회피원료와 원료별 주의 정보를 대조한 비율입니다.'}
          </p>
          {recommendations.status === 'loading' && <p role="status" style={{ fontSize: '13px', color: VR.sub }}>프로필에 맞는 제품을 찾고 있습니다.</p>}
          {recommendations.status === 'error' && (
            <div role="status">
              <p style={{ fontSize: '13px', color: VR.sub }}>추천 제품을 불러오지 못했습니다.</p>
              <button type="button" className="btn btn-outline" onClick={recommendations.retry}>다시 시도</button>
            </div>
          )}
          {recommendations.status === 'ready' && recommendations.items.length === 0 && (
            <p role="status" style={{ fontSize: '13px', color: VR.sub, lineHeight: 1.6 }}>
              {PUBLIC_SCORES_ENABLED ? `분석 근거를 확인할 수 있는 제품 중 궁합 점수 ${HOME_RECOMMENDATION_MIN_SCORE}점 이상인 제품이 없습니다.` : SCORE_REVIEW_NOTICE}
            </p>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
            {recommendations.items.map(({ product, verdict, compatibility }) => {
              const palette = gradePalette(verdict.grade);
              return (
                <div key={product.id} style={{ position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => openProduct(product.id)}
                  className="vr-card"
                  style={{
                    display: 'flex', alignItems: 'center', gap: '12px', padding: '11px 45px 11px 11px',
                    cursor: 'pointer', textAlign: 'left', width: '100%',
                  }}
                >
                  <ProductThumb src={product.imageUrl} alt={product.name} monoSource={resolveBrandLabel(product) || product.name} size={58} radius={12} fontSize={16} />
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ display: 'block', fontSize: '11.5px', color: VR.sub, fontWeight: 700 }}>{resolveBrandLabel(product)}</span>
                    <span style={{
                      display: 'block', fontSize: '14px', fontWeight: 700, letterSpacing: '-0.02em',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--vr-ink)',
                    }}>
                      {normalizeProductDisplayName(product)}
                    </span>
                    <span style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--safe-strong)', marginTop: '3px' }}>
                      {compatibility ? <span>{ingredientCompatibilityText(compatibility)}</span> : <><span>{petLabel} 기준 궁합 점수 {verdict.score}점</span><span> · {verdict.nutrition.scopeLabel}</span></>}
                    </span>
                    {verdict.nutrition.limited && <span style={{ display: 'block', fontSize: 11.5, lineHeight: 1.5, color: VR.sub }}>{verdict.nutrition.notice}</span>}
                  </span>
                  {verdict.canShowScore && <span style={{
                    width: '38px', height: '38px', borderRadius: '11px', flex: 'none',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: '16px', fontWeight: 800, color: palette.fg, background: palette.bg,
                  }}>
                    {verdict.grade}
                  </span>}
                </button>
                {favoriteButton(product.id)}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <button type="button" className="btn btn-outline" onClick={() => navigate('/search')}
        style={{ width: '100%', marginBottom: 24 }}>
        전체 제품 찾아보기
      </button>

      {/* 성향 테스트 진입 */}
      <button
        type="button"
        onClick={() => navigate('/event/personality-quiz')}
        style={{
          width: '100%', border: 'none', cursor: 'pointer', textAlign: 'left',
          borderRadius: '18px', background: 'var(--vr-inverse)', padding: '18px',
          display: 'flex', alignItems: 'center', gap: '12px',
        }}
      >
        <span style={{ flex: 1 }}>
          <span style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#FFD90A', letterSpacing: '0.04em' }}>성향 테스트</span>
          <span style={{ display: 'block', fontSize: '17px', fontWeight: 800, color: 'var(--vr-on-inverse)', letterSpacing: '-0.03em', marginTop: '3px' }}>
            우리 아이 성향 테스트 8문항
          </span>
          <span style={{ display: 'block', fontSize: '12.5px', color: 'var(--vr-on-inverse-sub)', marginTop: '3px' }}>
            관찰한 행동을 정리해 보세요 · 영양 적합성 판정과는 별개입니다
          </span>
        </span>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFD90A" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
    </div>
  );
}
