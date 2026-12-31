/**
 * ADRAB / SADIE Frontend — Authentication Context & Session Provider
 *
 * Manages Supabase Auth user sessions, persistent tokens in browser storage,
 * real-time token refresh listeners, role attribution, and automatic 401 logout handling.
 */

import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from 'react';
import type { Session, User as SupabaseAuthUser } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { UserRole } from '../types';

export interface ClinicalUserProfile {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  department?: string;
  avatarUrl?: string;
  active: boolean;
}

export interface AuthContextType {
  user: ClinicalUserProfile | null;
  session: Session | null;
  loading: boolean;
  isAuthenticated: boolean;
  isConfigured: boolean;
  signIn: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  signOut: () => Promise<void>;
  switchDevRole: (role: UserRole) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const DEV_DEFAULT_ROLE: UserRole = 'Chief Surgeon';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<ClinicalUserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  // Helper to extract clinical profile from Supabase user metadata or defaults
  const mapSupabaseUserToProfile = useCallback((sbUser: SupabaseAuthUser): ClinicalUserProfile => {
    const meta = sbUser.user_metadata || {};
    const appMeta = sbUser.app_metadata || {};
    return {
      id: sbUser.id,
      email: sbUser.email || '',
      name: meta.name || meta.full_name || sbUser.email?.split('@')[0] || 'Clinical User',
      role: (appMeta.role || meta.role || 'Attending Surgeon') as UserRole,
      department: meta.department || 'Craniofacial Surgery',
      avatarUrl: meta.avatar_url,
      active: true,
    };
  }, []);

