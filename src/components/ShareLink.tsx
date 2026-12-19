import BottomSheet from './BottomSheet';

export default function ShareLink({ url, onClose }: { url: string | null; onClose: () => void }) {
  return <BottomSheet isOpen={Boolean(url)} onClose={onClose} title="링크 공유하기">
    <p style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 12 }}>자동 공유를 사용할 수 없는 경우 아래 주소를 선택해 복사해 주세요.</p>
    <input aria-label="공유 링크" type="url" readOnly value={url ?? ''}
      onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()}
      style={{ width: '100%', padding: 12, border: '1px solid var(--pdp-line)', borderRadius: 12, color: 'var(--text-dark)', background: 'var(--surface-alt)' }} />
  </BottomSheet>;
}
