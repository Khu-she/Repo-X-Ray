import { Navigate, useSearchParams } from 'react-router-dom';
import { Activity, Flame, GitPullRequest, ShieldAlert, Users } from 'lucide-react';
import { GITHUB_LOGIN_URL } from '../api/auth.js';
import { useAuth } from '../context/AuthContext.jsx';

/**
 * Login page offering GitHub OAuth 2.0 authentication.
 */
export function Login() {
  const { user, loading } = useAuth();
  const [searchParams] = useSearchParams();
  const oauthError = searchParams.get('error');

  if (!loading && user) {
    return <Navigate to="/dashboard" replace />;
  }

  const features = [
    {
      icon: Flame,
      title: 'Code Hotspots',
      desc: 'Pinpoint high-churn, bug-prone files weighted by recent commit activity.',
    },
    {
      icon: Users,
      title: 'Bus Factor Risk',
      desc: 'Spot single-owner files (>= 80% ownership) before knowledge walks out the door.',
    },
    {
      icon: GitPullRequest,
      title: 'Co-Change & PR Risk',
      desc: 'Detect hidden temporal coupling and score open PRs before merging.',
    },
  ];

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Repo X-Ray</h1>
            <p className="text-xs text-slate-500">Git history risk &amp; coupling intelligence</p>
          </div>
        </div>

        <p className="mt-5 text-sm leading-relaxed text-slate-600">
          Connect your GitHub repositories to uncover hidden code hotspots, bus-factor risks,
          co-change coupling, and automated PR risk scores.
        </p>

        {oauthError && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>GitHub login failed: {oauthError}</span>
          </div>
        )}

        <a
          href={GITHUB_LOGIN_URL}
          className="mt-6 flex w-full items-center justify-center gap-2.5 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
        >
          <svg className="h-5 w-5 fill-current" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fillRule="evenodd"
              d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
              clipRule="evenodd"
            />
          </svg>
          Continue with GitHub
        </a>

        <div className="mt-7 space-y-3 border-t border-slate-100 pt-5">
          {features.map(({ icon: Icon, title, desc }) => (
            <div key={title} className="flex items-start gap-3">
              <div className="mt-0.5 rounded-lg bg-indigo-50 p-1.5 text-indigo-600">
                <Icon className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-800">{title}</p>
                <p className="text-xs text-slate-500">{desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
