import { useLocation, useNavigate } from 'react-router-dom';
import { useStore } from '../store/useStore';

export default function PetCompatibilityPrompt({ compact = false }: { compact?: boolean }) {
  const { isLoggedIn } = useStore();
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <button
      type="button"
      onClick={() => isLoggedIn
        ? navigate('/profile?tab=pets&add=1')
        : navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`, { state: { from: location.pathname + location.search } })}
      style={{
        width: '100%', textAlign: 'left', cursor: 'pointer',
        background: 'var(--vr-soft)', color: 'var(--vr-ink)',
        border: '1px solid var(--line)', borderRadius: compact ? 10 : 18,
        padding: compact ? '10px 12px' : '20px',
        fontSize: compact ? 12 : 16, fontWeight: 800, lineHeight: 1.6,
        wordBreak: 'keep-all',
      }}
    >
      {isLoggedIn ? '우리 아이 등록하고 궁합 확인하기' : '우리 아이와 궁합 확인하기'}
    </button>
  );
}
