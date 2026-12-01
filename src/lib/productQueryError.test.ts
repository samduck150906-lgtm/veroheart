import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyProductQueryError, productQueryWithDeadline, ProductQueryError } from './productQueryError';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
describe('product lookup failure classification and deadline', () => {
  it.each([
    [{code:'42501'},'permission'], [{status:401},'authentication'],
    [{code:'42703'},'configuration'], [{code:'57014'},'timeout'],
    [new TypeError('Failed to fetch'),'network'], [{code:'XX000'},'server'],
  ])('keeps service failures distinct: %j', (input, expected) => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const error=classifyProductQueryError(input);
    expect(error.kind).toBe(expected);
    expect(error.message).not.toMatch(/오프라인|제품을 찾을 수 없습니다|XX000|42501/);
  });
  it('uses offline copy only when the browser reports no connection', () => {
    vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
    expect(classifyProductQueryError(new TypeError()).kind).toBe('offline');
  });
  it('ends a stalled request, aborts its transport and ignores its late result', async () => {
    vi.useFakeTimers(); let signal!:AbortSignal; let resolve!:(value:string)=>void;
    const request=productQueryWithDeadline(s=>{signal=s;return new Promise<string>(r=>{resolve=r;});},100);
    const rejected=expect(request).rejects.toMatchObject({kind:'timeout',reference:'PRODUCT_TIMEOUT'});
    await vi.advanceTimersByTimeAsync(100); await rejected;
    expect(signal.aborted).toBe(true);resolve('late');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('clears the deadline after success without retrying', async () => {
    vi.useFakeTimers();const request=vi.fn().mockResolvedValue('ok');
    expect(await productQueryWithDeadline(request,100)).toBe('ok');
    expect(request).toHaveBeenCalledTimes(1);expect(vi.getTimerCount()).toBe(0);
    expect(classifyProductQueryError(new ProductQueryError('permission')).kind).toBe('permission');
  });
});
