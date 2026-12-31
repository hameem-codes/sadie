/**
 * ADRAB / SADIE Frontend — Clinical Authentication Gateway (Login)
 *
 * Provides genuine Supabase Auth login with session persistence,
 * adhering to the SADIE visual design system (Lora typography, warm neutral palette,
 * eyebrow badges, and high-contrast radiographic dark/light mode compatibility).
 */

import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Sparkles,
  Lock,
  Mail,
  ArrowRight,
  AlertCircle,
  ShieldCheck,
  CheckCircle2,
  Info
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui/Button';
import { UserRole } from '../types';

export const Login: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn, isConfigured, switchDevRole, isAuthenticated } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // If already authenticated, redirect to destination or /copilot
  React.useEffect(() => {
    if (isAuthenticated) {
      const from = (location.state as any)?.from?.pathname || '/copilot';
      navigate(from, { replace: true });
    }
  }, [isAuthenticated, navigate, location]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!email.trim() || !password.trim()) {
      setErrorMessage('Please provide both institutional email and credentials.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await signIn(email.trim(), password.trim());
      if (res.success) {
        const from = (location.state as any)?.from?.pathname || '/copilot';
        navigate(from, { replace: true });
      } else {
        setErrorMessage(res.error || 'Authentication rejected. Verify your credentials.');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to connect to authentication server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickDevRole = (role: UserRole) => {
    switchDevRole(role);
    const from = (location.state as any)?.from?.pathname || '/copilot';
    navigate(from, { replace: true });
  };

  return (
    <div className="min-h-screen w-full bg-page flex flex-col justify-between p-4 sm:p-6 md:p-10 select-none">
      {/* Top Header Badge */}
      <header className="w-full max-w-5xl mx-auto flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-surface border border-border-hairline flex items-center justify-center shadow-sm">
            <Sparkles className="w-5 h-5 text-accent" />
          </div>
          <div>
            <span className="font-serif text-lg font-bold tracking-tight text-primary">SADIE</span>
            <span className="ml-2 text-xs font-mono text-muted uppercase tracking-wider">OMFS Clinical Suite</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-3 py-1 rounded-pill bg-surface border border-border-hairline text-[11px] font-mono text-secondary">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            <span>RLS Active</span>
          </div>
        </div>
      </header>

      {/* Main Authentication Card */}
      <main className="w-full max-w-md mx-auto my-auto py-8">
        <div className="rounded-2xl bg-surface border border-border-hairline p-6 sm:p-8 shadow-2xl backdrop-blur-md">
          {/* Eyebrow and Title */}
          <div className="mb-6 text-center">
            <span className="inline-block px-2.5 py-0.5 rounded-pill bg-elevated border border-border-hairline text-[10px] font-mono uppercase tracking-wider text-muted mb-2">
              Clinical Security Gateway
            </span>
            <h1 className="font-serif text-2xl font-bold text-primary tracking-tight">Institutional Sign In</h1>
            <p className="text-xs text-secondary mt-1.5 font-sans">
              Enter your clinical credentials to access patient cases, surgical plans, and research copilot.
            </p>
          </div>

          {/* Offline Development Notice (if Supabase not yet live configured) */}
          {!isConfigured && (
            <div className="mb-5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200">
              <div className="flex items-start gap-2">
                <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-medium text-amber-300 block">Local Development Mode</span>
                  <span className="text-[11px] text-amber-200/80 leading-relaxed block mt-0.5">
                    Live Supabase credentials are not detected in environment variables. You can enter any test credentials or use quick role sign-in below.
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Error Message */}
          {errorMessage && (
            <div className="mb-5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300 flex items-start gap-2 animate-fade-in">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-mono uppercase tracking-wider text-secondary mb-1.5" htmlFor="email-input">
                Institutional Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="email-input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="surgeon@hospital.org"
                  required
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-elevated border border-border-hairline text-sm text-primary placeholder:text-muted focus:outline-none focus:border-border-subtle focus:ring-1 focus:ring-accent transition-all font-sans"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-mono uppercase tracking-wider text-secondary mb-1.5" htmlFor="password-input">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="password-input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  required
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-elevated border border-border-hairline text-sm text-primary placeholder:text-muted focus:outline-none focus:border-border-subtle focus:ring-1 focus:ring-accent transition-all font-sans"
                />
              </div>
            </div>

            <Button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-btn-primary-bg text-btn-primary-text font-medium text-sm flex items-center justify-center gap-2 shadow-md hover-lift transition-all cursor-pointer mt-2"
            >
              {submitting ? (
                <>
                  <div className="w-4 h-4 rounded-full border-2 border-btn-primary-text border-t-transparent animate-spin" />
                  <span>Authenticating...</span>
                </>
              ) : (
                <>
                  <span>Authenticate Session</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </Button>
          </form>

          {/* Quick Role Selection (Dev Mode Only) */}
          {!isConfigured && (
            <div className="mt-6 pt-5 border-t border-border-hairline">
              <span className="text-[10px] font-mono uppercase tracking-wider text-muted block text-center mb-2.5">
                Quick Dev Role Access
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => handleQuickDevRole('Chief Surgeon')}
                  className="p-2 rounded-lg bg-elevated hover:bg-surface border border-border-hairline text-secondary hover:text-primary transition-all text-left flex items-center justify-between cursor-pointer"
                >
                  <span className="font-serif">Chief Surgeon</span>
                  <CheckCircle2 className="w-3.5 h-3.5 text-accent" />
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickDevRole('Attending Surgeon')}
                  className="p-2 rounded-lg bg-elevated hover:bg-surface border border-border-hairline text-secondary hover:text-primary transition-all text-left flex items-center justify-between cursor-pointer"
                >
                  <span className="font-serif">Attending</span>
                  <CheckCircle2 className="w-3.5 h-3.5 text-secondary" />
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickDevRole('Radiologist')}
                  className="p-2 rounded-lg bg-elevated hover:bg-surface border border-border-hairline text-secondary hover:text-primary transition-all text-left flex items-center justify-between cursor-pointer"
                >
                  <span className="font-serif">Radiologist</span>
                  <CheckCircle2 className="w-3.5 h-3.5 text-secondary" />
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickDevRole('Junior Resident')}
                  className="p-2 rounded-lg bg-elevated hover:bg-surface border border-border-hairline text-secondary hover:text-primary transition-all text-left flex items-center justify-between cursor-pointer"
                >
                  <span className="font-serif">Junior Resident</span>
                  <CheckCircle2 className="w-3.5 h-3.5 text-secondary" />
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Clinical Safety & Regulatory Notice Footer */}
      <footer className="w-full max-w-5xl mx-auto text-center py-4 text-[11px] text-muted space-y-1 font-mono">
        <p>Protected Health Information (PHI) Gateway. Access restricted to authorized clinical staff.</p>
        <p className="text-[10px] text-muted/80">
          ADRAB Invariant: Automated diagnostic scoring and healing predictions are strictly disabled.
        </p>
      </footer>
    </div>
  );
};

