/**
 * 사료성분 분석 카드 — analyzeFeed(규칙 기반) 결과를 시각화.
 * 제품 상세(PDP)에서 노출. 생성형 AI를 쓰지 않고 보장성분·원재료로만 계산한다.
 */
import { Check, X, AlertTriangle, ShieldCheck, FlaskConical, Flame } from 'lucide-react';
import type { Product, UserPetProfile } from '../types';
import { analyzeFeed, type FeedGrade } from '../analysis/feedAnalysis';
import { describeIngredientAvailability } from '../utils/productDataCompleteness';
import { getNutritionPresentation } from '../analysis/nutritionReadiness';
import { resolveProductDisplayVerdict } from '../utils/displayVerdict';
import { PUBLIC_SCORES_ENABLED, SCORE_REVIEW_NOTICE } from '../analysis/scorePublicationPolicy';
import { hasRepresentativeNutrients, isMilkProduct } from '../analysis/nutritionAssessmentScope';
import { analysisReadinessNotice } from '../analysis/analysisReadiness';

const GRADE_TONE: Record<FeedGrade, { fg: string; bg: string; label: string }> = {
  'A+': { fg: '#15803D', bg: '#DCFCE7', label: '매우 우수' },
  A: { fg: '#16A34A', bg: '#DCFCE7', label: '우수' },
  B: { fg: '#65A30D', bg: '#ECFCCB', label: '양호' },
  C: { fg: '#CA8A04', bg: '#FEF9C3', label: '보통' },
  D: { fg: '#EA580C', bg: '#FFEDD5', label: '주의' },
  F: { fg: '#DC2626', bg: '#FEE2E2', label: '비추천' },
};

const MACRO_META: { key: 'protein' | 'fat' | 'carb' | 'fiber' | 'moisture' | 'ash'; label: string; color: string }[] = [
  { key: 'protein', label: '조단백질', color: '#16A34A' },
  { key: 'fat', label: '조지방', color: '#F59E0B' },
  { key: 'carb', label: 'NFE(차감 추정)', color: '#3182F6' },
  { key: 'fiber', label: '조섬유', color: '#22C55E' },
  { key: 'ash', label: '조회분', color: 'var(--pdp-ink-faint)' },
  { key: 'moisture', label: '수분', color: '#38BDF8' },
];

function ChecklistRow({ ok, label, value, neutral }: { ok: boolean; label: string; value: string; neutral?: boolean }) {
  const color = neutral ? 'var(--pdp-ink-muted)' : ok ? '#16A34A' : '#DC2626';
  const bg = neutral ? 'var(--pdp-surface-soft)' : ok ? '#DCFCE7' : '#FEE2E2';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderTop: '1px solid var(--pdp-surface-soft)' }}>
      <span style={{ width: 22, height: 22, flexShrink: 0, borderRadius: 999, background: bg, color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {neutral ? <span style={{ fontSize: 11, fontWeight: 900 }}>·</span> : ok ? <Check size={13} strokeWidth={3} /> : <X size={13} strokeWidth={3} />}
      </span>
      <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600, color: 'var(--pdp-ink-muted)' }}>{label}</span>
      <span style={{ fontSize: 13, fontWeight: 800, color }}>{value}</span>
    </div>
  );
}

