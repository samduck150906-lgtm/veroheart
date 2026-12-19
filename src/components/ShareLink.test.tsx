import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import ShareLink from './ShareLink';
import { useShareLink } from '../hooks/useShareLink';

vi.mock('@capacitor/share', () => ({ Share: { share: vi.fn() } }));

const url = 'https://veroro-app.netlify.app/product/fixture';

function Example() {
  const link = useShareLink();
  return <><button onClick={() => void link.share({ title: 'VeRoRo', url })}>공유</button><ShareLink url={link.manualLink} onClose={link.close} /></>;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('product link sharing', () => {
  it('lets users select the public address if sharing and clipboard access fail', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    vi.stubGlobal('navigator', { share: vi.fn().mockRejectedValue(new Error('unavailable')), clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    render(<Example />);
    fireEvent.click(screen.getByRole('button', { name: '공유' }));
    const input = await screen.findByRole('textbox', { name: '공유 링크' });
    expect((input as HTMLInputElement).value).toBe(url);
    expect((input as HTMLInputElement).readOnly).toBe(true);
  });

  it('opens native sharing with the public HTTPS URL', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const native = vi.spyOn(Share, 'share').mockResolvedValue({});
    render(<Example />);
    fireEvent.click(screen.getByRole('button', { name: '공유' }));
    await waitFor(() => expect(native).toHaveBeenCalledWith({ title: 'VeRoRo', url }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
