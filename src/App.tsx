import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ToastProvider } from './components/ui/Toast';
import { AuthProvider } from './context/AuthContext';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { AppLayout } from './components/layout/AppLayout';
import { Home } from './pages/Home';
import { Cases } from './pages/Cases';
import { CaseWorkspace } from './pages/CaseWorkspace';
import { Insights } from './pages/Insights';
import { Knowledge } from './pages/Knowledge';
import { Copilot } from './pages/Copilot';
import { Users } from './pages/Users';
import { Login } from './pages/Login';

export const App: React.FC = () => {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Public authentication route */}
            <Route path="/login" element={<Login />} />

            {/* Protected application layout and routes */}
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <AppLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="/copilot" replace />} />
              <Route path="dashboard" element={<Home />} />
              <Route path="cases" element={<Cases />} />
              <Route path="cases/:caseId" element={<CaseWorkspace />} />
              <Route path="insights" element={<Insights />} />
              <Route path="knowledge" element={<Knowledge />} />
              <Route path="users" element={<Users />} />
              <Route path="copilot" element={<Copilot />} />
              <Route path="*" element={<Navigate to="/copilot" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
};

export default App;
