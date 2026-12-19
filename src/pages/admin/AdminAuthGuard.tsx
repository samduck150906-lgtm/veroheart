import { useState, useEffect, type ReactNode } from 'react';
import { ShieldCheck, Lock, Loader2 } from 'lucide-react';
import { adminWrite } from '../../lib/supabase';
import {
  ADMIN_SESSION_EXPIRED_EVENT,
  clearAdminSession,
  readAdminToken,
  storeAdminToken,
} from '../../lib/adminSession';
import './admin.css';

interface AdminAuthGuardProps {
  children: ReactNode;
}

export default function AdminAuthGuard({ children }: AdminAuthGuardProps) {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [adminId, setAdminId] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    // 탭을 새로고침할 때도 세션 값만 믿지 않고 서버에서 다시 검증한다.
    const token = readAdminToken();
    let active = true;
    if (!token) {
      queueMicrotask(() => {
        if (active) setIsLoading(false);
      });
      return () => {
        active = false;
      };
    }
    adminWrite('verifyAdmin', {}, token)
      .then(() => {
        if (active) setIsAuthenticated(true);
      })
      .catch(() => {
        clearAdminSession();
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // 세션이 끊기면(8시간 TTL 만료, 서버 401) 어느 화면에 있든 로그인으로 돌린다.
  //
  // 이 처리가 없으면 화면마다 자기 문구로 감싼 오류가 뜬다 — 설정 화면은
  // "설정을 불러오지 못했습니다", 다이어리는 "다이어리 기록을 불러오지
  // 못했습니다". 정작 필요한 행동은 다시 로그인하는 것 하나뿐인데, 그 말이
  // 어디에도 나오지 않아 운영자는 기능이 고장 난 것으로 읽는다.
  useEffect(() => {
    const onExpired = () => {
      setIsAuthenticated(false);
      setIsLoading(false);
      setError('로그인이 만료되었습니다. 다시 로그인해 주세요.');
    };
    window.addEventListener(ADMIN_SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(ADMIN_SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const handleAdminLogin = async () => {
    if (isSubmitting) return;
    const id = adminId.trim();
    const pw = adminPassword.trim();
    if (!id || !pw) {
      setError('아이디와 비밀번호를 입력해 주세요.');
      return;
    }
    // 자격증명은 이 요청 한 번에만 쓰고, 브라우저에는 서버가 발급한 단기 서명 세션만 둔다.
    const credentialToken = btoa(`${id}:${pw}`);
    setIsSubmitting(true);
    setError('');
    try {
      let sessionToken: string;
      try {
        const response = await adminWrite<{ sessionToken?: string }>('createAdminSession', {}, credentialToken);
        if (!response.sessionToken) throw new Error('관리자 세션을 발급받지 못했습니다.');
        sessionToken = response.sessionToken;
      } catch (sessionError) {
        // 프런트가 Edge Function보다 먼저 배포되는 짧은 구간만 구버전 인증으로
        // 이어 간다. 새 서버가 배포되면 이 경로는 더 이상 실행되지 않는다.
        if (!(sessionError instanceof Error) || !sessionError.message.includes('알 수 없는 action')) {
          throw sessionError;
        }
        await adminWrite('verifyAdmin', {}, credentialToken);
        sessionToken = credentialToken;
      }
      storeAdminToken(sessionToken);
      setAdminPassword('');
      setIsAuthenticated(true);
    } catch {
      // 아이디 존재 여부를 구분하지 않는 단일 메시지 — 계정 열거 방지
      setError('아이디 또는 비밀번호를 확인해주세요.');
      setAdminPassword('');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="admin-auth-page">
        <Loader2 size={40} style={{ animation: 'spin 1s linear infinite', color: '#FFDD00' }} />
        <p style={{ marginTop: '14px', color: '#cbd5e1', fontWeight: 700 }}>인증 확인 중...</p>
        <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="admin-auth-page">
        <div className="admin-auth-card">
          <div
            style={{
              width: '72px',
              height: '72px',
              borderRadius: '20px',
              backgroundColor: '#FFF8D6',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 20px',
            }}
          >
            <ShieldCheck size={36} color="#171712" />
          </div>

          <div className="admin-auth-wordmark"><img src="/veroro-logo.png" width="100" height="21" alt="VERORO" /></div>
          <h1>Admin Console</h1>
          <p>관리자 계정으로 로그인하세요.</p>
          <p style={{ marginTop: '-8px' }}>추가 가입은 불가하며 지정된 관리자만 로그인할 수 있습니다.</p>

          <div className="admin-auth-field">
            <label htmlFor="admin-id" className="admin-visually-hidden">
              관리자 아이디
            </label>
            <input
              id="admin-id"
              type="text"
              autoComplete="username"
              placeholder="관리자 아이디 입력"
              value={adminId}
              onChange={(e) => { setAdminId(e.target.value); if (error) setError(''); }}
              onKeyDown={(e) => e.key === 'Enter' && handleAdminLogin()}
            />
          </div>

          <div className="admin-auth-field" style={{ position: 'relative' }}>
            <Lock size={18} style={{ position: 'absolute', left: '16px', top: '50%', transform: 'translateY(-50%)', color: '#475569' }} />
            <label htmlFor="admin-password" className="admin-visually-hidden">
              관리자 비밀번호
            </label>
            <input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              placeholder="관리자 비밀번호 입력"
              value={adminPassword}
              onChange={(e) => { setAdminPassword(e.target.value); if (error) setError(''); }}
              onKeyDown={(e) => e.key === 'Enter' && handleAdminLogin()}
              style={{
                paddingLeft: '46px',
              }}
            />
          </div>

          {error && <p className="admin-auth-error" role="alert">{error}</p>}

          <button type="button" onClick={handleAdminLogin} className="admin-auth-submit" disabled={isSubmitting}>
            {isSubmitting ? '인증 중…' : '인증하기'}
          </button>

          <div style={{ marginTop: '16px', fontSize: '12px', color: '#64748b', lineHeight: 1.6 }}>
            <div>신규 관리자 가입: 불가</div>
            <div style={{ marginTop: '10px' }}>
              계정 문의:{' '}
              <a href="mailto:veroro@eternalsix.com" style={{ color: '#d4a900' }}>
                veroro@eternalsix.com
              </a>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
