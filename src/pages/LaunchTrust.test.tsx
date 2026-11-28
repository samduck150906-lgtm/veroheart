import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_USER_PET_PROFILE, type Product } from '../types';
import { useStore } from '../store/useStore';
import { PUBLIC_SCORES_ENABLED, SCORE_REVIEW_NOTICE } from '../analysis/scorePublicationPolicy';
import { resolveProductDisplayVerdict } from '../utils/displayVerdict';
import { describeIngredientAvailability } from '../utils/productDataCompleteness';
import Detail from './Detail';
import Home from './Home';
import Search from './Search';
import ProductRow from '../components/ProductRow';
import ProductCard from '../components/ProductCard';
import FeedAnalysisCard from '../components/FeedAnalysisCard';
import AnalysisResult from './AnalysisResult';
import { clearSearchViewMemory } from '../lib/searchViewMemory';
const api=vi.hoisted(()=>({search:vi.fn(),createReview:vi.fn()}));
vi.mock('../lib/supabase',async original=>({...await original<typeof import('../lib/supabase')>(),
  getReviews:vi.fn().mockResolvedValue([]),getAllIngredients:vi.fn().mockResolvedValue([]),searchProductsPage:api.search,createReview:api.createReview}));
vi.mock('../lib/productCategories',async original=>({...await original<typeof import('../lib/productCategories')>(),useProductCategories:()=>[]}));
const product:Product={id:'qa',name:'출시 검증용 제품',brand:'QA',category:'food',targetPetType:'dog',targetLifeStage:['adult'],analysisStatus:'ready',
  imageUrl:'',reviewsCount:0,averageRating:0,verificationStatus:'verified',ingredients:[{id:'chicken',nameKo:'닭고기',nameEn:'Chicken',purpose:'단백질원',riskLevel:'safe'}],
  guaranteedAnalysis:{crudeProtein:30,crudeFat:0,crudeFiber:3,crudeAsh:8,moisture:10}};
