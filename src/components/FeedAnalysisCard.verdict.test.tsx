import { cleanup,render,screen } from '@testing-library/react';
import { afterEach,describe,expect,it } from 'vitest';
import FeedAnalysisCard from './FeedAnalysisCard';
import { DEFAULT_USER_PET_PROFILE,type Product } from '../types';
import { reviewedLabelFixture } from '../test/reviewedLabelFixture';
import { resolveProductDisplayVerdict } from '../utils/displayVerdict';

afterEach(cleanup);
const product:Product={id:'fixture',brand:'Fixture',name:'Fixture food',category:'food',targetPetType:'cat',imageUrl:'',reviewsCount:0,averageRating:0,analysisStatus:'ready',
  ingredients:[{id:'chicken',nameKo:'닭고기',nameEn:'Chicken',purpose:'단백질',riskLevel:'safe'}],
  guaranteedAnalysis:{crudeProtein:19,crudeFat:12,crudeFiber:2.8,crudeAsh:7.4,moisture:10.5}};
describe('상세·리포트 공통 점수와 영양 표시',()=>{
  it.each([DEFAULT_USER_PET_PROFILE,{...DEFAULT_USER_PET_PROFILE,id:'owned-pet',name:'Fixture pet',species:'Dog' as const,allergies:['닭']}])('동일한 프로필의 공통 판정 점수·등급을 사용한다',profile=>{
    const reviewed = reviewedLabelFixture(product);
    const display=resolveProductDisplayVerdict(reviewed,profile);
    render(<FeedAnalysisCard product={reviewed} profile={profile} />);
    expect(display.canShowScore).toBe(false);
    expect(screen.getByTestId('feed-display-score').textContent).toBe('—');
    expect(screen.getByText('점수 판정 보류')).toBeTruthy();
    expect(screen.queryByText(`${display.nutrition.scopeLabel} ${display.grade}등급`)).toBeNull();
    expect(screen.getByText('2.8%')).toBeTruthy();
    expect(screen.getByText('7.4%')).toBeTruthy();
    expect(screen.queryByText(/kcal\/100g \(추정값\)/)).toBeNull(); // profile values alone do not establish a representative panel
  });
  it('대조 증거가 없으면 기초 수치와 기존 주의를 보존하면서 점수는 보류한다',()=>{
    const unreviewed = {...product,ingredients:[{...product.ingredients[0],riskLevel:'danger' as const}]};
    render(<FeedAnalysisCard product={unreviewed} profile={DEFAULT_USER_PET_PROFILE} />);
    expect(screen.getByTestId('feed-display-score').textContent).toBe('—');
    expect(screen.getByText('점수 판정 보류')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/대조.*보류/);
    expect(screen.getByText('2.8%')).toBeTruthy();
    expect(screen.getByText('위험 등급 성분 1개 포함')).toBeTruthy();
  });
  it('원료 projection을 불러오지 않았으면 저장된 ready만으로 점수를 표시하지 않는다',()=>{
    render(<FeedAnalysisCard product={{...product,ingredientDataLoaded:false}} profile={DEFAULT_USER_PET_PROFILE} />);
    expect(screen.getByTestId('feed-display-score').textContent).toBe('—');
  });
});