export default function FeedAnalysisCard({ product, profile }: { product: Product; profile: UserPetProfile }) {
  const a = analyzeFeed(product, profile);
  const display = resolveProductDisplayVerdict(product, profile);
  const tone = GRADE_TONE[display.grade];
  const iq = a.ingredientQuality;
  const analysisReady = display.canShowScore;
  const evidencePending = a.analysisReadiness.reasonCodes.some(code => code.startsWith('label_') || code === 'multiple_current_labels');
  const nutrition = getNutritionPresentation(product.guaranteedAnalysis, product.nutrientEvidence);
  const representative = hasRepresentativeNutrients(product, ['crude_protein', 'crude_fat', 'crude_fiber', 'crude_ash', 'moisture']);
  const milk = isMilkProduct(product);
  // The score summary already displays this exact limitation; retain all actual warnings.
  const visibleCautions = a.cautions.filter(text =>
    !(nutrition.notice && text === nutrition.notice && a.summary.includes(text)) &&
    (PUBLIC_SCORES_ENABLED || !/곡물·충전제|부산물 원료 포함|합성 첨가물 의심|주의 등급 성분/.test(text)));
  if (milk || a.productType !== 'complete') return <section aria-label="제품 성분 정보" className="card" style={{ padding: 20, marginBottom: 24 }}>
    <h2>{milk ? '분유 제품 정보' : '간식·영양제 성분 정보'}</h2>
    <p>{milk ? '제조사의 조유 비율과 성장기 급여 안내를 확인해 주세요. 분말·조유 후·부피 기준 수치를 혼용하거나 일반 성체 주식 기준으로 평가하지 않습니다.' : '원재료의 기능과 알레르기 주의를 확인해 주세요. 완전사료의 단백질·지방 최소기준, 제1원료 단백질 등급, 하루 주식 급여량으로 평가하지 않습니다.'}</p>
    <p>{describeIngredientAvailability(product).detail}</p>
  </section>;

  return (
    <section
      aria-label="사료성분 분석"
      style={{ background: 'var(--pdp-surface)', borderRadius: 24, padding: 20, marginBottom: 32, boxShadow: 'var(--pdp-e2)', border: '1px solid var(--pdp-line)' }}
    >
      {/* 헤더 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 17, fontWeight: 900, color: 'var(--pdp-ink)' }}>
          <FlaskConical size={19} color="#7C3AED" /> 사료성분 분석
        </div>
        <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--pdp-ink-muted)', background: 'var(--pdp-surface-soft)', borderRadius: 999, padding: '4px 10px', whiteSpace: 'nowrap' }}>
          {nutrition.limited ? '영양 균형 미평가' : '기초 영양 지표 포함'}
        </span>
      </div>

      {/* 품질 점수 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '4px 2px 18px' }}>
        <div style={{ flexShrink: 0, textAlign: 'center' }}>
          <div data-testid="feed-display-score" style={{ fontSize: 40, fontWeight: 900, lineHeight: 1, color: analysisReady ? tone.fg : '#D97706', fontVariantNumeric: 'tabular-nums' }}>{analysisReady ? display.score : '—'}</div>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--pdp-ink-faint)', marginTop: 2 }}>{analysisReady ? '/ 100' : '검토 중'}</div>
        </div>
        <div style={{ minWidth: 0 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 12px', borderRadius: 999, background: analysisReady ? tone.bg : '#FEF3C7', color: analysisReady ? tone.fg : '#B45309', fontSize: 14, fontWeight: 900, marginBottom: 6 }}>
            {analysisReady ? `${nutrition.scopeLabel} ${display.grade}등급` : '점수 판정 보류'}
          </span>
          <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: 'var(--pdp-ink-muted)', lineHeight: 1.5 }}>{PUBLIC_SCORES_ENABLED ? a.summary : SCORE_REVIEW_NOTICE}</p>
          {evidencePending && <p role="status" style={{ fontSize: 12, lineHeight: 1.6 }}>{analysisReadinessNotice(a.analysisReadiness)}</p>}
          <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--pdp-ink-muted)', lineHeight: 1.5 }}>{nutrition.detail}</p>
        </div>
      </div>

      {/* 영양 구성 (보장성분 실측치 있을 때) */}
      {a.macros ? (
        <div style={{ background: 'var(--pdp-surface-soft)', borderRadius: 16, padding: 16, marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <span style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--pdp-ink)' }}>등록된 영양 수치 (기준·출처는 상세 근거 참고)</span>
            {a.calories && (a.calories.measured || representative) && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 800, color: '#B45309', background: '#FEF3C7', borderRadius: 999, padding: '3px 9px' }}>
                <Flame size={12} /> {a.calories.per100g} kcal/100g ({a.calories.measured ? '표시값' : '추정값'})
              </span>
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {MACRO_META.map((m) => {
              const v = a.macros![m.key];
              if (m.key === 'carb' && !representative) return null;
              const code = { protein: 'crude_protein', fat: 'crude_fat', fiber: 'crude_fiber', ash: 'crude_ash', moisture: 'moisture', carb: 'nfe' }[m.key];
              const fact = product.nutrientEvidence?.find(item => item.nutrientCode === code && item.value === v && item.basis === 'as_fed' && item.unit === 'g/100g');
              const qualifier = fact?.qualifier === 'minimum' ? '≥' : fact?.qualifier === 'maximum' ? '≤' : fact?.qualifier === 'typical' ? '약 ' : '';
              if (m.key !== 'protein' && m.key !== 'fat' && v <= 0) return null;
              return (
                <div key={m.key} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 92, flexShrink: 0, fontSize: 12.5, fontWeight: 700, color: 'var(--pdp-ink-muted)' }}>{m.label}</span>
                  <span style={{ flex: 1, height: 8, borderRadius: 999, background: 'var(--pdp-line)', overflow: 'hidden' }}>
                    <span style={{ display: 'block', width: `${Math.min(100, v)}%`, height: '100%', background: m.color, borderRadius: 999 }} />
                  </span>
                  <span style={{ width: 65, textAlign: 'right', fontSize: 12.5, fontWeight: 800, color: 'var(--pdp-ink)', fontVariantNumeric: 'tabular-nums' }}>{qualifier}{Number(v.toFixed(2))}%</span>
                </div>
              );
            })}
          </div>
          {!representative && <p style={{ fontSize: 12, lineHeight: 1.6 }}>이상·이하 표시값은 실제 함량 구성비와 다릅니다. 동일 기준의 대표 분석값이 확인되지 않아 NFE·열량 추정과 건물기준 비교는 표시하지 않습니다.</p>}
          {representative && a.macrosDMB && (
            <p style={{ margin: '12px 0 0', fontSize: 11.5, fontWeight: 600, color: 'var(--pdp-ink-muted)', lineHeight: 1.5 }}>
              건물기준(수분 제외) 조단백질 <b style={{ color: 'var(--pdp-ink)' }}>{a.macrosDMB.protein}%</b> · 조지방 <b style={{ color: 'var(--pdp-ink)' }}>{a.macrosDMB.fat}%</b>
              {a.calories?.distribution && <> · 열량 배분 단백 {a.calories.distribution.protein}% / 지방 {a.calories.distribution.fat}% / 탄수 {a.calories.distribution.carb}%</>}
            </p>
          )}
        </div>
      ) : (
        <div style={{ background: 'var(--pdp-surface-soft)', borderRadius: 16, padding: '14px 16px', marginBottom: 14, fontSize: 12.5, fontWeight: 600, color: 'var(--pdp-ink-muted)', lineHeight: 1.5 }}>
          {nutrition.alternateBasisNotice || (a.hasNutritionData || nutrition.hasLabelEvidence ? '영양 수치가 일부만 등록되어 영양 균형을 계산하지 않았습니다.' : '라벨의 영양 수치(조단백·조지방 등)가 등록되지 않았습니다.')}
        </div>
      )}

      {/* AAFCO 배지 */}
      {a.aafco.evaluated && (
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 12, marginBottom: 14,
            background: a.aafco.passed ? '#ECFDF5' : '#FEF2F2', color: a.aafco.passed ? '#15803D' : '#B91C1C',
          }}
        >
          {a.aafco.passed ? <ShieldCheck size={16} /> : <AlertTriangle size={16} />}
          <span style={{ fontSize: 12.5, fontWeight: 800 }}>
            {a.aafco.label} 단백질·지방 참고 기준 {a.aafco.passed ? '이상' : '미만'}
          </span>
        </div>
      )}

      {/* 원료 품질 체크리스트 */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--pdp-ink)', marginBottom: 2 }}>원료 구성 정보</div>
        {iq.total === 0 ? (
          // 원재료 데이터 미등록 시 빨간 X("아니오"/"없음")로 미포함을 단정하지 않는다.
          // 데이터 부족과 실제 미포함은 다르다 → 중립 안내로 표시.
          <div
            style={{
              display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 8, padding: '12px 14px',
              borderRadius: 12, background: 'var(--pdp-surface-soft)', color: 'var(--pdp-ink-muted)',
              fontSize: 12.5, fontWeight: 600, lineHeight: 1.55,
            }}
          >
            <span style={{ flexShrink: 0, fontSize: 13, fontWeight: 900, marginTop: 1 }}>·</span>
            <span>
              {describeIngredientAvailability(product).detail}
            </span>
          </div>
        ) : (
          <>
            <ChecklistRow neutral ok={iq.firstIsAnimalProtein} label="제1원료 표기" value={iq.firstIngredient ?? '확인 필요'} />
            <ChecklistRow neutral ok={iq.animalProteins.length > 0} label="동물성 단백질 원료" value={`${iq.animalProteins.length}종`} />
            <ChecklistRow neutral ok label="첨가물 이름 대조" value={`${iq.artificial.length}개 · 함량·용도 별도 확인`} />
            <ChecklistRow neutral ok label="부산물 표기" value={iq.byProducts.length === 0 ? '확인 범위에서 미확인' : '포함 · 품질 단정 불가'} />
            <ChecklistRow neutral ok label="곡물 등 원료 표기" value={`${iq.fillers.length}개 · 위해성 판정 아님`} />
            <ChecklistRow neutral ok={iq.functional.length > 0} label="기능성 원료(유산균·오메가 등)" value={iq.functional.length > 0 ? `${iq.functional.length}종` : '미확인'} />
            <ChecklistRow neutral ok label="일반 / 주의 / 위험 성분" value={`${iq.safeCount} / ${iq.cautionCount} / ${iq.dangerCount}`} />
          </>
        )}
      </div>

      {/* 좋은 점 / 주의할 점 */}
      {PUBLIC_SCORES_ENABLED && a.positives.length > 0 && (
        <div style={{ background: '#F0FDF4', borderRadius: 14, padding: 14, marginBottom: 10 }}>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: '#15803D', marginBottom: 8 }}>좋은 점</div>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {a.positives.map((t, i) => (
              <li key={i} style={{ display: 'flex', gap: 8, fontSize: 13, fontWeight: 600, color: '#166534', lineHeight: 1.5 }}>
                <Check size={15} strokeWidth={2.6} style={{ flexShrink: 0, marginTop: 1 }} /> <span>{t}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {visibleCautions.length > 0 && (
        <div style={{ background: '#FFF7ED', borderRadius: 14, padding: 14, marginBottom: 10 }}>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: '#C2410C', marginBottom: 8 }}>주의할 점</div>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {visibleCautions.map((t, i) => (
              <li key={i} style={{ display: 'flex', gap: 8, fontSize: 13, fontWeight: 600, color: '#9A3412', lineHeight: 1.5 }}>
                <AlertTriangle size={15} strokeWidth={2.4} style={{ flexShrink: 0, marginTop: 1 }} /> <span>{t}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p style={{ margin: '6px 2px 0', fontSize: 11, fontWeight: 600, color: 'var(--pdp-ink-faint)', lineHeight: 1.5 }}>{a.disclaimer}</p>
    </section>
  );
}
