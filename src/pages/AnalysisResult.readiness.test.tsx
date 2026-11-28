import { reviewedLabelFixture } from '../test/reviewedLabelFixture';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { DEFAULT_USER_PET_PROFILE, type Product } from '../types';
import AnalysisResult from './AnalysisResult';
import { representativeAdultProduct } from '../test/representativeAdultProduct';

const base: Product = { id:'food-1', name:'라벨 사료', brand:'브랜드', category:'food', targetPetType:'dog', imageUrl:'', reviewsCount:0, averageRating:0, ingredients:[{id:'chicken',nameKo:'닭고기',nameEn:'chicken',purpose:'',riskLevel:'safe'}], analysisStatus:'ready' };
function Location() { const location = useLocation(); return <div data-testid="analysis-location">{location.search}</div>; }
function show(product: Product | null, url = '/analysis') {
  useStore.setState({ selectedProduct:product });
  return render(<MemoryRouter initialEntries={[url]}><AnalysisResult /><Location /></MemoryRouter>);
}
beforeEach(() => {
  useStore.setState({ products:[], selectedProduct:null, isLoggedIn:true, isLoadingProducts:false, fetchProductDetail:vi.fn().mockResolvedValue(undefined), profile:{...DEFAULT_USER_PET_PROFILE,id:'pet-1',name:'로니',healthConcerns:['신장'],allergies:[]} });
});
afterEach(cleanup);

describe('analysis result evidence boundary', () => {
  it.each(['partial','unavailable','blocked'] as const)('hides score, grade and positive claims while retaining clinical cautions for %s ingredient evidence', (analysisStatus) => {
    show({...base,analysisStatus,unknownIngredientTerms:['새 원료'],guaranteedAnalysis:{crudeProtein:30,crudeFat:15,crudeFiber:3,crudeAsh:8,moisture:10}});
    expect(screen.queryByText(/^\d+점$/)).toBeNull();
    expect(screen.queryByText('원료 품질 근거')).toBeNull();
    expect(screen.queryByText('좋은 점')).toBeNull();
    expect(screen.queryByText('잘 맞습니다')).toBeNull();
    expect(screen.queryByText(/주의·위험 항목은 확인되지/)).toBeNull();
  });
  it('does not invent wet-food nutrition or calories when no values are reported', () => {
    show({...base,name:'습식 캔 사료',category:'습식'});
    fireEvent.click(screen.getByRole('button',{name:'영양소'}));
    expect(screen.queryByText('형태 기반 추정')).toBeNull();
    expect(screen.queryByText('95')).toBeNull();
    expect(screen.queryByText('kcal / 100g')).toBeNull();
    expect(screen.getByText(/영양 수치가 등록되지/)).toBeTruthy();
  });
  it('keeps explicit label calories even without a full nutrient panel', () => {
    show({...base,caloriesPer100g:123});
    fireEvent.click(screen.getByRole('button',{name:'영양소'}));
    expect(screen.getByText('123')).toBeTruthy();
    expect(screen.getByText('라벨에 표시된 열량입니다')).toBeTruthy();
    expect(screen.queryByText('390')).toBeNull();
  });
  it('does not invent missing macros or energy from a partial panel', () => {
    show({...base,guaranteedAnalysis:{crudeProtein:30,crudeFat:15}});
    fireEvent.click(screen.getByRole('button',{name:'영양소'}));
    expect(screen.queryByText('kcal / 100g')).toBeNull();
    expect(screen.queryByText('탄수화물')).toBeNull();
    expect(screen.getByText('30%')).toBeTruthy();
  });
  it('labels calculated calories as an estimate when a representative complete panel exists', () => {
    show(representativeAdultProduct({...base,guaranteedAnalysis:{crudeProtein:30,crudeFat:15,crudeFiber:3,crudeAsh:8,moisture:10}}));
    fireEvent.click(screen.getByRole('button',{name:'영양소'}));
    expect(screen.getByText('동일 기준의 대표 분석값으로 계산한 추정 열량입니다')).toBeTruthy();
    expect(screen.queryByText('라벨에 표시된 열량입니다')).toBeNull();
  });
  it('does not analyze an arbitrary first catalog product without a selection', () => {
    useStore.setState({products:[base]});
    show(null);
    expect(screen.getByText('분석할 제품이 없습니다')).toBeTruthy();
    expect(screen.queryByText(base.name)).toBeNull();
  });
  it('does not substitute a stale selected product for an explicit different ID', () => {
    show(base,'/analysis?productId=missing-food');
    expect(screen.queryByText(base.name)).toBeNull();
    expect(useStore.getState().fetchProductDetail).toHaveBeenCalledWith('missing-food');
  });
  it('persists a selected product ID in the route for reloads', () => {
    show(base);
    expect(screen.getByTestId('analysis-location').textContent).toBe('?productId=food-1');
  });
  it('retains a score for complete ingredient evidence', () => {
    show(reviewedLabelFixture(base));
    expect(screen.queryByText(/^\d+점$/)).toBeNull();
    expect(screen.getByText(/통합 점수와 등급은 평가 근거 검토 중/)).toBeTruthy();
  });
  it('preserves known zero nutrition but suppresses disease advice without a full panel', () => {
    show({...base,guaranteedAnalysis:{crudeProtein:30,crudeFat:0}});
    expect(screen.queryByText(/건강 고민 맞춤 분석/)).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'영양소'}));
    expect(screen.getByText('0%')).toBeTruthy();
  });
  it('shows unresolved label terms without safe claims on the ingredient tab', () => {
    show({...base,analysisStatus:'partial',unknownIngredientTerms:['미확인 혼합물']});
    fireEvent.click(screen.getByRole('button',{name:'전성분'}));
    expect(screen.getByText('미확인 혼합물')).toBeTruthy();
    expect(screen.queryByText('안전')).toBeNull();
    expect(screen.getByText('원료 특성 · 특성 확인 중')).toBeTruthy();
    expect(screen.getByText(/점수 미반영 · 안전성 판정 근거 부족/)).toBeTruthy();
  });
  it('can load the selected product directly from a durable query route', () => {
    show(null,'/analysis?productId=food-1');
    expect(useStore.getState().fetchProductDetail).toHaveBeenCalledWith('food-1');
  });
  it('hydrates the selected list row with full source and composition evidence',()=>{
    show({...base,detailedEvidenceLoaded:false},'/analysis?productId=food-1');
    expect(useStore.getState().fetchProductDetail).toHaveBeenCalledExactlyOnceWith('food-1');
  });
});

