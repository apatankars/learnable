import { useState, useRef, useEffect } from 'react';
import { Segmented } from '../ui/Segmented';

interface AuthModalProps {
  onClose: () => void;
  onSignIn: (email: string, password: string) => Promise<Error | null>;
  onSignUp: (email: string, password: string) => Promise<Error | null>;
}

type Tab = 'signin' | 'signup';

export function AuthModal({ onClose, onSignIn, onSignUp }: AuthModalProps) {
  const [tab, setTab] = useState<Tab>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => { emailRef.current?.focus(); }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setLoading(true);

    const err = tab === 'signin'
      ? await onSignIn(email, password)
      : await onSignUp(email, password);

    setLoading(false);
    if (err) {
      setError(err.message);
    } else if (tab === 'signup') {
      setSuccessMsg('Check your email to confirm your account, then sign in.');
      setTab('signin');
      setPassword('');
    } else {
      onClose();
    }
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={tab === 'signin' ? 'Sign in' : 'Create account'}>
      <div className="panel flex flex-col gap-5">
        <div>
          <h2 className="text-3xl">{tab === 'signin' ? 'Sign in' : 'Create an account'}</h2>
          <p className="mt-1 muted">Keeps your progress on every device, and unlocks Learn, Daily review, Practice and Versus.</p>
        </div>
        <Segmented
          label="Account"
          options={[{ id: 'signin', label: 'Sign in' }, { id: 'signup', label: 'New account' }]}
          value={tab}
          onChange={(id) => { setTab(id); setError(''); setSuccessMsg(''); }}
        />
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {successMsg && <p className="note" style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }} role="status">{successMsg}</p>}
          {error && <p className="note" style={{ background: 'var(--miss-soft)', color: 'var(--miss)' }} role="alert">{error}</p>}
          <label className="font-bold">
            Email
            <input ref={emailRef} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="field mt-1" />
          </label>
          <label className="font-bold">
            Password
            <input
              type="password"
              autoComplete={tab === 'signin' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              className="field mt-1"
            />
          </label>
          <div className="mt-1 flex gap-2">
            <button type="button" className="btn btn-lg" onClick={onClose}>Cancel</button>
            <button type="submit" disabled={loading} className="btn btn-primary btn-lg flex-1">
              {loading ? 'One moment' : tab === 'signin' ? 'Sign in' : 'Create account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
