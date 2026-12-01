import { beforeEach, expect, it, vi } from 'vitest';
const api=vi.hoisted(()=>({add:vi.fn(),success:vi.fn()}));
vi.mock('../lib/supabase',()=>({supabase:{},isSupabaseConfigured:false,addFavorite:api.add,removeFavorite:vi.fn()}));
vi.mock('./useNotification',()=>({notify:{success:api.success,error:vi.fn(),warning:vi.fn()}}));
beforeEach(()=>{vi.resetModules();api.add.mockReset();api.success.mockReset();});
it('does not report save success while pending or after failure',async()=>{
  let finish!:(ok:boolean)=>void;api.add.mockImplementation(()=>new Promise<boolean>(r=>{finish=r;}));
  const {useStore}=await import('./useStore');useStore.setState({userId:'qa-owner',isLoggedIn:true,favorites:[]});
  const task=useStore.getState().toggleFavorite('product');expect(api.success).not.toHaveBeenCalled();
  finish(false);await task;expect(api.success).not.toHaveBeenCalled();expect(useStore.getState().favorites).toEqual([]);
});
it('reports success only after the current session confirms persistence',async()=>{
  api.add.mockResolvedValue(true);const {useStore}=await import('./useStore');useStore.setState({userId:'qa-owner',isLoggedIn:true,favorites:[]});
  await useStore.getState().toggleFavorite('product');expect(api.success).toHaveBeenCalledTimes(1);
});