it('recognizes an owned pet named 우리 아이 while keeping guest personalization disabled', () => {
  useStore.setState({ profile: { ...DEFAULT_USER_PET_PROFILE, id: 'owned-pet', name: '우리 아이', allergies: ['닭'], healthConcerns: [] } });
  show(base);
  expect(screen.queryByText(/프로필을 등록하면/)).toBeNull();
  expect(screen.getByText(/우리 아이는 이 성분을 피하는 것이 좋습니다/)).toBeTruthy();
});

it('retains disease threshold failures, species/allergy/risk cautions when whole-label proof is missing', () => {
  useStore.setState({ profile: { ...DEFAULT_USER_PET_PROFILE, id: 'owned', name: '합성', healthConcerns: ['신장'], allergies: ['닭'] } });
  show({ ...base, targetPetType: 'cat', ingredients: [...base.ingredients,
    { id: 'synthetic-risk', nameKo: '합성 위험', nameEn: '', purpose: '', riskLevel: 'danger' }],
    guaranteedAnalysis: { crudeProtein: 50, crudeFat: 20, crudeFiber: 3, crudeAsh: 8, moisture: 10, phosphorus: 2 } });
  expect(screen.queryByText(/^\d+점$/)).toBeNull();
  expect(screen.getAllByText(/다른 동물 종류 전용|동물 종류와 맞지/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/알레르기|피하는 것이/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/위험 성분/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/주의 필요/).length).toBeGreaterThan(0);
  expect(screen.queryByText('잘 맞습니다')).toBeNull();
});
