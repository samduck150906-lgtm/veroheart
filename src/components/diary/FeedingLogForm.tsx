import { getProductDisplayParts, normalizeProductDisplayName } from '../../utils/productDisplay';
import ProductThumb from '../ProductThumb';
import { measure } from '../../lib/measurement';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, X, Check, FlaskConical, Camera, Trash2, PawPrint } from 'lucide-react';
import BottomSheet from '../BottomSheet';
import { searchDiaryProducts, getVisibleProductsByIds, createFeedingLog, updateFeedingLog, uploadFeedingLogPhoto, removeUnattachedFeedingPhoto } from '../../lib/supabase';
import { useStore } from '../../store/useStore';
import { notify } from '../../store/useNotification';
import type {
  FeedingLogInput,
  FeedingProductType,
  MealPeriod,
  PetFeedingLog,
  Product,
  UserPetProfile,
} from '../../types';
import {
  FEEDING_TYPE_OPTIONS,
  MEAL_PERIOD_OPTIONS,
  PREFERENCE_OPTIONS,
  UNIT_OPTIONS,
  feedingTypeMeta,
  defaultMealPeriod,
  nowTimeHHMM,
  toDateKey,
} from './feedingConstants';

export interface PresetProduct {
  id: string;
  name: string;
  brand: string;
  imageUrl: string;
  productType: FeedingProductType;
}

interface FeedingLogFormProps {
  isOpen: boolean;
  onClose: () => void;
  pets: UserPetProfile[];
  initialPetId: string | null;
  editingLog?: PetFeedingLog | null;
  /** 생성 시 초기 날짜 'YYYY-MM-DD' */
  initialDate?: string;
  /** PDP 등에서 제품을 미리 지정 */
  presetProduct?: PresetProduct | null;
  /** 기존 기록을 바탕으로 "다시 기록"(제품·급여량·단위·유형을 새 기록으로 복제) */
  presetLog?: PetFeedingLog | null;
  userId: string | null;
  onSaved: (log: PetFeedingLog) => void;
}

type SelectedProduct = { id: string; name: string; brand: string; imageUrl: string };
const NO_SAVED_PRODUCTS: string[] = [];


