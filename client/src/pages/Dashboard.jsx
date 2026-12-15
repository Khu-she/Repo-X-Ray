import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Clock,
  FolderGit2,
  GitBranch,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { getApiErrorMessage } from '../api/client.js';
import { fetchConnectedRepos } from '../api/repos.js';
import { ConnectRepoModal } from '../components/ConnectRepoModal.jsx';
import { Navbar } from '../components/Navbar.jsx';
import { ScoreCard } from '../components/ScoreCard.jsx';

function healthTone(score) {
  if (score === null || score === undefined) return 'default';
  if (score >= 70) return 'good';
  if (score >= 45) return 'warn';
  return 'danger';
}

function healthBadgeStyle(score) {
  if (score === null || score === undefined) {
    return 'bg-slate-100 text-slate-600';
  }
  if (score >= 70) return 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200';
  if (score >= 45) return 'bg-amber-50 text-amber-700 ring-1 ring-amber-200';
  return 'bg-rose-50 text-rose-700 ring-1 ring-rose-200';
}

/**
 * Dashboard listing connected repositories, aggregate health scores, and Connect Repo modal.
 */
export function Dashboard() {
  const [repos, setRepos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);

  const loadRepos = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await fetchConnectedRepos();
      setRepos(list);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to load connected repositories'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRepos();
  }, [loadRepos]);

  const connectedFullNames = useMemo(
    () => new Set(repos.map((r) => r.fullName || `${r.owner}/${r.name}`)),
    [repos]
  );

  const avgHealth = useMemo(() => {
    const scored = repos.filter((r) => typeof r.healthScore === 'number');
    if (scored.length === 0) return null;
    const sum = scored.reduce((acc, r) => acc + r.healthScore, 0);
    return Math.round(sum / scored.length);
  }, [repos]);

  const syncedCount = useMemo(
    () => repos.filter((r) => Boolean(r.lastSyncedAt)).length,
    [repos]
  );

  const handleConnected = (newRepo) => {
    setRepos((prev) => {
      const exists = prev.some((r) => r._id === newRepo._id);
      return exists ? prev : [newRepo, ...prev];
    });
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Connected Repositories
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Monitor repository health, hotspots, bus factor, and PR risk from real Git history.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={loadRepos}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" />
              Connect repo
            </button>
          </div>
        </div>

        {/* Summary Score Cards */}
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <ScoreCard
            title="Connected Repos"
            value={repos.length}
            subtitle={`${syncedCount} synced at least once`}
            icon={FolderGit2}
          />
          <ScoreCard
            title="Average Health Score"
            value={avgHealth !== null ? `${avgHealth}/100` : '—'}
            subtitle="Based on hotspot density & ownership spread"
            tone={healthTone(avgHealth)}
            icon={ShieldCheck}
          />
          <ScoreCard
            title="Active Syncs"
            value={repos.filter((r) => r.syncStatus === 'running').length}
            subtitle="Background commit mining jobs"
            icon={RefreshCw}
          />
        </div>

        {error && (
          <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        {loading ? (
          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-44 animate-pulse rounded-xl border border-slate-200 bg-white p-5"
              />
            ))}
          </div>
        ) : repos.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
            <FolderGit2 className="mx-auto h-10 w-10 text-slate-300" />
            <h2 className="mt-3 text-base font-semibold text-slate-900">
              No repositories connected yet
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Connect any GitHub repository to analyze its commit history, hotspots, and bus factor.
            </p>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" />
              Connect your first repo
            </button>
          </div>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {repos.map((repo) => {
              const fullName = repo.fullName || `${repo.owner}/${repo.name}`;
              return (
                <Link
                  key={repo._id}
                  to={`/repos/${repo._id}`}
                  className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-indigo-300 hover:shadow-md"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-base font-semibold text-slate-900 group-hover:text-indigo-600">
                          {fullName}
                        </p>
                        <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <GitBranch className="h-3 w-3" />
                            {repo.defaultBranch}
                          </span>
                          <span>&middot;</span>
                          <span className="capitalize">{repo.syncStatus}</span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${healthBadgeStyle(
                          repo.healthScore
                        )}`}
                      >
                        {typeof repo.healthScore === 'number'
                          ? `${repo.healthScore}/100`
                          : 'Unsynced'}
                      </span>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-xs">
                      <div className="flex items-center gap-1.5 text-slate-600">
                        <Users className="h-3.5 w-3.5 text-slate-400" />
                        <span>
                          Bus factor:{' '}
                          <strong className="text-slate-900">
                            {repo.busFactor ?? '—'}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-slate-600">
                        <Clock className="h-3.5 w-3.5 text-slate-400" />
                        <span>
                          {repo.lastSyncedAt
                            ? new Date(repo.lastSyncedAt).toLocaleDateString()
                            : 'Never synced'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-medium text-indigo-600">
                    <span>Open X-Ray analytics</span>
                    <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </main>

      <ConnectRepoModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onConnected={handleConnected}
        connectedFullNames={connectedFullNames}
      />
    </div>
  );
}
