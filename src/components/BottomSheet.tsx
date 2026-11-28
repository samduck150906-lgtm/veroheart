import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { lockAppScroll, unlockAppScroll } from '../utils/scroll';

interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  /** 커스텀 푸터. 지정하지 않으면 기본 "확인" 버튼을 노출한다. null이면 푸터 없음. */
  footer?: React.ReactNode | null;
  /** 헤더 우측 보조 슬롯(예: 활성 필터 개수 배지) */
  headerRight?: React.ReactNode;
  /** 시트 최대 높이 — 긴 콘텐츠는 내부에서 스크롤된다. 기본 88vh */
  maxHeight?: string;
  /** Temporarily hide a parent sheet while preserving its contents and scroll position. */
  suspended?: boolean;
}

export default function BottomSheet({
  isOpen,
  onClose,
  title,
  children,
  footer,
  headerRight,
  maxHeight = '88vh',
  suspended = false,
}: BottomSheetProps) {
  const [isRendered, setIsRendered] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen || suspended) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const controls = () => Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])'))
      .filter(element => !element.closest('[hidden]') && getComputedStyle(element).display !== 'none' && getComputedStyle(element).visibility !== 'hidden');
    (controls()[0] ?? dialog).focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = controls();
      const first = items[0] ?? dialog;
      const last = items.at(-1) ?? dialog;
      if (!dialog.contains(document.activeElement) || !items.length ||
          (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener('keydown', trap);
    return () => {
      document.removeEventListener('keydown', trap);
      if (previous?.isConnected) previous.focus();
    };
  }, [isOpen, suspended]);

  useEffect(() => {
    if (!isOpen) {
      const timer = setTimeout(() => setIsRendered(false), 300); // match transition duration
      return () => clearTimeout(timer);
    }
    // 열릴 때 즉시 마운트(등장) → 닫힐 때는 트랜지션 후 언마운트. 의도된 enter/exit 패턴.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsRendered(true);
    // 시트가 열려 있는 동안 뒤 화면을 잠근다. 정리 함수를 두어야 시트 안에서
    // 화면을 이동해 컴포넌트가 통째로 사라져도 잠금이 남지 않는다.
    lockAppScroll();
    return () => unlockAppScroll();
  }, [isOpen]);

  // Esc 로 닫기(접근성)
  useEffect(() => {
    if (!isOpen || suspended) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, suspended, onClose]);

  if (!isRendered && !isOpen) return null;

  // 포털로 document.body 에 렌더 — 조상의 transform(animate-fade-in) 이
  // position:fixed 를 가두어 하단 네비 아래로 깔리는 문제를 피한다.
  return createPortal(
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{ display: suspended ? 'none' : undefined, position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.4)', zIndex: 9998, opacity: isOpen ? 1 : 0, transition: 'opacity 0.3s ease' }}
      />

      {/* Sheet */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          position: 'fixed', bottom: 0, left: '50%',
          transform: `translateX(-50%) translateY(${isOpen ? '0' : '100%'})`,
          width: '100%', maxWidth: '480px', maxHeight,
          display: suspended ? 'none' : 'flex', flexDirection: 'column',
          backgroundColor: 'var(--surface-elevated, #fff)', borderTopLeftRadius: '28px', borderTopRightRadius: '28px',
          zIndex: 9999, transition: 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
          padding: '12px 24px 0', boxShadow: '0 -10px 40px rgba(0,0,0,0.12)',
        }}
      >
        {/* Handle */}
        <div style={{ width: '40px', height: '4px', backgroundColor: '#E5E8EB', borderRadius: '4px', margin: '0 auto 16px auto', flexShrink: 0 }} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', gap: '12px', flexShrink: 0 }}>
          <h3 style={{ fontSize: '20px', fontWeight: 800, color: 'var(--text-dark, #191F28)', display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            {title}
            {headerRight}
          </h3>
          <button onClick={onClose} aria-label="닫기" style={{ background: 'none', border: 'none', color: '#8B95A1', cursor: 'pointer', padding: '4px', display: 'flex', flexShrink: 0 }}>
            <X size={24} />
          </button>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: '8px' }}>
          {children}
        </div>

        {footer === undefined ? (
          <div style={{ flexShrink: 0, padding: '16px 0 max(16px, env(safe-area-inset-bottom, 16px))' }}>
            <button
              className="btn btn-primary ui-press"
              style={{ width: '100%', padding: '16px', borderRadius: '20px', fontWeight: 800, fontSize: '17px' }}
              onClick={onClose}
            >
              확인
            </button>
          </div>
        ) : footer === null ? null : (
          <div style={{ flexShrink: 0, padding: '14px 0 max(16px, env(safe-area-inset-bottom, 16px))', borderTop: '1px solid rgba(28,25,23,0.06)' }}>
            {footer}
          </div>
        )}
      </div>
    </>,
    document.body,
  );
}
