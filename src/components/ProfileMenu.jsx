import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export default function ProfileMenu({ anchor, onClose, onLogout, account, flush, onError }) {
  const menuRef = useRef(null);
  const closeRef = useRef(onClose);
  const [busy, setBusy] = useState(false);
  closeRef.current = onClose;

  useEffect(() => {
    if (!anchor) return undefined;
    const menu = menuRef.current;
    menu?.querySelector('button')?.focus({ preventScroll: true });
    const closeOutside = (event) => {
      if (!busy && !menu?.contains(event.target) && !anchor.contains(event.target)) {
        closeRef.current(false);
      }
    };
    const closeOnScroll = (event) => {
      if (!busy && !(event.target instanceof Node && menu?.contains(event.target))) {
        closeRef.current(false);
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    window.addEventListener('scroll', closeOnScroll, true);
    window.addEventListener('resize', closeOnScroll);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
      window.removeEventListener('scroll', closeOnScroll, true);
      window.removeEventListener('resize', closeOnScroll);
    };
  }, [anchor, busy]);

  if (!anchor) return null;
  const rect = anchor.getBoundingClientRect();
  const width = Math.min(240, window.innerWidth - 16);
  const height = 115;
  const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
  const below = rect.bottom + 6;
  const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 6);
  const logout = async () => {
    setBusy(true);
    try {
      await flush();
      await onLogout();
    } catch (error) {
      onError(error);
      setBusy(false);
    }
  };
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    }
  };

  return createPortal(
    <div
      id="profile-menu"
      ref={menuRef}
      role="group"
      aria-label="Profile"
      style={{ top, left }}
      onKeyDown={onKeyDown}
    >
      <span className="profile-menu-label">Signed in as</span>
      <strong className="profile-menu-email">{account.email}</strong>
      <button type="button" onClick={logout} disabled={busy}>
        {busy ? 'Signing out…' : 'Sign out'}
      </button>
    </div>,
    document.body,
  );
}
