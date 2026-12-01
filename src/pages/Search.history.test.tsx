import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Search from './Search';
import { clearSearchViewMemory } from '../lib/searchViewMemory';
import { useStore } from '../store/useStore';
const api=vi.hoisted(()=>({search:vi.fn()}));
vi.mock('../lib/supabase',async original=>({...await original<typeof import('../lib/supabase')>(),searchProductsPage:api.search,getAllIngredients:async()=>[]}));
vi.mock('../lib/productCategories',async original=>({...await original<typeof import('../lib/productCategories')>(),useProductCategories:()=>[]}));
const first={id:'first',name:'첫 제품',brand:'브랜드',category:'food',imageUrl:'',ingredients:[],reviewsCount:0,averageRating:0};
let secondVisible=true;
beforeEach(()=>{vi.useFakeTimers();clearSearchViewMemory();secondVisible=true;useStore.setState({products:[],catalogRevision:0});
  api.search.mockReset().mockImplementation(async(_q,_category,_exclude,_filters,offset=0)=>({products:offset===0?[first]:secondVisible?[{...first,id:'second',name:'둘째 제품'}]:[],nextOffset:offset===0?100:null}));});
afterEach(()=>{cleanup();vi.useRealTimers();clearSearchViewMemory();});
function Back(){const navigate=useNavigate();return <button onClick={()=>navigate(-1)}>검색으로 복귀</button>;}
async function leaveAndReturn(removeSecond=false){
  render(<MemoryRouter initialEntries={['/search?q=제품&brand=브랜드&sort=rating']}><main className="app-main"><Routes><Route path="/search" element={<Search/>}/><Route path="/product/:id" element={<Back/>}/></Routes></main></MemoryRouter>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(401);});
  fireEvent.click(screen.getByRole('button',{name:'제품 더 보기',exact:true}));await act(async()=>{});
  const main=document.querySelector<HTMLElement>('.app-main')!;main.scrollTop=700;
  fireEvent.click(screen.getByRole('button',{name:'둘째 제품 상세 보기'}));main.scrollTop=0;
  secondVisible=!removeSecond;fireEvent.click(screen.getByRole('button',{name:'검색으로 복귀'}));
  await act(async()=>{await vi.advanceTimersByTimeAsync(401);});return main;
}
it('restores loaded pages, filters, sort and scroll after opening a product and going back',async()=>{
  const main=await leaveAndReturn();expect(main.scrollTop).toBe(700);
  expect(screen.getByRole('button',{name:'둘째 제품 상세 보기'})).toBeTruthy();
  expect(api.search).toHaveBeenCalledTimes(4);
  expect(api.search).toHaveBeenLastCalledWith('제품','전체',[],expect.objectContaining({brand:'브랜드',sort:'rating'}),100);
});
it('revalidates the whole restored prefix instead of reviving a product removed while away',async()=>{
  await leaveAndReturn(true);expect(screen.queryByRole('button',{name:'둘째 제품 상세 보기'})).toBeNull();
  expect(screen.getByRole('button',{name:'첫 제품 상세 보기'})).toBeTruthy();
});
