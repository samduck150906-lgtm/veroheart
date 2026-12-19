import { ingredientCompatibility, ingredientCompatibilityText } from '../utils/ingredientCompatibility';
import { Heart } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import ProductThumb from './ProductThumb';
import { useStore } from '../store/useStore';
import { describeIngredientAvailability } from '../utils/productDataCompleteness';
import { isRealPetProfile, resolveProductDisplayVerdict } from '../utils/displayVerdict';
import { getProductDisplayParts } from '../utils/productDisplay';
import { gradePalette, VR } from '../lib/veroroDesign';
import { DEFAULT_USER_PET_PROFILE, type Product } from '../types';
import ProductVerificationBadge from './ProductVerificationBadge';

interface ProductRowProps {
  product: Product;
}

/**
 * 검색 결과 카드 — 디자인 핸드오프 Search 스크린의 가로형 카드.
 * 썸네일 / 브랜드+등급 / 제품명 / 찜 액션 / 적합도 한 줄.
 */
export default function ProductRow({ product }: ProductRowProps) {
  const navigate = useNavigate();
  const { profile, favorites, toggleFavorite, isLoggedIn } = useStore();
  const hasPetProfile = isLoggedIn && isRealPetProfile(profile);

  const { score, grade, canShowScore, nutrition, confirmedWarnings } = resolveProductDisplayVerdict(product, hasPetProfile ? profile : DEFAULT_USER_PET_PROFILE);
  const palette = canShowScore ? gradePalette(grade) : { fg: 'var(--text-muted)', bg: 'var(--vr-soft)' };
  const compatibility = hasPetProfile ? ingredientCompatibility(product, profile) : null;
  const isFav = favorites.includes(product.id);
  const display = getProductDisplayParts(product);

  const open = () => navigate(`/product/${product.id}`);

  return (
    <div className="vr-card" style={{ borderRadius: '16px', padding: '12px', display: 'flex', gap: '12px', position: 'relative' }}>
      <button
        type="button"
        onClick={open}
        aria-label={`${display.name} 상세 보기`}
        style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', flex: 'none' }}
      >
        <ProductThumb src={product.imageUrl} alt={display.name} monoSource={display.brand || display.name} size={74} radius={13} fontSize={19} />
      </button>

      <div style={{ flex: 1, minWidth: 0, paddingRight: 34 }}>
        <button
          type="button"
          onClick={open}
          style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'none', padding: 0, cursor: 'pointer' }}
        >
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
            {display.brand && (
              <span style={{ fontSize: '11.5px', color: VR.sub, fontWeight: 700 }}>{display.brand}</span>
            )}
            <span
              style={{
                fontSize: '11px', fontWeight: 800, padding: '1px 6px', borderRadius: '5px',
                color: palette.fg, background: palette.bg,
              }}
            >
              {canShowScore ? `${nutrition.scopeLabel} ${grade} ${score}` : describeIngredientAvailability(product).label}
            </span>
          </span>
          <span style={{
            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
            fontSize: '14px', fontWeight: 700, letterSpacing: '-0.02em',
            lineHeight: 1.35, marginTop: '2px', color: 'var(--vr-ink)',
          }}>
            {display.name}
          </span>
          {display.meta && (
            <span style={{ display: 'block', marginTop: '3px', fontSize: '11px', color: VR.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {display.meta}
            </span>
          )}
          <span style={{ display: 'block', marginTop: '6px' }}>
            <ProductVerificationBadge
              catalogSource={product.catalogSource}
              verificationStatus={product.verificationStatus}
            />
          </span>
          {product.reviewsCount > 0 && (
            <span style={{ display: 'block', fontSize: '12.5px', fontWeight: 800, marginTop: '4px', color: 'var(--vr-ink)' }}>
              ★ {product.averageRating.toFixed(1)}
              <span style={{ fontWeight: 600, color: VR.sub }}> · 리뷰 {product.reviewsCount}</span>
            </span>
          )}
        </button>

        <button type="button" aria-label={isFav ? '찜 해제' : '찜하기'} aria-pressed={isFav}
          onClick={() => toggleFavorite(product.id)}
          style={{ position: 'absolute', top: 8, right: 8, width: 40, height: 40, border: 'none', borderRadius: '50%', background: 'var(--surface)', color: isFav ? 'var(--danger-strong)' : 'var(--text-muted)', display: 'grid', placeItems: 'center', cursor: 'pointer' }}>
          <Heart size={20} fill={isFav ? 'currentColor' : 'none'} />
        </button>
        {hasPetProfile && canShowScore && <p style={{ fontSize: 12, fontWeight: 700 }}>{nutrition.scopeLabel} {score}점</p>}
        {compatibility && <p style={{ margin: '8px 0 0', fontSize: 12, fontWeight: 700 }}>{ingredientCompatibilityText(compatibility)}</p>}
        {canShowScore && nutrition.limited && <p style={{ margin: '6px 0 0', fontSize: 11.5, lineHeight: 1.5, color: VR.sub }}>{nutrition.notice}</p>}
        {!canShowScore && confirmedWarnings.length > 0 && <p role="note" style={{ margin: '6px 0 0', fontSize: 11, lineHeight: 1.5, color: 'var(--danger-strong)', overflowWrap: 'anywhere' }}>{confirmedWarnings.join(' · ')}</p>}
      </div>
    </div>
  );
}
