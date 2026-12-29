import { useState, type FormEvent } from 'react';
import { X, Shield, Eye, EyeOff, LogIn, LogOut, Lock } from 'lucide-react';
import type { Language } from '../types';
import { t } from '../lib/i18n';
import {
  isSupabaseConfigured,
  signInWithEmail,
  signOutSupabase,
  type UserProfile
} from '../lib/supabase';

interface ResponderLoginScreenProps {
  open: boolean;
  lang: Language;
  authProfile: UserProfile | null;
  onClose: () => void;
  onAuthSuccess: () => void;
}

/**
 * Dedicated Responder Login screen in strict cyan (#00E5FF), white (#FFFFFF),
 * and black (#000000). Uses real Supabase Auth in live mode — never bypasses auth.
 */
export function ResponderLoginScreen({
  open,
  lang,
  authProfile,
  onClose,
  onAuthSuccess
}: ResponderLoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setBusy(true);
    setError(null);
    const res = await signInWithEmail(email.trim(), password);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? 'Invalid email or password.');
      return;
    }
    setPassword('');
    onAuthSuccess();
  };

  const handleSignOut = async () => {
    setBusy(true);
    await signOutSupabase();
    setBusy(false);
    onAuthSuccess();
  };

  return (
    <div
      className="panel-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Responder Login"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="panel-sheet" style={{ maxWidth: 440 }}>
        <div className="panel-header">
          <h3>
            <Shield size={20} aria-hidden="true" /> Responder Login
          </h3>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label={t(lang, 'close')}>
            <X size={20} />
          </button>
        </div>

        <div className="panel-body">
          {!isSupabaseConfigured ? (
            <div className="callout callout-white">
              <strong>Demo Mode Active:</strong> Live Supabase authentication is not configured yet.
              Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to{' '}
              <code>.env</code> and promote your first responder in the Supabase SQL Editor (see{' '}
              <code>SUPABASE_SETUP.md</code>).
            </div>
          ) : authProfile ? (
            <div className="card card-highlight" style={{ gap: 12 }}>
              <div className="row-between">
                <strong style={{ color: '#00E5FF' }}>{authProfile.displayName}</strong>
                <span className="badge badge-cyan">{authProfile.role.toUpperCase()}</span>
              </div>
              {authProfile.role === 'responder' ? (
                <div style={{ fontSize: '0.85rem' }}>
                  Verified responder session active. You have access to full SOS details, phone numbers,
                  and relief resource inventory management.
                </div>
              ) : (
                <div className="callout callout-white" style={{ fontSize: '0.82rem' }}>
                  Your account role is <strong>{authProfile.role}</strong>. Ask an administrator to
                  promote your profile to <code>responder</code> in the Supabase SQL Editor to unlock
                  private SOS details and inventory controls.
                </div>
              )}
              <button
                type="button"
                className="cta-btn cta-secondary"
                style={{ width: '100%', minHeight: 48 }}
                disabled={busy}
                onClick={() => void handleSignOut()}
              >
                <LogOut size={18} /> {busy ? 'Signing out...' : 'Sign Out'}
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="callout" style={{ fontSize: '0.82rem' }}>
                <Lock size={14} style={{ verticalAlign: -2, marginRight: 6 }} aria-hidden="true" />
                Responders only. Signing in unlocks private SOS phone numbers, medical notes, and
                inventory management enforced by Supabase RLS.
              </div>

              <div>
                <label className="field-label" htmlFor="responder-email">
                  Email
                </label>
                <input
                  id="responder-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="responder@assam.gov.in"
                  className="input"
                />
              </div>

              <div>
                <label className="field-label" htmlFor="responder-password">
                  Password
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="responder-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="input"
                    style={{ paddingRight: 48 }}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    style={{
                      position: 'absolute',
                      right: 8,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'transparent',
                      border: 'none',
                      color: '#00E5FF',
                      padding: 6
                    }}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    border: '2px solid #FFFFFF',
                    background: 'rgba(255,255,255,0.08)',
                    fontSize: '0.84rem',
                    fontWeight: 700
                  }}
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                className="cta-btn cta-primary"
                disabled={busy || !email.trim() || !password}
                style={{ width: '100%', minHeight: 52 }}
              >
                <LogIn size={18} /> {busy ? 'Signing in...' : 'Sign In as Responder'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