const pet={...DEFAULT_USER_PET_PROFILE,id:'qa-pet',name:'QA 반려동물'};
const initial=useStore.getState();
beforeEach(()=>{
  clearSearchViewMemory();
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
  api.search.mockReset().mockResolvedValue({products:[],nextOffset:null});api.createReview.mockReset();
  useStore.setState({...initial,isInitializing:false,isLoggedIn:false,userId:null,profile:DEFAULT_USER_PET_PROFILE,products:[],selectedProduct:product,
    isLoadingProducts:false,productDetailError:'',pets:[],recentViews:[],favorites:[],fetchProductDetail:vi.fn().mockResolvedValue(undefined),trackRecentView:vi.fn()});
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();useStore.setState(initial);});
const showDetail=()=>render(<MemoryRouter initialEntries={['/product/qa']}><Routes><Route path="/product/:id" element={<Detail/>}/></Routes></MemoryRouter>);
it('production policy withholds scores even for verified complete raw data across public components',()=>{
  expect(PUBLIC_SCORES_ENABLED).toBe(false);expect(resolveProductDisplayVerdict(product,pet).canShowScore).toBe(false);
  render(<MemoryRouter><ProductRow product={product}/><ProductCard product={product}/><FeedAnalysisCard product={product} profile={pet}/></MemoryRouter>);
  expect(screen.queryByText(/^[A-F] \d+$|등급$|참고 \d+점$/)).toBeNull();
  expect(screen.getByText('점수 판정 보류')).toBeTruthy();expect(screen.getAllByText('0%').length).toBeGreaterThan(0);
});
it.each([false,true])('zero ingredients never promise that pet registration unlocks analysis (signed in %s)',signedIn=>{
  useStore.setState({isLoggedIn:signedIn,userId:signedIn?'qa-owner':null,profile:signedIn?pet:DEFAULT_USER_PET_PROFILE,
    selectedProduct:{...product,category:'supplement',ingredients:[],guaranteedAnalysis:undefined,analysisStatus:'unavailable'}});
  showDetail();
  expect(screen.queryByRole('button',{name:/로그인하기|등록하고/})).toBeNull();
  expect(screen.getByText(/반려동물을 등록해도 제품 정보 보완이 먼저 필요/)).toBeTruthy();
  expect(screen.queryByText(/반려동물을 등록하면 제품 궁합/)).toBeNull();
});
it('a source conflict takes priority over ten label matches',()=>{
  expect(describeIngredientAvailability({...product,analysisStatus:'blocked',confirmedLabelIngredientCount:10,
    ingredientLabelEntries:[{rawName:'닭고기',sourceVerified:true,traitResolved:true}]} as Product).label).toBe('원료 표기 확인 필요');
});
it('shows the successful read in KST and refreshes the same ID on explicit request and reconnection',async()=>{
  let done!:()=>void;const fetch=vi.fn().mockResolvedValueOnce(undefined).mockImplementationOnce(()=>new Promise<void>(resolve=>{done=resolve;})).mockResolvedValue(undefined);
  useStore.setState({productDetailFetchedAt:'2026-11-28T15:30:00Z',isLoadingDetail:false,fetchProductDetail:fetch});showDetail();fetch.mockClear();
  expect(screen.getByRole('region',{name:'제품 정보 조회 상태'}).textContent).toContain('26. 11. 29.');
  const button=screen.getByRole('button',{name:'최신 정보 다시 불러오기'});fireEvent.click(button);fireEvent.click(button);expect(fetch).toHaveBeenCalledTimes(1);expect(fetch).toHaveBeenLastCalledWith('qa',true);
  await act(async()=>done());fireEvent(window,new Event('online'));expect(fetch).toHaveBeenCalledTimes(2);expect(fetch).toHaveBeenLastCalledWith('qa',true);
});
it('the report keeps guaranteed bounds and never publishes derived composition or energy without representative evidence',()=>{
  useStore.setState({selectedProduct:{...product,nutrientEvidence:[{nutrientCode:'crude_protein',name:'단백질',value:30,unit:'g/100g',basis:'as_fed',qualifier:'minimum',sourceUrl:'https://synthetic.example/qa',sourceVersion:'qa-only'}]}});
  render(<MemoryRouter initialEntries={['/analysis?productId=qa']}><AnalysisResult/></MemoryRouter>);
  fireEvent.click(screen.getByRole('button',{name:'영양소',exact:true}));
  expect(screen.getByText('≥30%')).toBeTruthy();
  expect(screen.queryByText('kcal / 100g')).toBeNull();
  expect(screen.queryByText(/^NFE는 100에서/)).toBeNull();
  expect(screen.getByRole('button',{name:'다른 제품 찾아보기'})).toBeTruthy();
});
it('failed detail lookup has same-product retry and search recovery without claiming offline cache',()=>{
  useStore.setState({selectedProduct:null,productDetailError:'서비스 응답에 문제가 있습니다. (문의 코드: PRODUCT_SERVER)'});
  showDetail();fireEvent.click(screen.getByRole('button',{name:'다시 불러오기'}));
  expect(useStore.getState().fetchProductDetail).toHaveBeenLastCalledWith('qa');
  expect(screen.getByRole('link',{name:'제품 검색으로 돌아가기'}).getAttribute('href')).toBe('/search');
  expect(screen.queryByText(/저장된 정보를 표시 중/)).toBeNull();
});
it('reviews require explicit rating selection and block repeated submit before completion',async()=>{
  let complete!:(value:null)=>void;api.createReview.mockImplementation(()=>new Promise<null>(resolve=>{complete=resolve;}));
  useStore.setState({isLoggedIn:true,userId:'qa-owner',profile:pet,pets:[pet]});showDetail();
  expect((screen.getByRole('button',{name:'별점 등록'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'별점 3점'}));
  const submit=screen.getByRole('button',{name:'별점 등록'});fireEvent.click(submit);fireEvent.click(submit);
  expect(api.createReview).toHaveBeenCalledTimes(1);expect(api.createReview).toHaveBeenCalledWith('qa-owner','qa',3);
  await act(async()=>complete(null));
  expect(screen.getByRole('button',{name:'별점 3점'}).getAttribute('aria-pressed')).toBe('true');
});
it('home starts a direct product-name search without requiring a profile',()=>{
  function Destination(){return <output data-testid="url">{useLocation().search}</output>;}
  render(<MemoryRouter><Home/><Destination/></MemoryRouter>);
  fireEvent.change(screen.getByRole('textbox',{name:'제품명 또는 브랜드 검색'}),{target:{value:'미니 인도어 어덜트'}});
  fireEvent.submit(screen.getByRole('search'));
  expect(new URLSearchParams(screen.getByTestId('url').textContent!).get('q')).toBe('미니 인도어 어덜트');
  expect(api.search).not.toHaveBeenCalled();
});
it('search retains globally ranked exact matches and appends later pages without score reordering',async()=>{
  vi.useFakeTimers();const unrelated={...product,id:'other',name:'다른 고평점 제품',averageRating:5,reviewsCount:100};
  api.search.mockResolvedValueOnce({products:[product,unrelated],nextOffset:100}).mockResolvedValueOnce({products:[{...product,id:'later',name:'뒤 페이지 제품'}],nextOffset:null});
  render(<MemoryRouter initialEntries={['/search?q=출시 검증용 제품']}><Search/></MemoryRouter>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(401);});
  expect(screen.getAllByRole('button',{name:/상세 보기$/}).map(e=>e.getAttribute('aria-label'))).toEqual(['출시 검증용 제품 상세 보기','다른 고평점 제품 상세 보기']);
  fireEvent.click(screen.getByRole('button',{name:'제품 더 보기',exact:true}));await act(async()=>{});
  expect(api.search).toHaveBeenLastCalledWith('출시 검증용 제품','전체',[],expect.objectContaining({sort:'relevance'}),100);
  expect(screen.getAllByRole('button',{name:/상세 보기$/}).map(e=>e.getAttribute('aria-label'))[0]).toBe('출시 검증용 제품 상세 보기');
  expect(screen.queryByText(SCORE_REVIEW_NOTICE)).toBeNull();
});