export default function FeedingLogForm({
  isOpen,
  onClose,
  pets,
  initialPetId,
  editingLog,
  initialDate,
  presetProduct,
  presetLog,
  userId,
  onSaved,
}: FeedingLogFormProps) {
  const navigate = useNavigate();
  const isEditing = Boolean(editingLog);
  const { favorites = NO_SAVED_PRODUCTS } = useStore();

  const [petId, setPetId] = useState<string | null>(initialPetId);
  const [productType, setProductType] = useState<FeedingProductType>('food');
  const [selectedProduct, setSelectedProduct] = useState<SelectedProduct | null>(null);
  const [customMode, setCustomMode] = useState(false);
  const [customName, setCustomName] = useState('');
  const [date, setDate] = useState<string>(initialDate ?? toDateKey(new Date()));
  const [time, setTime] = useState<string>('');
  const [mealPeriod, setMealPeriod] = useState<MealPeriod | null>(null);
  const [amount, setAmount] = useState<string>('');
  const [unit, setUnit] = useState<string>('g');
  const [customUnit, setCustomUnit] = useState<string>('');
  const [memo, setMemo] = useState<string>('');
  const [preference, setPreference] = useState<number | null>(null);
  const [reaction, setReaction] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string>('');
  /** 선택한 원본 파일 — 저장 시 Storage 업로드용(imageUrl은 미리보기/폴백) */
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const saveInFlight = useRef(false);
  const saveRequest = useRef<{ fingerprint: string; id: string } | null>(null);

  // 제품 검색
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Product[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 시트가 열릴 때(또는 편집 대상/프리셋이 바뀔 때) 폼 상태 초기화
  useEffect(() => {
    if (!isOpen) return;
    saveRequest.current = null;
    if (editingLog) {
      setPetId(editingLog.petId);
      setProductType(editingLog.productType);
      setCustomMode(editingLog.isCustomProduct);
      setCustomName(editingLog.customProductName ?? '');
      setSelectedProduct(
        editingLog.product && !editingLog.isCustomProduct
          ? {
              id: editingLog.product.id,
              name: editingLog.product.name,
              brand: editingLog.product.brand,
              imageUrl: editingLog.product.imageUrl,
            }
          : null,
      );
      setDate(editingLog.feedingDate);
      setTime(editingLog.feedingTime ?? '');
      setMealPeriod(editingLog.mealPeriod ?? defaultMealPeriod(editingLog.feedingTime));
      setAmount(editingLog.amount != null ? String(editingLog.amount) : '');
      if (editingLog.unit && !UNIT_OPTIONS.includes(editingLog.unit as (typeof UNIT_OPTIONS)[number])) {
        setUnit('__custom__');
        setCustomUnit(editingLog.unit);
      } else {
        setUnit(editingLog.unit ?? 'g');
        setCustomUnit('');
      }
      setMemo(editingLog.memo ?? '');
      setPreference(editingLog.preferenceLevel);
      setReaction(editingLog.reactionNote ?? '');
      setImageUrl(editingLog.imageUrl ?? '');
      setPhotoFile(null);
    } else {
      // 생성 모드 — 공통 기본값
      setPetId(initialPetId);
      setDate(initialDate ?? toDateKey(new Date()));
      setTime('');
      setMealPeriod((presetLog?.productType ?? presetProduct?.productType) === 'snack' ? 'snack' : defaultMealPeriod(nowTimeHHMM()));
      setMemo('');
      setPreference(null);
      setReaction('');
      setImageUrl('');
      setPhotoFile(null);
      setSearchQuery('');
      setSearchResults([]);

      const applyUnit = (u: string | null) => {
        if (u && !UNIT_OPTIONS.includes(u as (typeof UNIT_OPTIONS)[number])) {
          setUnit('__custom__');
          setCustomUnit(u);
        } else {
          setUnit(u ?? 'g');
          setCustomUnit('');
        }
      };

      if (presetLog) {
        // "다시 기록" — 제품·유형·급여량·단위를 복제(날짜/시간은 새로)
        setProductType(presetLog.productType);
        setCustomMode(presetLog.isCustomProduct);
        setCustomName(presetLog.customProductName ?? '');
        setSelectedProduct(
          presetLog.product && !presetLog.isCustomProduct
            ? { id: presetLog.product.id, name: presetLog.product.name, brand: presetLog.product.brand, imageUrl: presetLog.product.imageUrl }
            : null,
        );
        setAmount(presetLog.amount != null ? String(presetLog.amount) : '');
        applyUnit(presetLog.unit);
      } else if (presetProduct) {
        setProductType(presetProduct.productType);
        setCustomMode(false);
        setCustomName('');
        setSelectedProduct({
          id: presetProduct.id,
          name: presetProduct.name,
          brand: presetProduct.brand,
          imageUrl: presetProduct.imageUrl,
        });
        setAmount('');
        applyUnit('g');
      } else {
        setProductType('food');
        setCustomMode(false);
        setCustomName('');
        setSelectedProduct(null);
        setAmount('');
        applyUnit('g');
      }
    }
  }, [isOpen, editingLog, presetProduct, presetLog, initialPetId, initialDate]);

  // 제품 검색(디바운스) — 공식 유형 + 검색 모드에서만
  const searchType = feedingTypeMeta(productType).searchType;
  useEffect(() => {
    if (!isOpen) return;
    if (productType === 'custom' || customMode) return;
    if (!searchType || selectedProduct) return;
    const q = searchQuery.trim();
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearchLoading(true);
      setSearchError(false);
      try {
        const res = q ? await searchDiaryProducts(q, searchType)
          : (userId && favorites.length ? await getVisibleProductsByIds(favorites) : []).filter(p => p.category === searchType);
        if (!cancelled) setSearchResults(res);
      } catch (e) {
        console.error(e);
        if (!cancelled) { setSearchResults([]); setSearchError(true); }
      } finally {
        if (!cancelled) setSearchLoading(false);
      }
    }, q ? 350 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [searchQuery, searchType, productType, customMode, isOpen, userId, favorites, selectedProduct]);

  const isCustomProduct = productType === 'custom' || customMode;
  const resolvedUnit = unit === '__custom__' ? customUnit.trim() : unit;

  const canSave = useMemo(() => {
    if (!petId || !mealPeriod) return false;
    if (isCustomProduct) return customName.trim().length > 0;
    return Boolean(selectedProduct);
  }, [petId, mealPeriod, isCustomProduct, customName, selectedProduct]);

  const handleSelectType = (t: FeedingProductType) => {
    setProductType(t);
    setSelectedProduct(null);
    setSearchQuery('');
    setSearchResults([]);
    setCustomMode(t === 'custom');
    if (t === 'snack') setMealPeriod('snack');
  };

  const handlePickProduct = (p: Product) => {
    setSelectedProduct({ id: p.id, name: normalizeProductDisplayName(p), brand: p.brand, imageUrl: p.imageUrl });
    setCustomMode(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 900 * 1024) {
      notify.warning('900KB 이하의 사진을 선택해 주세요.');
      e.target.value = '';
      return;
    }
    // 미리보기는 data URL, 실제 저장은 handleSave에서 Storage 업로드
    setPhotoFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setImageUrl(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSave = async () => {
    if (!canSave || isSaving || saveInFlight.current) return;
    if (!userId) {
      navigate('/login');
      return;
    }
    if (!petId) return;

    // 급여량: 입력에서 첫 번째 숫자만 추출한다. 전체에서 숫자 외 문자를 지우는
    // 방식은 "약간"→0, "50~60"→5060 같은 잘못된 값을 조용히 저장했다.
    const amountMatch = amount.trim().match(/\d*\.?\d+/);
    const parsedAmount = amountMatch ? Number.parseFloat(amountMatch[0]) : NaN;

    saveInFlight.current = true;
    const feedingDate = date || editingLog?.feedingDate || initialDate || toDateKey(new Date());
    const fingerprint = JSON.stringify([petId, selectedProduct?.id, productType, customName, isCustomProduct, feedingDate, time, mealPeriod, amount, resolvedUnit, memo, preference, reaction, imageUrl]);
    if (saveRequest.current?.fingerprint !== fingerprint) saveRequest.current = { fingerprint, id: crypto.randomUUID() };
    const requestId = saveRequest.current.id;
    setIsSaving(true);
    let uploadedPath: string | null = null;
    try {
      // Store only private object paths; upload failure leaves the form editable.
      let savedImageUrl: string | null = imageUrl || null;
      if (photoFile) {
        const uploaded = await uploadFeedingLogPhoto(userId, photoFile, requestId);
        if (!uploaded) { notify.error('사진 업로드에 실패했습니다. 다시 시도해 주세요.'); return; }
        uploadedPath = uploaded;
        savedImageUrl = uploaded;
      }

      const input: FeedingLogInput = {
        petId,
        productId: isCustomProduct ? null : selectedProduct?.id ?? null,
        productType,
        customProductName: isCustomProduct ? customName.trim() : null,
        isCustomProduct,
        feedingDate,
        feedingTime: time || null,
        mealPeriod,
        amount: Number.isFinite(parsedAmount) ? parsedAmount : null,
        unit: resolvedUnit || null,
        memo: memo.trim() || null,
        preferenceLevel: preference,
        reactionNote: reaction.trim() || null,
        imageUrl: savedImageUrl,
      };

      const saved = editingLog
        ? await updateFeedingLog(editingLog.id, userId, input)
        : await createFeedingLog(userId, input, requestId);
      if (saved) {
        measure('diary_entry_saved', { source: 'diary', outcome: 'saved' }, requestId);
        uploadedPath = null;
        notify.success(isEditing ? '기록을 수정했습니다.' : '섭취 기록을 저장했습니다.');
        onSaved(saved);
        onClose();
      }
    } catch {
      notify.error('기록을 저장하지 못했습니다. 입력을 유지했습니다. 다시 저장해 주세요.');
    } finally {
      try { if (uploadedPath) await removeUnattachedFeedingPhoto(userId, uploadedPath); }
      catch { notify.warning('임시 사진 정리를 다시 확인해야 합니다. 기록 입력은 유지됩니다.'); }
      finally { setIsSaving(false); saveInFlight.current = false; }
    }
  };

  const sectionLabel: React.CSSProperties = {
    fontSize: '12px',
    fontWeight: 800,
    color: 'var(--text-muted)',
    marginBottom: '8px',
    letterSpacing: '0.02em',
    display: 'block',
  };
  const fieldInput: React.CSSProperties = {
    width: '100%',
    padding: '12px 14px',
    borderRadius: '12px',
    border: '1px solid var(--line)',
    fontSize: '15px',
    outline: 'none',
    boxSizing: 'border-box',
    background: 'var(--surface-elevated)',
    color: 'var(--text-dark)',
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? '섭취 기록 수정' : '섭취 기록 추가'}
      maxHeight="92vh"
      footer={
        <button
          type="button"
          onClick={handleSave}
          disabled={!canSave || isSaving}
          className="ui-press"
          style={{
            width: '100%',
            minHeight: '52px',
            padding: '16px',
            borderRadius: '16px',
            border: 'none',
            fontWeight: 800,
            fontSize: '16px',
            cursor: !canSave || isSaving ? 'not-allowed' : 'pointer',
            opacity: !canSave || isSaving ? 0.55 : 1,
            background: 'var(--primary)',
            color: '#15150F',
          }}
        >
          {isSaving ? '저장 중…' : isEditing ? '수정 저장' : '기록 저장'}
        </button>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {/* 반려동물 선택 */}
        {pets.length > 0 && (
          <div>
            <label style={sectionLabel}>
              <PawPrint size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
              반려동물
            </label>
            <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '4px' }}>
              {pets.map((p) => {
                const active = petId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPetId(p.id)}
                    style={{
                      flexShrink: 0,
                      minHeight: '44px',
                      padding: '8px 14px',
                      borderRadius: '999px',
                      border: active ? '2px solid var(--primary)' : '1px solid var(--line)',
                      background: active ? 'rgba(250, 204, 21, 0.18)' : 'var(--surface-elevated)',
                      color: active ? 'var(--primary-dark)' : 'var(--text-muted)',
                      fontWeight: 700,
                      fontSize: '14px',
                      cursor: 'pointer',
                    }}
                  >
                    {p.species === 'Cat' ? '🐱' : '🐶'} {p.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 제품 유형 */}
        <div>
          <label style={sectionLabel}>제품 유형</label>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {FEEDING_TYPE_OPTIONS.map((t) => {
              const active = productType === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => handleSelectType(t.value)}
                  style={{
                    minHeight: '44px',
                    padding: '10px 16px',
                    borderRadius: '12px',
                    border: active ? 'none' : '1px solid var(--line)',
                    background: active ? t.bg : 'var(--surface-elevated)',
                    color: active ? t.color : 'var(--text-muted)',
                    fontWeight: 800,
                    fontSize: '14px',
                    cursor: 'pointer',
                  }}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 제품 선택 (공식 검색 or 직접 입력) */}
        <div>
          <label style={sectionLabel}>제품</label>

          {isCustomProduct ? (
            <div>
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="제품명을 직접 입력하세요"
                style={fieldInput}
              />
              {productType !== 'custom' && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomMode(false);
                    setCustomName('');
                  }}
                  className="ui-text-button"
                  style={{ marginTop: '8px', padding: 0 }}
                >
                  <Search size={13} /> 등록된 제품에서 검색
                </button>
              )}
            </div>
          ) : selectedProduct ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                padding: '12px',
                borderRadius: '14px',
                border: '1px solid var(--line)',
                background: 'var(--surface-alt)',
              }}
            >
              <ProductThumb
                src={selectedProduct.imageUrl}
                alt={selectedProduct.name}
                monoSource={selectedProduct.brand || selectedProduct.name}
                size={48} radius={10} style={{ flexShrink: 0 }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>{selectedProduct.brand}</div>
                <div
                  className="line-clamp-2"
                  style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-dark)', lineHeight: 1.4 }}
                >
                  {selectedProduct.name}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedProduct(null)}
                aria-label="제품 선택 해제"
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                  padding: '8px',
                  display: 'flex',
                }}
              >
                <X size={18} />
              </button>
            </div>
          ) : (
            <div>
              <div style={{ position: 'relative' }}>
                <Search
                  size={16}
                  style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#9CA3AF' }}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setSearchResults([]); }}
                  placeholder="제품명·브랜드명으로 검색"
                  style={{ ...fieldInput, paddingLeft: '36px' }}
                />
              </div>

              {!searchQuery.trim() && <p style={{ margin: '10px 0 0', fontSize: 12, fontWeight: 700, color: 'var(--text-muted)' }}>저장한 제품 · 선택한 제품 유형</p>}

              <div
                style={{
                  marginTop: '8px',
                  border: '1px solid var(--line)',
                  borderRadius: '12px',
                  overflow: 'hidden',
                  maxHeight: '240px',
                  overflowY: 'auto',
                }}
              >
                {searchLoading ? (
                  <div style={{ padding: '18px', textAlign: 'center', fontSize: '13px', color: 'var(--text-muted)' }}>
                    불러오는 중…
                  </div>
                ) : searchError ? (
                  <p role="alert">제품 정보를 불러오지 못했습니다. 잠시 후 다시 검색해 주세요.</p>
                ) : searchResults.length === 0 ? (
                  <div style={{ padding: '18px 14px', textAlign: 'center' }}>
                    <p style={{ margin: '0 0 4px', fontSize: '14px', fontWeight: 700, color: 'var(--text-dark)' }}>
                      {searchQuery.trim() ? '검색 결과가 없습니다.' : '이 유형의 저장한 제품이 없습니다.'}
                    </p>
                    <p style={{ margin: '0 0 12px', fontSize: '12px', color: 'var(--text-muted)' }}>
                      {searchQuery.trim() ? '제품이 없다면 직접 입력할 수 있습니다.' : '제품명이나 브랜드를 입력해 검색하거나 직접 입력할 수 있습니다.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomMode(true);
                        setCustomName(searchQuery.trim());
                      }}
                      style={{
                        minHeight: '44px',
                        padding: '10px 18px',
                        borderRadius: '12px',
                        border: 'none',
                        background: 'var(--primary)',
                        color: 'var(--text-dark)',
                        fontWeight: 800,
                        fontSize: '13px',
                        cursor: 'pointer',
                      }}
                    >
                      직접 입력하기
                    </button>
                  </div>
                ) : (
                  searchResults.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '10px 12px',
                        borderBottom: '1px solid var(--surface-alt)',
                      }}
                    >
                      <ProductThumb
                        src={p.imageUrl}
                        alt={normalizeProductDisplayName(p)}
                        monoSource={p.brand || p.name}
                        size={42} radius={9} style={{ flexShrink: 0 }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 }}>{p.brand}</div>
                        <div
                          className="line-clamp-1"
                          style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-dark)' }}
                        >
                          {normalizeProductDisplayName(p)}
                        </div>
                        {getProductDisplayParts(p).meta && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{getProductDisplayParts(p).meta}</div>}
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(`/product/${p.id}`)}
                        title="성분 분석 보기"
                        aria-label="성분 분석 보기"
                        style={{
                          flexShrink: 0,
                          minWidth: '44px',
                          minHeight: '40px',
                          borderRadius: '10px',
                          border: '1px solid var(--line)',
                          background: 'var(--surface-elevated)',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <FlaskConical size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePickProduct(p)}
                        style={{
                          flexShrink: 0,
                          minHeight: '40px',
                          padding: '0 14px',
                          borderRadius: '10px',
                          border: 'none',
                          background: 'var(--primary)',
                          color: '#15150F',
                          fontWeight: 700,
                          fontSize: '13px',
                          cursor: 'pointer',
                        }}
                      >
                        기록
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* 섭취 시간대 */}
        <div>
          <label style={sectionLabel}>섭취 시간대</label>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {MEAL_PERIOD_OPTIONS.map((m) => {
              const active = mealPeriod === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setMealPeriod(m.value)}
                  aria-pressed={active}
                  style={{
                    minHeight: '40px',
                    padding: '8px 14px',
                    borderRadius: '999px',
                    border: active ? 'none' : '1px solid var(--line)',
                    background: active ? 'var(--primary)' : 'var(--surface-elevated)',
                    color: active ? 'var(--text-dark)' : 'var(--text-muted)',
                    fontWeight: 700,
                    fontSize: '13px',
                    cursor: 'pointer',
                  }}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 날짜와 정확한 시간은 선택 항목이다. */}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '10px' }}>
          <div style={{ minWidth: 0 }}>
            <label style={sectionLabel} htmlFor="feeding-date">섭취 날짜 (선택)</label>
            <input id="feeding-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ ...fieldInput, minWidth: 0 }} />
          </div>
          <div style={{ minWidth: 0 }}>
            <label style={sectionLabel} htmlFor="feeding-time">섭취 시간 (선택)</label>
            <input id="feeding-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ ...fieldInput, minWidth: 0 }} />
          </div>
        </div>

        {/* 급여량 · 단위 */}
        <div>
          <label style={sectionLabel}>급여량</label>
          <div style={{ display: 'flex', gap: '10px', marginBottom: '8px' }}>
            <input
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="예: 50"
              style={{ ...fieldInput, flex: 1 }}
            />
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {UNIT_OPTIONS.map((u) => {
              const active = unit === u;
              return (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUnit(u)}
                  style={{
                    minHeight: '40px',
                    padding: '8px 14px',
                    borderRadius: '999px',
                    border: active ? 'none' : '1px solid var(--line)',
                    background: active ? 'var(--primary)' : 'var(--surface-elevated)',
                    color: active ? 'var(--text-dark)' : 'var(--text-muted)',
                    fontWeight: 700,
                    fontSize: '13px',
                    cursor: 'pointer',
                  }}
                >
                  {u}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setUnit('__custom__')}
              style={{
                minHeight: '40px',
                padding: '8px 14px',
                borderRadius: '999px',
                border: unit === '__custom__' ? 'none' : '1px solid var(--line)',
                background: unit === '__custom__' ? 'var(--primary)' : 'var(--surface-elevated)',
                color: unit === '__custom__' ? 'var(--text-dark)' : 'var(--text-muted)',
                fontWeight: 700,
                fontSize: '13px',
                cursor: 'pointer',
              }}
            >
              직접 입력
            </button>
          </div>
          {unit === '__custom__' && (
            <input
              type="text"
              value={customUnit}
              onChange={(e) => setCustomUnit(e.target.value)}
              placeholder="단위 직접 입력 (예: 조각)"
              style={{ ...fieldInput, marginTop: '8px' }}
            />
          )}
        </div>

        {/* 기호도 (선택) */}
        <div>
          <label style={sectionLabel}>반응 · 기호도 (선택)</label>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {PREFERENCE_OPTIONS.map((p) => {
              const active = preference === p.value;
              return (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setPreference(active ? null : p.value)}
                  style={{
                    minHeight: '44px',
                    padding: '8px 12px',
                    borderRadius: '12px',
                    border: active ? '2px solid var(--primary)' : '1px solid var(--line)',
                    background: active ? 'rgba(250, 204, 21, 0.16)' : 'var(--surface-elevated)',
                    color: 'var(--text-dark)',
                    fontWeight: 700,
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <span aria-hidden>{p.emoji}</span>
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {/*
          메모와 특이사항은 서로 다른 것을 적는 칸이다.

          메모의 안내 문구가 "특이사항·컨디션 등을 기록하세요" 였는데, 바로 아래
          특이사항 칸이 따로 있다. 폼이 두 칸을 섞어 쓰라고 안내한 셈이라 반응이
          어디에 적혔는지 알 수 없게 됐다. 각 칸이 무엇을 받는지 분명히 한다.
        */}
        <div>
          <label style={sectionLabel}>메모 (선택)</label>
          <textarea
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="급여 상황이나 컨디션을 자유롭게 적어 주세요"
            style={{ ...fieldInput, height: '72px', resize: 'none' }}
          />
        </div>

        <div>
          <label style={sectionLabel}>특이사항 (선택)</label>
          <input
            type="text"
            value={reaction}
            onChange={(e) => setReaction(e.target.value)}
            placeholder="섭취 후 반응 — 예: 구토 2회, 가려움"
            style={fieldInput}
          />
          <p style={{ margin: '6px 0 0', fontSize: '11px', color: 'var(--text-light)', lineHeight: 1.5 }}>
            섭취 후 반응을 기록하면 함께 먹은 제품을 확인하기 쉽습니다.
          </p>
        </div>

        {/* 사진 (선택) */}
        <div>
          <label style={sectionLabel}>사진 (선택)</label>
          {imageUrl ? (
            <div style={{ position: 'relative', width: '96px', height: '96px' }}>
              <img
                src={imageUrl}
                alt="기록 사진"
                style={{ width: '96px', height: '96px', borderRadius: '14px', objectFit: 'cover' }}
              />
              <button
                type="button"
                onClick={() => {
                  setImageUrl('');
                  setPhotoFile(null);
                }}
                aria-label="사진 삭제"
                style={{
                  position: 'absolute',
                  top: '-8px',
                  right: '-8px',
                  width: '28px',
                  height: '28px',
                  borderRadius: '50%',
                  border: 'none',
                  background: 'var(--danger, #EF4444)',
                  color: '#fff',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              style={{
                minHeight: '44px',
                padding: '10px 16px',
                borderRadius: '12px',
                border: '1px dashed var(--line)',
                background: 'var(--surface-alt)',
                color: 'var(--text-muted)',
                fontWeight: 700,
                fontSize: '13px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Camera size={16} /> 사진 추가
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            style={{ display: 'none' }}
          />
        </div>

        {!canSave && (
          <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Check size={13} /> 반려동물과 제품을 선택하면 저장할 수 있습니다. 제품은 직접 입력할 수도 있습니다.
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
