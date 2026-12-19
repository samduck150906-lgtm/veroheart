import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { notify } from '../store/useNotification';

export function useShareLink() {
  const [manualLink, setManualLink] = useState<string | null>(null);

  const share = async (data: { url: string; title: string; text?: string }) => {
    try {
      if (Capacitor.isNativePlatform()) {
        await Share.share(data);
        return;
      }
      if (navigator.share) {
        await navigator.share(data);
        return;
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(data.url);
      notify.success('공유 링크를 복사했습니다');
    } catch {
      setManualLink(data.url);
    }
  };

  return { share, manualLink, close: () => setManualLink(null) };
}
