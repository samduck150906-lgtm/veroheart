import { useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import {
  X,
  Trash2,
  Plus,
  FlaskConical,
  Package,
  Search as SearchIcon,
  Clock,
  Database,
} from 'lucide-react';
import ProductRow from '../components/ProductRow';
import StateView from '../components/StateView';
import BottomSheet from '../components/BottomSheet';
import ProductRequestSheet from '../components/ProductRequestSheet';
import { ProductGridSkeleton } from '../components/Skeleton';
import type { Product } from '../types';
import { TossFilterSection } from '../components/TossUI';
import { searchProductsPage, getAllIngredients, getBrands } from '../lib/supabase';
import { CATALOG_RESULT_PAGE_SIZE } from '../lib/catalogPagination';
import { useStore } from '../store/useStore';
import standardFeedData from '../data/standard_feed_data.json';
import { useStandardFeedDetail, type StandardFeedDetail } from '../lib/standardFeedDetail';
import FilterChip from '../components/ui/FilterChip';
import { buildSearchSuggestions, deriveBrandOptions, ingredientsUsedBy, type Suggestion } from '../utils/searchSuggestions';
import { productsForPetFilter, recommendedSearchKeywords } from '../utils/searchKeywords';
import { isHealthFilterAvailable } from '../utils/healthFilterAvailability';
import { VR } from '../lib/veroroDesign';
import { resolveSearchCategory, useProductCategories } from '../lib/productCategories';
import { measure } from '../lib/measurement';
import { readSearchView, rememberSearchView } from '../lib/searchViewMemory';

interface StandardFeedItem {
  id: number;
  name_ko: string;
  name_en: string;
  moisture: number;
  protein: number;
  fat: number;
  ash: number;
  fiber: number;
}

const RECENT_KEY = 'vh_recent_searches';
const RECENT_MAX = 8;
const SUBCATEGORY_LABELS: Record<string, string> = {
  dry: '건식', wet: '습식', snack: '간식', supplement: '영양제',
  freeze_dried: '동결건조', semi_moist: '반습식', raw: '생식',
};

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((v) => typeof v === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function saveRecentSearches(list: string[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {
    /* localStorage 미지원/차단 시 무시 */
  }
}

const LIFE_STAGE_OPTIONS = [
  { value: '퍼피', label: '퍼피·키튼' },
  { value: '어덜트', label: '어덜트' },
  { value: '시니어', label: '시니어·노령' },
  { value: '올스테이지', label: '올스테이지' },
];

const FORMULATION_OPTIONS = ['건식', '습식', '반습식', '동결건조', '생식', '영양제'];
type SearchFilters = {
  targetPetType: '' | 'dog' | 'cat' | 'all'; targetLifeStage: string;
  formulation: string; brand: string; healthConcerns: string[]; dietPreset: boolean;
};

const HEALTH_CONCERN_OPTIONS = [
  '피부·모질', '관절', '소화기', '비만·다이어트', '심장', '신장·비뇨기',
  '간', '면역', '눈', '구강', '스트레스·분리불안', '임신·수유',
];

// 카테고리 칩 목록·순서는 관리자 콘솔(카테고리 관리)이 단일 원본이다.
// 상위·하위 값은 각각 products.main_category·sub_category와 대조한다.

/**
 * 검색은 종 필터를 미리 걸지 않는다.
 *
 * 예전에는 프로필 종(Cat/Dog)을 기본 필터로 적용해서, 고양이 보호자에게는
 * 강아지용 제품이 검색 자체에서 사라졌다. 성분을 확인하려고 찾는 제품이
 * "우리 아이 전용"이 아닐 수 있으므로 기본값은 전체로 두고, 종 필터는 필터
 * 시트에서 직접 고르게 한다. 우리 아이에게 맞는지는 등급·경고로 알려 준다.
 */

export default function Search() {
  const { products, catalogRevision } = useStore();
  const activeCategories = useProductCategories();
  const categoryChips = useMemo(
    () => ['전체', ...activeCategories.map((item) => item.name)],
    [activeCategories],
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigationType = useNavigationType();
  const viewKey = `${location.key}:${location.search}`;
  const rememberedView = useMemo(() => navigationType === 'POP' ? readSearchView(viewKey) : undefined, [viewKey, navigationType]);
  const loadedPrefix = useRef(CATALOG_RESULT_PAGE_SIZE);
  const restoreScroll = useRef<number | null>(null);
  useEffect(() => () => {
    rememberSearchView(viewKey, { targetOffset: loadedPrefix.current,
      scrollTop: document.querySelector<HTMLElement>('.app-main')?.scrollTop ?? 0 });
  }, [viewKey]);
  const { category, subCategory } = resolveSearchCategory(
    activeCategories, searchParams.get('category'), searchParams.get('subCategory'),
  );
  const subCategories = activeCategories.find(item => item.name === category)?.subCategories ?? [];

  const setCategory = (name: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (name === '전체') next.delete('category');
        else next.set('category', name);
        next.delete('subCategory');
        return next;
      },
      { replace: false }
    );
  };

  const setSubCategory = (name: string) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('category', category);
      if (name) next.set('subCategory', name);
      else next.delete('subCategory');
      return next;
    });
  };

  const [query, setQuery] = useState(() => searchParams.get('q') ?? '');
  // URL 의 ?q= 가 바뀌면(키워드 재클릭·뒤로/앞으로 이동) 검색어를 동기화한다.
  const qParam = searchParams.get('q') ?? '';
  useEffect(() => {
    setQuery(qParam);
  }, [qParam]);
  const updateQuery = (value: string) => {
    setQuery(value);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (value) next.set('q', value);
      else next.delete('q');
      return next;
    }, { replace: true });
  };
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [searchResults, setSearchResults] = useState<Product[]>([]);
  const [isShowingBroadMatches, setIsShowingBroadMatches] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loadError, setLoadError] = useState('');
  useLayoutEffect(() => {
    if (isLoading || restoreScroll.current === null) return;
    const scroll = document.querySelector<HTMLElement>('.app-main');
    if (scroll) scroll.scrollTop = restoreScroll.current;
    restoreScroll.current = null;
  }, [isLoading, searchResults]);
  const requestEpoch = useRef(0);
  const measurementSession = useRef(crypto.randomUUID());
  const sortBy = searchParams.get('sort') === 'rating' ? 'rating' : 'default';
  const setSortBy = (value: 'default' | 'rating') => setSearchParams(previous => {
    const next = new URLSearchParams(previous);
    if (value === 'default') next.delete('sort'); else next.set('sort', value);
    return next;
  }, { replace: true });
  const [retryAttempt, setRetryAttempt] = useState(0);
  const retryLocked = useRef(false);

  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filters = useMemo<SearchFilters>(() => ({
    targetPetType: ['dog', 'cat', 'all'].includes(searchParams.get('pet') ?? '') ? searchParams.get('pet') as SearchFilters['targetPetType'] : '',
    targetLifeStage: searchParams.get('lifeStage') ?? '',
    formulation: searchParams.get('formulation') ?? '',
    brand: searchParams.get('brand') ?? '',
    healthConcerns: searchParams.getAll('health'),
    dietPreset: searchParams.get('diet') === '1',
  }), [searchParams]);
  const setFilters = (action: SetStateAction<SearchFilters>) => {
    const value = typeof action === 'function' ? action(filters) : action;
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      for (const [key, raw] of Object.entries({pet:value.targetPetType,lifeStage:value.targetLifeStage,formulation:value.formulation,brand:value.brand,diet:value.dietPreset?'1':''})) {
        if (raw) next.set(key, raw); else next.delete(key);
      }
      next.delete('health'); value.healthConcerns.forEach(item => next.append('health', item));
      return next;
    }, { replace: true });
  };

  const [showSuggest, setShowSuggest] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [catalogBrands, setCatalogBrands] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => getBrands()).then(brands => { if (active) setCatalogBrands(brands); }).catch(() => {});
    return () => { active = false; };
  }, [catalogRevision]);
  const brandOptions = useMemo(() => [...new Set([...catalogBrands, ...deriveBrandOptions([...products, ...searchResults]), ...(filters.brand ? [filters.brand] : [])])].sort(), [catalogBrands, products, searchResults, filters.brand]);
  const healthFilterAvailable = useMemo(() => isHealthFilterAvailable(products), [products]);

  // The loaded first page cannot establish that the whole catalog has no
  // health metadata. Keep URL filters when navigating back or loading pages.

  const excludedIngredients = useMemo(() => searchParams.getAll('exclude'), [searchParams]);
  const setExcludedIngredients = (action: SetStateAction<string[]>) => {
    const value = typeof action === 'function' ? action(excludedIngredients) : action;
    setSearchParams(previous => {
      const next = new URLSearchParams(previous); next.delete('exclude');
      value.forEach(item => next.append('exclude', item)); return next;
    }, { replace: true });
  };
  const [isStandardFeedModalOpen, setIsStandardFeedModalOpen] = useState(false);
  const [standardFeedSearch, setStandardFeedSearch] = useState('');
  // 상세 성분표(180kB)는 성분사전을 연 사람에게만 내려보낸다.
  const [expandedFeedId, setExpandedFeedId] = useState<number | null>(null);
  const standardFeedDetail = useStandardFeedDetail(isStandardFeedModalOpen);
  const [allIngredients, setAllIngredients] = useState<{ id: string; name_ko: string; risk_level: string }[]>([]);
  const [ingredientSearch, setIngredientSearch] = useState('');

  const [requestOpen, setRequestOpen] = useState(false);

  // 제안은 결과와 같은 조건에서 만든다.
  //
  // 결과 조회(searchProducts)는 종 필터를 함께 걸기 때문에, 제안만 전체 목록에서
  // 뽑으면 고양이 보호자에게 강아지 전용 제품·그 제품에만 있는 성분이 뜨고,
  // 눌렀을 때 "검색 결과가 없습니다"가 된다. 아래 shownKeywords 가 이미 같은
  // 이유로 productsForPetFilter 를 쓰고 있다 — 제안도 같은 기준을 따른다.
  const suggestibleProducts = useMemo(
    () => productsForPetFilter(
      [...new Map([...products, ...searchResults].map(product => [product.id, product])).values()],
      filters.targetPetType,
    ),
    [products, searchResults, filters.targetPetType],
  );
  const suggestibleIngredients = useMemo(
    () => ingredientsUsedBy(suggestibleProducts, allIngredients),
    [suggestibleProducts, allIngredients],
  );
  const suggestions = useMemo<Suggestion[]>(
    () => buildSearchSuggestions(query, suggestibleProducts, suggestibleIngredients),
    [query, suggestibleProducts, suggestibleIngredients],
  );

  const filteredIngList = useMemo(
    () => ingredientSearch
      ? allIngredients.filter(i =>
          i.name_ko.toLowerCase().includes(ingredientSearch.toLowerCase()) &&
          !excludedIngredients.includes(i.name_ko)
        )
      : [],
    [allIngredients, ingredientSearch, excludedIngredients]
  );

  const filteredStandardFeed = (standardFeedData as StandardFeedItem[]).filter((item) =>
    item.name_ko.toLowerCase().includes(standardFeedSearch.toLowerCase()) ||
    item.name_en.toLowerCase().includes(standardFeedSearch.toLowerCase())
  );

  useEffect(() => {
    // 디바운스 타이머만 취소하면 이미 떠난 요청은 못 막는다. 검색어를 빠르게 바꾸면
    // 먼저 보낸 느린 응답이 나중 결과를 덮어써 엉뚱한 목록이 남는다.
    let cancelled = false;
    const epoch = ++requestEpoch.current;
    const timer = setTimeout(async () => {
      setIsLoading(true);
      setIsLoadingMore(false);
      setLoadError('');
      setNextOffset(null);
      restoreScroll.current = rememberedView?.scrollTop ?? null;
      measure('search_submitted', { source: 'search', outcome: 'started' }, `search-${measurementSession.current}-${epoch}`);
      try {
        const pet = filters.targetPetType;
        let page = await searchProductsPage(query, category, excludedIngredients, {
          targetPetType: pet === '' ? undefined : pet,
          targetLifeStage: filters.targetLifeStage || undefined,
          formulation: filters.formulation || undefined,
          subCategory: subCategory || undefined,
          brand: filters.brand || undefined,
          healthConcerns: filters.healthConcerns,
          dietPreset: filters.dietPreset,
          sort: sortBy === 'rating' ? 'rating' : 'relevance',
        });
        let results = page.products;
        let lastOffset = 0;
        let showingBroadMatches = false;
        // 직접 입력한 검색어가 카테고리·프로필 종·상세 필터에 가려져 0건이면,
        // 같은 운영 DB를 필터 없이 한 번 더 확인해 제품 자체가 누락되지 않게 한다.
        if (query.trim() && results.length === 0 && page.nextOffset === null) {
          const broadMatches = await searchProductsPage(query.trim(), undefined, excludedIngredients, { sort: sortBy === 'rating' ? 'rating' : 'relevance' });
          if (broadMatches.products.length > 0) {
            page = broadMatches;
            results = broadMatches.products;
            showingBroadMatches = true;
          }
        }
        // Reload the previously viewed prefix from the live public boundary.
        // Navigation restores position, never a saved safety verdict.
        while (rememberedView && page.nextOffset !== null && page.nextOffset < rememberedView.targetOffset) {
          if (cancelled || epoch !== requestEpoch.current) return;
          lastOffset = page.nextOffset;
          const next = await searchProductsPage(query, showingBroadMatches ? undefined : category, excludedIngredients, showingBroadMatches ? { sort: sortBy === 'rating' ? 'rating' : 'relevance' } : {
            targetPetType: filters.targetPetType || undefined, targetLifeStage: filters.targetLifeStage || undefined,
            formulation: filters.formulation || undefined, subCategory: subCategory || undefined, brand: filters.brand || undefined,
            healthConcerns: filters.healthConcerns, dietPreset: filters.dietPreset, sort: sortBy === 'rating' ? 'rating' : 'relevance',
          }, lastOffset);
          if (next.nextOffset !== null && next.nextOffset <= lastOffset) throw new Error('검색 결과를 이어서 불러오지 못했습니다. 다시 시도해 주세요.');
          results = [...new Map([...results, ...next.products].map(item => [item.id, item])).values()];
          page = next;
        }
        if (cancelled || epoch !== requestEpoch.current) return;
        loadedPrefix.current = page.nextOffset ?? lastOffset + CATALOG_RESULT_PAGE_SIZE;
        setSearchResults(results);
        setNextOffset(page.nextOffset);
        setIsShowingBroadMatches(showingBroadMatches);
        if (query.trim() && results.length > 0) {
          const t = query.trim();
          setRecentSearches((prev) => {
            const next = [t, ...prev.filter((v) => v !== t)].slice(0, RECENT_MAX);
            saveRecentSearches(next);
            return next;
          });
        }
      } catch (err) {
        if (!cancelled) { setSearchResults([]); setLoadError(err instanceof Error ? err.message : '제품을 불러오지 못했습니다.'); }
      } finally {
        if (!cancelled) { setIsLoading(false); retryLocked.current = false; }
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, category, subCategory, filters, excludedIngredients, catalogRevision, retryAttempt, sortBy, rememberedView]);

  const loadMore = async () => {
    if (nextOffset === null || isLoading || isLoadingMore) return;
    const epoch = requestEpoch.current;
    setIsLoadingMore(true);
    setLoadError('');
    try {
      const page = await searchProductsPage(query, isShowingBroadMatches ? undefined : category,
        excludedIngredients,
        isShowingBroadMatches ? { sort: sortBy === 'rating' ? 'rating' : 'relevance' } : {
          targetPetType: filters.targetPetType || undefined,
          targetLifeStage: filters.targetLifeStage || undefined,
          formulation: filters.formulation || undefined,
          subCategory: subCategory || undefined,
          brand: filters.brand || undefined,
          healthConcerns: filters.healthConcerns,
          dietPreset: filters.dietPreset,
          sort: sortBy === 'rating' ? 'rating' : 'relevance',
        }, nextOffset);
      if (epoch !== requestEpoch.current) return;
      loadedPrefix.current = page.nextOffset ?? nextOffset + CATALOG_RESULT_PAGE_SIZE;
      setSearchResults(previous => [...new Map([...previous, ...page.products].map(p => [p.id, p])).values()]);
      setNextOffset(page.nextOffset);
    } catch (error) {
      if (epoch === requestEpoch.current) setLoadError(error instanceof Error ? error.message : '제품을 불러오지 못했습니다.');
    } finally {
      if (epoch === requestEpoch.current) setIsLoadingMore(false);
    }
  };

  useEffect(() => {
    getAllIngredients().then(setAllIngredients).catch(console.error);
  }, []);

  const displayResults = useMemo(() => {
    // The RPC ranks the entire catalog before LIMIT/OFFSET. Never replace that
    // order with a score/rating sort of the currently downloaded page.
    return searchResults.map(product => ({ product, breakdown: null, score: null }));
  }, [searchResults]);

  const toggleHealthConcern = (concern: string) => {
    setFilters(prev => ({
      ...prev,
      healthConcerns: prev.healthConcerns.includes(concern)
        ? prev.healthConcerns.filter(c => c !== concern)
        : [...prev.healthConcerns, concern]
    }));
  };

  const resetFilters = () => setSearchParams(previous => {
    const next = new URLSearchParams(previous);
    ['pet','lifeStage','formulation','brand','health','diet','exclude','sort'].forEach(key => next.delete(key));
    return next;
  }, { replace: true });

  const clearAllSearchRestrictions = () => {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      ['pet','lifeStage','formulation','brand','health','diet','exclude','sort','category','subCategory'].forEach(key => next.delete(key));
      return next;
    }, { replace: true });
    setIsShowingBroadMatches(false);
  };

  const recordRecent = (term: string) => {
    const t = term.trim();
    if (!t) return;
    setRecentSearches((prev) => {
      const next = [t, ...prev.filter((v) => v !== t)].slice(0, RECENT_MAX);
      saveRecentSearches(next);
      return next;
    });
  };

  const removeRecent = (term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((v) => v !== term);
      saveRecentSearches(next);
      return next;
    });
  };

  const clearRecent = () => {
    setRecentSearches([]);
    saveRecentSearches([]);
  };

  const applyKeyword = (kw: string) => {
    // 검색어로 넘긴다. searchProducts 가 제품명·브랜드명에 더해 원료명까지 훑으므로
    // '관절'·'귀리' 같은 말이 제품명에 없어도 해당 원료를 쓰는 제품이 잡힌다.
    // (예전에는 건강 태그 필터로 이었는데, 그 컬럼이 운영 DB 에서 비어 있어 늘 0건이었다.)
    updateQuery(kw);
    recordRecent(kw);
    setShowSuggest(false);
  };

  const handleQueryChange = (v: string) => {
    updateQuery(v);
    setShowSuggest(true);
  };

  const applySuggestion = (s: Suggestion) => {
    if (s.kind === 'brand') {
      setQuery('');
      setSearchParams(previous => {
        const next = new URLSearchParams(previous); next.set('brand',s.label); next.delete('q'); return next;
      }, { replace: true });
    } else {
      updateQuery(s.label);
    }
    recordRecent(s.label);
    setShowSuggest(false);
  };

  /** 활성 필터 개수 — 프로필에서 자동 적용된 종 필터도 숨기지 않고 표시한다. */
  const activeFilterCount =
    (filters.targetPetType ? 1 : 0) +
    (filters.targetLifeStage ? 1 : 0) +
    (filters.formulation ? 1 : 0) +
    (filters.brand ? 1 : 0) +
    filters.healthConcerns.length +
    (filters.dietPreset ? 1 : 0) +
    excludedIngredients.length;

  // 눌렀을 때 결과가 0건인 키워드는 보여주지 않는다.
  // 검색이 종 필터까지 함께 걸기 때문에 같은 조건에서 세어야 어긋나지 않는다.
  const shownKeywords = useMemo(
    () => recommendedSearchKeywords(suggestibleProducts),
    [suggestibleProducts],
  );

  const showDiscovery = query.trim() === '';

  const defaultSortLabel = query.trim() ? '검색 관련도순' : '기본순';
  const sortLabel = sortBy === 'rating' ? '평점순' : defaultSortLabel;

  return (
    <div className="vr-anim-fade" style={{ paddingTop: '6px', paddingBottom: '24px' }}>
      {/* 검색 — 결과를 내려도 계속 닿을 수 있게 상단에 고정한다.
          스크롤 컨테이너(.app-main)가 이미 고정 헤더 아래에서 시작하므로 top 은 0 이다.
          헤더 높이를 한 번 더 더하면 그만큼 아래로 밀려난다(브라우저에서 확인).
          z-index 는 헤더(50)보다 낮고 본문보다 높게 둬서, 토스트(70)나
          필터 시트(9998)와도 겹치지 않는다. */}
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 40,
          background: 'var(--bg-color)',
          margin: '0 0 12px',
          paddingTop: '8px',
          paddingBottom: '8px',
        }}
      >
      <div style={{ position: 'relative' }}>
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: '9px',
            background: 'var(--vr-soft)', borderRadius: '14px', padding: '12px 14px',
            border: `1.5px solid ${searchFocused ? 'var(--vr-ink)' : 'transparent'}`,
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--vr-sub)" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="M16.5 16.5L21 21" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onFocus={() => { setSearchFocused(true); setShowSuggest(true); }}
            onBlur={() => setSearchFocused(false)}
            placeholder="제품명, 브랜드, 성분 검색"
            aria-label="제품명, 브랜드, 성분 검색"
            enterKeyHint="search"
            autoComplete="off"
            style={{
              border: 'none', outline: 'none', background: 'transparent', fontSize: '14.5px',
              fontWeight: 600, flex: 1, minWidth: 0, color: 'var(--vr-ink)',
            }}
          />
          {query !== '' && (
            <button
              type="button"
              onClick={() => { updateQuery(''); setShowSuggest(false); }}
              aria-label="검색어 지우기"
              style={{
                width: '20px', height: '20px', borderRadius: '50%', border: 'none', flex: 'none',
                background: '#D8D5C9', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
              }}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </div>
        {showSuggest && query.trim() !== '' && suggestions.length > 0 && (
          <SearchSuggestionList suggestions={suggestions} onPick={applySuggestion} />
        )}
      </div>
      </div>

      {/* 필터 + 카테고리 칩 */}
      <div className="vr-rail vr-bleed" style={{ gap: '7px', padding: '0 16px 2px', marginBottom: '14px', alignItems: 'center' }}>
        <button
          type="button"
          onClick={() => setIsFilterOpen(true)}
          style={{
            flex: 'none', display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 13px',
            borderRadius: '11px', background: 'var(--vr-inverse)', color: 'var(--vr-on-inverse)',
            fontSize: '12.5px', fontWeight: 800, cursor: 'pointer', border: 'none',
          }}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#FFDD00" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
            <path d="M4 6h16M7 12h10M10 18h4" />
          </svg>
          필터 {activeFilterCount > 0 ? activeFilterCount : ''}
        </button>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none', fontSize: 12.5, fontWeight: 800 }}>
          브랜드
          <select aria-label="브랜드 선택" value={filters.brand}
            onChange={(event) => setFilters(f => ({ ...f, brand: event.target.value }))}
            style={{ maxWidth: 170, padding: '8px 10px', borderRadius: 11, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--vr-ink)' }}>
            <option value="">전체 브랜드</option>
            {brandOptions.map(brand => <option key={brand} value={brand}>{brand}</option>)}
          </select>
        </label>
        {categoryChips.map((name) => (
          <button
            key={name}
            type="button"
            className={category === name ? 'vr-chip vr-chip--on' : 'vr-chip'}
            aria-pressed={category === name}
            onClick={() => setCategory(name)}
          >
            {name}
          </button>
        ))}
        <button
          type="button"
          className="vr-chip"
          onClick={() => setIsStandardFeedModalOpen(true)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
        >
          <Database size={13} /> 성분사전
        </button>
      </div>

      {subCategories.length > 0 && (
        <div role="group" aria-label={`${category} 세부 분류`} style={{ marginBottom: 18 }}>
          <div className="search-block-label">{category} 세부 분류</div>
          <div className="search-chip-row">
            <FilterChip label={`${category} 전체`} selected={!subCategory} onClick={() => setSubCategory('')} />
            {subCategories.map(name => (
              <FilterChip key={name} label={SUBCATEGORY_LABELS[name] ?? name} selected={subCategory === name} onClick={() => setSubCategory(name)} />
            ))}
          </div>
        </div>
      )}

      {/* 검색어 없을 때: 최근 검색 + 추천 키워드 */}
      {showDiscovery && (
        <div style={{ marginBottom: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {recentSearches.length > 0 && (
            <div>
              <div className="search-block-label">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <Clock size={13} /> 최근 검색
                </span>
                <button type="button" className="search-chip-clear" onClick={clearRecent}>전체 삭제</button>
              </div>
              <div className="search-chip-row">
                {recentSearches.map((term) => (
                  <span key={term} className="search-chip search-chip--recent">
                    <button
                      type="button"
                      onClick={() => applyKeyword(term)}
                      style={{ border: 'none', background: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer' }}
                    >
                      {term}
                    </button>
                    <button type="button" className="search-chip-remove" onClick={() => removeRecent(term)} aria-label={`${term} 최근 검색 삭제`}>
                      <X size={13} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
          <div>
            <div className="search-block-label">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>추천 키워드</span>
            </div>
            <div className="search-chip-row">
              {shownKeywords.map((kw) => (
                <button key={kw} type="button" className="search-chip search-chip--symptom" onClick={() => applyKeyword(kw)}>
                  #{kw}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 결과 수 + 정렬 */}
      {isShowingBroadMatches && (
        <div
          role="status"
          style={{
            marginBottom: '12px', padding: '12px 14px', borderRadius: '13px',
            background: 'rgba(250, 204, 21, 0.14)', border: '1px solid rgba(180, 140, 0, 0.24)',
            color: 'var(--vr-ink)', fontSize: '13px', lineHeight: 1.5,
          }}
        >
          <strong>검색어와 일치하는 제품을 찾았습니다.</strong>{' '}
          현재 카테고리나 반려동물·상세 필터와 맞지 않아 전체 제품에서 보여드리고 있습니다.
          <button
            type="button"
            onClick={clearAllSearchRestrictions}
            style={{
              marginLeft: '8px', border: 'none', background: 'none', padding: 0,
              color: 'var(--vr-ink)', fontWeight: 800, textDecoration: 'underline', cursor: 'pointer',
            }}
          >
            필터 모두 해제
          </button>
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '10px' }}>
        <span style={{ fontSize: '13px', fontWeight: 700, color: VR.muted }}>
          {isLoading
            ? '불러오는 중…'
            : sortBy === 'rating'
              ? `${displayResults.length}개${nextOffset !== null ? ' 표시 중' : ''} · 평점 높은 순`
              : `${displayResults.length}개${nextOffset !== null ? ' 표시 중' : ''} · ${defaultSortLabel}`}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        {nextOffset !== null && !isLoading && <button type="button" onClick={() => void loadMore()} disabled={isLoadingMore} style={{ border: 0, background: 'none', color: 'var(--vr-ink)', minHeight: 44, padding: 0, fontSize: 12.5, fontWeight: 800, cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 3 }}>{isLoadingMore ? '불러오는 중…' : '제품 더 보기'}</button>}
        <button
          type="button"
          onClick={() => setIsFilterOpen(true)}
          style={{ fontSize: '12.5px', fontWeight: 800, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--vr-ink)' }}
        >
          {sortLabel} ↓
        </button>
        </div>
      </div>

      {isLoading && displayResults.length === 0 && <ProductGridSkeleton count={6} />}
      {!isLoading && sortBy === 'rating' && searchResults.length > 0 && searchResults.every(product => product.reviewsCount === 0) && <p role="status" style={{ fontSize: 12, lineHeight: 1.6, color: 'var(--text-muted)' }}>현재 표시된 제품에는 등록된 별점이 없습니다. 평점 동률은 검색 관련도와 고정 순서를 따르며, 개인 궁합 순위가 아닙니다.</p>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {displayResults.map(({ product }) => (
          <ProductRow key={product.id} product={product} />
        ))}
      </div>

      {loadError && <div role="alert" style={{ color: 'var(--danger-strong)', marginTop: 12 }}>
        <p>{loadError}</p>
        {searchResults.length === 0 && <button type="button" className="btn btn-outline" disabled={isLoading} onClick={() => {
          if (isLoading || retryLocked.current) return;
          retryLocked.current = true; setIsLoading(true); setLoadError(''); setRetryAttempt(value => value + 1);
        }}>같은 조건으로 다시 시도</button>}
      </div>}
      {nextOffset !== null && !isLoading && (
        <button type="button" className="btn btn-outline" onClick={loadMore} disabled={isLoadingMore}
          style={{ width: '100%', marginTop: 16 }}>
          {isLoadingMore ? '불러오는 중…' : '제품 더 불러오기'}
        </button>
      )}

      {displayResults.length === 0 && !isLoading && nextOffset === null && !loadError && (
        <StateView
          variant="empty"
          title="검색 결과가 없습니다"
          description={activeFilterCount > 0
            ? '선택한 상세 필터에 맞는 제품이 없습니다. 필터를 해제하고 다시 확인해 주세요.'
            : category !== '전체' && !query.trim()
              ? '이 분류에서 현재 볼 수 있는 제품이 없습니다. 다른 분류를 선택해 주세요.'
              : '검색어를 바꾸거나 필터 범위를 넓혀 주세요. 찾는 제품이 없다면 등록을 요청해 주세요.'}
          action={activeFilterCount > 0
            ? { label: '상세 필터 해제', onClick: resetFilters }
            : category !== '전체'
              ? { label: '전체 제품 보기', onClick: () => setCategory('전체') }
              : { label: '필터 조정', onClick: () => setIsFilterOpen(true) }}
          secondaryAction={{
            label: '＋ 제품 등록 요청하기',
            // mailto: 는 메일 앱이 없는 기기에서 아무 일도 일어나지 않았고, 열려도
            // 기록이 남지 않아 무엇이 요청됐는지 알 수 없었다. 이제 DB 에 남긴다.
            onClick: () => setRequestOpen(true),
          }}
          minHeight={280}
        />
      )}

      <ProductRequestSheet
        isOpen={requestOpen}
        onClose={() => setRequestOpen(false)}
        searchQuery={query.trim()}
      />

      <BottomSheet
        isOpen={isFilterOpen}
        onClose={() => setIsFilterOpen(false)}
        title="필터"
        headerRight={activeFilterCount > 0 ? <span className="filter-count">{activeFilterCount}</span> : undefined}
        footer={
          <div style={{ display: 'flex', gap: '12px' }}>
            <button
              type="button"
              onClick={resetFilters}
              style={{ flex: 1, padding: '16px', borderRadius: '16px', border: '1px solid var(--line)', background: 'var(--surface-elevated)', color: 'var(--text-dark)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer' }}
            >
              <Trash2 size={18} /> 초기화
            </button>
            <button
              type="button"
              onClick={() => setIsFilterOpen(false)}
              className="ui-press"
              style={{ flex: 2, padding: '16px', borderRadius: '16px', background: 'var(--primary)', color: 'var(--text-dark)', fontWeight: 800, border: 'none', cursor: 'pointer' }}
            >
              {isLoading ? '불러오는 중…' : `${displayResults.length.toLocaleString()}개 결과 보기`}
            </button>
          </div>
        }
      >
        <TossFilterSection title="정렬">
          <p style={{ fontSize: 12, lineHeight: 1.6 }}>검색어가 있으면 정확한 제품명·식별자 일치를 먼저 표시합니다. 평점순은 전체 검색 결과에서 평점·후기 수를 비교하며, 무평점 동률은 관련도와 고정 순서를 따릅니다. 제품 안전성이나 개인 적합성 순위가 아닙니다.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {([{ id: 'default', label: defaultSortLabel }, { id: 'rating', label: '평점순' }] as const).map(({ id, label }) => (
              <FilterChip key={id} label={label} selected={sortBy === id} onClick={() => setSortBy(id)} />
            ))}
          </div>
        </TossFilterSection>

        <TossFilterSection title="반려동물">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <FilterChip label="전체" selected={filters.targetPetType === ''} onClick={() => setFilters({ ...filters, targetPetType: '' })} />
            <FilterChip label="강아지" selected={filters.targetPetType === 'dog'} onClick={() => setFilters({ ...filters, targetPetType: 'dog' })} />
            <FilterChip label="고양이" selected={filters.targetPetType === 'cat'} onClick={() => setFilters({ ...filters, targetPetType: 'cat' })} />
            <FilterChip label="공용 제품만" selected={filters.targetPetType === 'all'} onClick={() => setFilters({ ...filters, targetPetType: 'all' })} />
          </div>
        </TossFilterSection>

        <TossFilterSection title="생애 단계">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {LIFE_STAGE_OPTIONS.map(({ value, label }) => (
              <FilterChip
                key={value}
                label={label}
                selected={filters.targetLifeStage === value}
                onClick={() => setFilters({ ...filters, targetLifeStage: filters.targetLifeStage === value ? '' : value })}
              />
            ))}
          </div>
        </TossFilterSection>

        {healthFilterAvailable && <TossFilterSection title="특화 · 다이어트">
          <button
            type="button"
            onClick={() => setFilters(f => ({ ...f, dietPreset: !f.dietPreset }))}
            style={{
              width: '100%', textAlign: 'left', padding: '14px 16px', borderRadius: '14px',
              border: filters.dietPreset ? '2px solid var(--primary)' : '1px solid var(--line)',
              background: filters.dietPreset ? 'rgba(250, 204, 21, 0.16)' : 'var(--surface-alt)', cursor: 'pointer', fontWeight: 700, color: 'var(--text-dark)',
            }}
          >
            {filters.dietPreset ? '✓ ' : ''}다이어트·저칼로리·체중 관련 상품 우선 (태그 일치)
          </button>
          <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '8px', lineHeight: 1.5 }}>
            상품에 등록된 건강 태그(비만, 다이어트, 체중 등) 중 하나라도 있으면 표시됩니다.
          </p>
        </TossFilterSection>}

        <TossFilterSection title="급여 형태">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {FORMULATION_OPTIONS.map(form => (
              <FilterChip
                key={form}
                label={form}
                selected={filters.formulation === form}
                onClick={() => setFilters({ ...filters, formulation: filters.formulation === form ? '' : form })}
              />
            ))}
          </div>
        </TossFilterSection>

        {brandOptions.length > 0 && (
          <TossFilterSection title="브랜드">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {brandOptions.map((brand) => (
                <FilterChip
                  key={brand}
                  label={brand}
                  selected={filters.brand === brand}
                  onClick={() => setFilters((f) => ({ ...f, brand: f.brand === brand ? '' : brand }))}
                />
              ))}
            </div>
          </TossFilterSection>
        )}

        {healthFilterAvailable ? <TossFilterSection title="건강 고민 (복수 선택 · OR)">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {HEALTH_CONCERN_OPTIONS.map(concern => (
              <FilterChip
                key={concern}
                label={concern}
                selected={filters.healthConcerns.includes(concern)}
                onClick={() => toggleHealthConcern(concern)}
              />
            ))}
          </div>
        </TossFilterSection> : (
          <div role="status" style={{ padding: '12px 14px', borderRadius: 12, background: 'var(--surface-alt)', color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.5 }}>
            건강 고민 정보가 보완되면 이 필터를 이용할 수 있습니다.
          </div>
        )}

        <TossFilterSection title="성분 제외 필터">
          {excludedIngredients.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
              {excludedIngredients.map(name => (
                <div key={name} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 12px', background: 'var(--danger-bg)', borderRadius: '20px', border: '1px solid var(--danger-line)' }}>
                  <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--danger-strong)' }}>{name}</span>
                  <button type="button" onClick={() => setExcludedIngredients(prev => prev.filter(i => i !== name))} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: 'var(--danger-strong)', display: 'flex' }}>
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div style={{ position: 'relative', marginBottom: '8px' }}>
            <FlaskConical size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="text"
              placeholder="제외할 성분 검색..."
              value={ingredientSearch}
              onChange={e => setIngredientSearch(e.target.value)}
              style={{ width: '100%', padding: '12px 12px 12px 36px', borderRadius: '12px', border: '1px solid var(--line)', fontSize: '14px', outline: 'none', boxSizing: 'border-box', background: 'var(--surface-alt)', color: 'var(--text-dark)' }}
            />
          </div>
          {ingredientSearch && (
            <div style={{ maxHeight: '160px', overflowY: 'auto', border: '1px solid var(--line)', borderRadius: '12px', background: 'var(--surface-elevated)' }}>
              {filteredIngList.length === 0 ? (
                <div style={{ padding: '12px', fontSize: '13px', color: 'var(--text-muted)', textAlign: 'center' }}>검색 결과 없음</div>
              ) : filteredIngList.map(ing => (
                <button
                  key={ing.id}
                  type="button"
                  onClick={() => { setExcludedIngredients(prev => [...prev, ing.name_ko]); setIngredientSearch(''); }}
                  style={{ width: '100%', padding: '10px 14px', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', color: 'var(--text-dark)', borderBottom: '1px solid var(--line)' }}
                >
                  <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: ing.risk_level === 'danger' ? '#EF4444' : ing.risk_level === 'caution' ? '#F59E0B' : '#10B981', flexShrink: 0 }} />
                  {ing.name_ko}
                  <Plus size={14} style={{ marginLeft: 'auto', color: 'var(--text-muted)' }} />
                </button>
              ))}
            </div>
          )}
          <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>선택한 성분이 포함된 제품은 검색에서 제외됩니다.</p>
        </TossFilterSection>
      </BottomSheet>

      {/* 성분사전 모달 */}
      {isStandardFeedModalOpen && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)', zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="animate-scale-in" style={{ width: '90%', maxWidth: '500px', backgroundColor: 'var(--surface-elevated)', borderRadius: '24px', padding: '24px', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <div>
                <h2 style={{ fontSize: '18px', fontWeight: 800 }}>한국표준사료 성분사전</h2>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  {standardFeedDetail?.source ?? '공식 표준 성분 데이터'} · 총 {standardFeedData.length}개
                </p>
              </div>
              <button onClick={() => setIsStandardFeedModalOpen(false)} aria-label="닫기" style={{ padding: '8px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}><X size={20} /></button>
            </div>

            <div style={{ position: 'relative', marginBottom: '16px' }}>
              <SearchIcon size={16} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input
                type="text"
                placeholder="성분명 검색 (예: 귀리)"
                value={standardFeedSearch}
                onChange={(e) => setStandardFeedSearch(e.target.value)}
                style={{ width: '100%', padding: '12px 12px 12px 38px', borderRadius: '12px', border: '1px solid var(--line)', outline: 'none', fontSize: '14px', backgroundColor: 'var(--surface-alt)', color: 'var(--text-dark)' }}
              />
            </div>

            <div style={{ overflowY: 'auto', flex: 1, border: '1px solid var(--line)', borderRadius: '12px' }}>
              {filteredStandardFeed.length === 0 ? (
                <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '14px' }}>검색 결과가 없습니다.</div>
              ) : (
                filteredStandardFeed.map((item, idx: number) => (
                  <div key={idx} style={{ padding: '16px', borderBottom: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div>
                      <div style={{ fontWeight: 800, color: 'var(--text-dark)', fontSize: '15px' }}>{item.name_ko}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{item.name_en || '-'}</div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginTop: '4px' }}>
                      {[
                        { label: '조단백질', v: item.protein },
                        { label: '조지방', v: item.fat },
                        { label: '수분', v: item.moisture },
                        { label: '조섬유', v: item.fiber },
                        { label: '조회분', v: item.ash },
                      ].map(({ label, v }) => (
                        <div key={label} style={{ background: 'var(--surface-alt)', padding: '8px', borderRadius: '8px', textAlign: 'center' }}>
                          <div style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 600 }}>{label}</div>
                          <div style={{ fontSize: '13px', color: 'var(--text-dark)', fontWeight: 800 }}>{v}%</div>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedFeedId((current) => (current === item.id ? null : item.id))}
                      aria-expanded={expandedFeedId === item.id}
                      style={{ alignSelf: 'flex-start', padding: '6px 10px', borderRadius: '8px', border: '1px solid var(--line)', background: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)' }}
                    >
                      {expandedFeedId === item.id ? '영양성분 접기' : '아미노산·미네랄·비타민 보기'}
                    </button>
                    {expandedFeedId === item.id && (
                      <StandardFeedDetailPanel detail={standardFeedDetail} item={item} />
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── 성분사전 상세 영양성분 ──────────────────────────────────────────
 * 한국표준사료성분표 2022 의 74개 영양소 중 이 원료에 값이 있는 것만 묶음별로
 * 보여 준다. 값이 없는 칸을 0 으로 채우면 "분석한 적 없음"과 "정말 0"이 구분되지
 * 않아, 데이터셋 단계에서 빠진 영양소는 여기서도 자리를 만들지 않는다. */
function StandardFeedDetailPanel({
  detail,
  item,
}: {
  detail: StandardFeedDetail | null;
  item: StandardFeedItem;
}) {
  const note: React.CSSProperties = { fontSize: '12px', color: 'var(--text-muted)', padding: '4px 0' };
  if (!detail) return <div style={note}>영양성분을 불러오는 중…</div>;

  const found = detail.byId.get(item.id);
  const groups = found
    ? detail.groups.filter((group) => Object.keys(found.values[group.key] ?? {}).length > 0)
    : [];
  if (groups.length === 0) return <div style={note}>이 원료는 추가로 분석된 영양성분이 없습니다.</div>;

  const usesDryMatter = groups.some((group) => group.nutrients.some(
    (nutrient) => nutrient.basis === 'dry_matter' && found!.values[group.key]?.[nutrient.key] !== undefined,
  ));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '2px' }}>
      <p style={note}>일반 성분값과 축종별 이용성 지표를 구분해 확인해 주세요. 돼지·가금·반추동물 지표는 개·고양이의 소화율이나 급여 적합성으로 적용하지 않습니다.</p>
      {groups.map((group) => (
        <div key={group.key}>
          <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '4px' }}>
            {group.label} <span style={{ fontWeight: 600 }}>({group.unit})</span>
          </div>
          {/돼지|가금|반추|소화|이용성/.test(group.label) && <p style={note}>축종별 참고 자료 · 개·고양이 적용 근거 없음</p>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '4px 12px' }}>
            {group.nutrients
              .filter((nutrient) => found!.values[group.key]?.[nutrient.key] !== undefined)
              .map((nutrient) => (
                <div key={nutrient.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '12px' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {nutrient.key}{nutrient.basis === 'dry_matter' ? '*' : ''}
                  </span>
                  <span style={{ color: 'var(--text-dark)', fontWeight: 700 }}>
                    {found!.values[group.key][nutrient.key]}
                  </span>
                </div>
              ))}
          </div>
        </div>
      ))}
      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
        수치는 {detail.basis_label}{usesDryMatter ? ', * 표시는 건물(수분을 뺀 상태) 기준' : ''}입니다.
      </div>
    </div>
  );
}

/* ── 검색 자동완성 드롭다운 (브랜드·제품·성분 제안) ─────────────────── */
const SUGGEST_BADGE: Record<Suggestion['kind'], string> = {
  brand: '브랜드',
  product: '제품',
  ingredient: '성분',
};

function riskDotColor(risk?: string): string {
  if (risk === 'danger') return '#EF4444';
  if (risk === 'caution' || risk === 'warning') return '#F59E0B';
  return '#10B981';
}

export function SearchSuggestionList({
  suggestions,
  onPick,
}: {
  suggestions: Suggestion[];
  onPick: (s: Suggestion) => void;
}) {
  return (
    <div
      role="listbox"
      aria-label="검색 제안"
      style={{
        position: 'absolute',
        top: 'calc(100% + 8px)',
        left: 0,
        right: 0,
        zIndex: 20,
        borderRadius: '14px',
        border: '1px solid var(--line)',
        background: 'var(--surface-elevated)',
        boxShadow: 'var(--shadow-card)',
        overflow: 'hidden',
      }}
    >
      {suggestions.map((s, i) => {
        const Icon = s.kind === 'brand' ? Package : s.kind === 'ingredient' ? FlaskConical : SearchIcon;
        return (
          <button
            key={`${s.kind}:${s.label}`}
            type="button"
            role="option"
            aria-selected={false}
            onClick={() => onPick(s)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              width: '100%',
              padding: '11px 14px',
              background: 'none',
              border: 'none',
              borderTop: i === 0 ? 'none' : '1px solid var(--surface-alt)',
              cursor: 'pointer',
              textAlign: 'left',
              color: 'var(--text-dark)',
            }}
          >
            {s.kind === 'ingredient' ? (
              <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center', flexShrink: 0 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: riskDotColor(s.risk) }} />
              </span>
            ) : (
              <Icon size={16} color="var(--text-muted)" style={{ flexShrink: 0 }} />
            )}
            <span style={{ flex: 1, minWidth: 0, fontSize: '14px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {s.label}
              {s.kind === 'product' && s.brand && (
                <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500, marginLeft: '6px' }}>{s.brand}</span>
              )}
            </span>
            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', background: 'var(--surface-alt)', borderRadius: '999px', padding: '3px 9px', flexShrink: 0 }}>
              {SUGGEST_BADGE[s.kind]}
            </span>
          </button>
        );
      })}
    </div>
  );
}
