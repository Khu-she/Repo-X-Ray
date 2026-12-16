import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ChatAssistant } from './components/ChatAssistant.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { Dashboard } from './pages/Dashboard.jsx';
import { Login } from './pages/Login.jsx';
import { PRRisk } from './pages/PRRisk.jsx';
import { RepoDetail } from './pages/RepoDetail.jsx';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <Dashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/repos/:id"
            element={
              <ProtectedRoute>
                <RepoDetail />
              </ProtectedRoute>
            }
          />
          <Route
            path="/repos/:id/pr"
            element={
              <ProtectedRoute>
                <PRRisk />
              </ProtectedRoute>
            }
          />
          <Route
            path="/repos/:id/pr/:number"
            element={
              <ProtectedRoute>
                <PRRisk />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
        <ChatAssistant />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
