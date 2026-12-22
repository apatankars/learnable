import { useState, useRef, useEffect } from 'react';
import type { User } from '@supabase/supabase-js';

interface UserMenuProps {
  user: User;
  onSignOut: () => void;
}

export function UserMenu({ user, onSignOut }: UserMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const initials = user.email?.slice(0, 2).toUpperCase() ?? '??';

  return (
    <div ref={ref} className="relative ml-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="btn btn-primary btn-icon !rounded-full"
        aria-label={`Account menu for ${user.email}`}
        aria-expanded={open}
      >
        {initials}
      </button>
      {open && (
        <div className="panel absolute right-0 top-13 z-50 min-w-52 p-3">
          <p className="truncate px-2 pb-2 muted">{user.email}</p>
          <button type="button" className="btn w-full" onClick={() => { setOpen(false); onSignOut(); }}>Sign out</button>
        </div>
      )}
    </div>
  );
}
