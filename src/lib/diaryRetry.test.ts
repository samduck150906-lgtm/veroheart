import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FeedingLogInput } from '../types';
const api=vi.hoisted(()=>({responses:[] as Array<{data:unknown;error:unknown}>,calls:[] as Array<[string,unknown]>,remove:vi.fn(),upload:vi.fn(),signed:vi.fn()}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({auth:{getSession:async()=>({data:{session:{user:{id:'22222222-2222-4222-8222-222222222222'}}}})},from:()=>{
  const chain:Record<string,unknown>={single:()=>Promise.resolve(api.responses.shift()),then:(resolve:(r:unknown)=>void)=>Promise.resolve(api.responses.shift()).then(resolve)};
  for(const method of ['insert','select','eq','limit'])chain[method]=(...args:unknown[])=>{api.calls.push([method,args]);return chain;};return chain;
},storage:{from:()=>({remove:api.remove,upload:api.upload,createSignedUrl:api.signed})}})}));
const request='11111111-1111-4111-8111-111111111111';const owner='22222222-2222-4222-8222-222222222222';
const input:FeedingLogInput={petId:'pet',productId:null,productType:'custom',customProductName:'QA',isCustomProduct:true,feedingDate:'2026-11-28',feedingTime:'09:00',mealPeriod:'morning',amount:25,unit:'g',memo:null,preferenceLevel:null,reactionNote:null,imageUrl:null};
const row={id:request,user_id:owner,pet_id:'pet',product_id:null,product_type:'custom',custom_product_name:'QA',is_custom_product:true,feeding_date:'2026-11-28',feeding_time:'09:00:00',meal_period:'morning',amount:'25',unit:'g',memo:null,preference_level:null,reaction_note:null,image_url:null,products:null};
beforeEach(()=>{vi.resetModules();vi.stubEnv('VITE_SUPABASE_URL','https://test.supabase.co');vi.stubEnv('VITE_SUPABASE_ANON_KEY','public-test');api.responses=[];api.calls=[];api.remove.mockReset().mockResolvedValue({error:null});api.upload.mockReset();api.signed.mockReset();});
afterEach(()=>vi.unstubAllEnvs());
it('recovers a committed same-payload request without inserting a second diary entry',async()=>{
  api.responses=[{data:null,error:{code:'23505'}},{data:row,error:null}];
  const {createFeedingLog}=await import('./supabase');const saved=await createFeedingLog(owner,input,request);
  expect(saved?.id).toBe(request);expect(api.calls.filter(([method])=>method==='insert')).toHaveLength(1);
  expect(api.calls).toContainEqual(['eq',['user_id',owner]]);expect(api.calls).toContainEqual(['eq',['id',request]]);
});
it.each([null,{...row,memo:'different request'}])('does not return a missing/foreign/different payload on a duplicate ID',async data=>{
  api.responses=[{data:null,error:{code:'23505'}},{data,error:data?null:{code:'PGRST116'}}];
  const {createFeedingLog}=await import('./supabase');expect(await createFeedingLog(owner,input,request)).toBeNull();
});
it.each([[{id:request}],null])('preserves a possibly committed photo when references exist or lookup fails',async data=>{
  api.responses=[{data,error:data?null:{code:'NETWORK'}}];
  const {removeUnattachedFeedingPhoto}=await import('./supabase');await removeUnattachedFeedingPhoto(owner,`${owner}/${request}.png`);
  expect(api.remove).not.toHaveBeenCalled();
});
it('removes only a proven unattached owner photo',async()=>{
  api.responses=[{data:[],error:null}];const {removeUnattachedFeedingPhoto}=await import('./supabase');
  await removeUnattachedFeedingPhoto(owner,`${owner}/${request}.png`);expect(api.remove).toHaveBeenCalledWith([`${owner}/${request}.png`]);
});
it('reuses the stable own photo after an upload response was lost, without overwriting',async()=>{
  api.upload.mockResolvedValue({error:{statusCode:'409'}});api.signed.mockResolvedValue({data:{signedUrl:'https://test.invalid/own-signed'},error:null});
  const {uploadFeedingLogPhoto}=await import('./supabase');const file=new File(['synthetic PNG fixture'],'qa.png',{type:'image/png'});
  expect(await uploadFeedingLogPhoto(owner,file,request)).toBe(`${owner}/${request}.png`);
  expect(api.upload).toHaveBeenCalledWith(`${owner}/${request}.png`,file,expect.objectContaining({upsert:false}));
});