  // Initialize session from Supabase client or local storage
  useEffect(() => {
    let mounted = true;

    async function initAuth() {
      try {
        if (isSupabaseConfigured) {
          const { data, error } = await supabase.auth.getSession();
          if (error) {
            console.warn('[ADRAB Auth] Failed to restore Supabase session:', error.message);
          }
          if (mounted && data.session) {
            setSession(data.session);
            setUser(mapSupabaseUserToProfile(data.session.user));
            if (typeof window !== 'undefined') {
              localStorage.setItem('supabase_access_token', data.session.access_token);
            }
          }
        } else {
          // Development offline mode fallback
          const isProd = Boolean(import.meta.env?.PROD);
          if (!isProd && typeof window !== 'undefined') {
            const savedDevToken = localStorage.getItem('supabase_access_token') || localStorage.getItem('adrab_dev_token');
            const savedDevRole = (localStorage.getItem('adrab_dev_role') as UserRole) || DEV_DEFAULT_ROLE;
            if (savedDevToken) {
              setUser({
                id: 'usr-dev-offline',
                email: 'surgeon@sadie-omfs.org',
                name: 'Dr. Sarah Vance',
                role: savedDevRole,
                department: 'Craniofacial Surgery',
                active: true,
              });
            }
          }
        }
      } catch (err) {
        console.error('[ADRAB Auth] Initialization error:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    }

    initAuth();

    // Listen to real-time Supabase auth state transitions (token refresh, sign in, sign out)
    const { data: authListener } = supabase.auth.onAuthStateChange((event, currentSession) => {
      if (!mounted) return;

      if (currentSession) {
        setSession(currentSession);
        setUser(mapSupabaseUserToProfile(currentSession.user));
        if (typeof window !== 'undefined') {
          localStorage.setItem('supabase_access_token', currentSession.access_token);
        }
      } else {
        setSession(null);
        setUser(null);
        if (typeof window !== 'undefined') {
          localStorage.removeItem('supabase_access_token');
        }
      }
      setLoading(false);
    });

    // Handle global 401 Unauthorized events from apiFetch
    const handleUnauthorizedEvent = () => {
      if (mounted) {
        setSession(null);
        setUser(null);
        if (typeof window !== 'undefined') {
          localStorage.removeItem('supabase_access_token');
        }
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('adrab:auth:unauthorized', handleUnauthorizedEvent);
    }

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('adrab:auth:unauthorized', handleUnauthorizedEvent);
      }
    };
  }, [mapSupabaseUserToProfile]);

  // Sign In implementation
  const signIn = useCallback(
    async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
      setLoading(true);
      try {
        if (isSupabaseConfigured) {
          const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password,
          });

          if (error) {
            return { success: false, error: error.message };
          }

          if (data.session) {
            setSession(data.session);
            setUser(mapSupabaseUserToProfile(data.session.user));
            if (typeof window !== 'undefined') {
              localStorage.setItem('supabase_access_token', data.session.access_token);
            }
            return { success: true };
          }
          return { success: false, error: 'No active session returned.' };
        } else {
          // Offline Development Mode: simulate authentication for dev testing
          const isProd = Boolean(import.meta.env?.PROD);
          if (isProd) {
            return { success: false, error: 'Supabase authentication is not configured in this production environment.' };
          }

          if (!email || !password) {
            return { success: false, error: 'Email and password are required.' };
          }

          const roleMatch = email.toLowerCase().includes('resident')
            ? ('Junior Resident' as UserRole)
            : email.toLowerCase().includes('radio')
              ? ('Radiologist' as UserRole)
              : email.toLowerCase().includes('admin')
                ? ('Data Administrator' as UserRole)
                : DEV_DEFAULT_ROLE;

          const devToken = `test-token-${roleMatch.toLowerCase().replace(/\s+/g, '-')}`;
          const devUser: ClinicalUserProfile = {
            id: `usr-dev-${Date.now()}`,
            email,
            name: email.split('@')[0].replace('.', ' '),
            role: roleMatch,
            department: 'Craniofacial Surgery',
            active: true,
          };

          if (typeof window !== 'undefined') {
            localStorage.setItem('supabase_access_token', devToken);
            localStorage.setItem('adrab_dev_token', devToken);
            localStorage.setItem('adrab_dev_role', roleMatch);
          }
          setUser(devUser);
          return { success: true };
        }
      } catch (err: any) {
        return { success: false, error: err?.message || 'Authentication failed unexpectedly.' };
      } finally {
        setLoading(false);
      }
    },
    [mapSupabaseUserToProfile]
  );

  // Sign Out implementation
  const signOut = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      if (isSupabaseConfigured) {
        await supabase.auth.signOut();
      }
    } catch (err) {
      console.warn('[ADRAB Auth] Sign out warning:', err);
    } finally {
      setSession(null);
      setUser(null);
      if (typeof window !== 'undefined') {
        localStorage.removeItem('supabase_access_token');
        localStorage.removeItem('adrab_dev_token');
        localStorage.removeItem('adrab_dev_role');
      }
      setLoading(false);
    }
  }, []);

  // Offline Dev Role Switcher
  const switchDevRole = useCallback((role: UserRole) => {
    const isProd = Boolean(import.meta.env?.PROD);
    if (isProd) return;

    const devToken = `test-token-${role.toLowerCase().replace(/\s+/g, '-')}`;
    if (typeof window !== 'undefined') {
      localStorage.setItem('supabase_access_token', devToken);
      localStorage.setItem('adrab_dev_token', devToken);
      localStorage.setItem('adrab_dev_role', role);
    }
    setUser((prev) =>
      prev
        ? { ...prev, role }
        : {
            id: 'usr-dev-offline',
            email: 'surgeon@sadie-omfs.org',
            name: 'Dr. Sarah Vance',
            role,
            department: 'Craniofacial Surgery',
            active: true,
          }
    );
  }, []);

  const value = useMemo(
    () => ({
      user,
      session,
      loading,
      isAuthenticated: Boolean(user),
      isConfigured: isSupabaseConfigured,
      signIn,
      signOut,
      switchDevRole,
    }),
    [user, session, loading, signIn, signOut, switchDevRole]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

