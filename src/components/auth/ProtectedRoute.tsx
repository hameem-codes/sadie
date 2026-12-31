/**
 * ADRAB / SADIE Frontend — Protected Route Component
 *
 * Ensures that protected application screens (/cases, /copilot, /dashboard, etc.)
 * require an authenticated session. Unauthenticated users are redirected to /login.
 */

import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

export const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen w-full flex flex-col items-center justify-center bg-page text-primary select-none">
        <div className="w-12 h-12 rounded-2xl bg-surface border border-border-hairline flex items-center justify-center shadow-lg animate-pulse mb-4">
          <div className="w-5 h-5 rounded-full border-2 border-primary border-t-transparent animate-spin" />
        </div>
        <p className="font-serif text-sm text-secondary">Verifying clinical credentials...</p>
        <span className="font-mono text-[11px] text-muted mt-1">SADIE SECURITY GATEWAY</span>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
};

