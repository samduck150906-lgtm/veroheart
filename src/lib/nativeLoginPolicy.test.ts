import { afterEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { isKakaoLoginEnabled, signInWithKakao } from './kakaoAuth';
vi.mock('./supabase', () => ({ isSupabaseConfigured: true, supabase: { auth: {} } }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
describe('native social login release policy', () => {
  it('keeps iOS Kakao disabled even when the web provider is enabled', async () => {
    vi.stubEnv('VITE_KAKAO_LOGIN_ENABLED', 'true');
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
    expect(isKakaoLoginEnabled()).toBe(false);
    await expect(signInWithKakao()).resolves.toMatchObject({ ok: false, reason: 'not_configured' });
  });
  it('allows the configured Android provider with native OAuth routing', () => {
    vi.stubEnv('VITE_KAKAO_LOGIN_ENABLED', 'true');
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    expect(isKakaoLoginEnabled()).toBe(true);
  });
  it('allows the configured web provider', () => {
    vi.stubEnv('VITE_KAKAO_LOGIN_ENABLED', 'true');
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('web');
    expect(isKakaoLoginEnabled()).toBe(true);
  });
});
