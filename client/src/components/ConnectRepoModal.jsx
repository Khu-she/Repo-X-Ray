import { useEffect, useMemo, useState } from 'react';
import { Lock, Search, Star, X } from 'lucide-react';
import { connectRepository, fetchGitHubRepos } from '../api/repos.js';
import { getApiErrorMessage } from '../api/client.js';

/**
 * Modal allowing users to browse their GitHub repositories and connect one for analysis.
 */
export function ConnectRepoModal({ open, onClose, onConnected, connectedFullNames = new Set() }) {
  const [repos, setRepos] = useState([]);
  const [loading, setLoading] = useState(false);
  const [connecting, setConnecting] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!open) return;
    let active = true;

    async function load() {
      setLoading(true);
      setError('');
      try {
        const list = await fetchGitHubRepos(1, 100);
        if (active) setRepos(list);
      } catch (err) {
        if (active) setError(getApiErrorMessage(err, 'Failed to fetch GitHub repositories'));
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        (r.description && r.description.toLowerCase().includes(q))
    );
  }, [repos, search]);

  if (!open) return null;

  const handleConnect = async (repo) => {
    setConnecting(repo.fullName);
    setError('');
    try {
      const result = await connectRepository(repo.owner, repo.name);
      onConnected(result.repo);
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err, `Failed to connect ${repo.fullName}`));
    } finally {
      setConnecting('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Connect a GitHub Repository</h2>
            <p className="text-xs text-slate-500">
              Select a repository to mine commit history and calculate risk analytics.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="border-b border-slate-200 px-5 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search your repositories..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {error && (
          <div className="mx-5 mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-3">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-sm text-slate-500">
              <div className="mr-2.5 h-4 w-4 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
              Loading your GitHub repositories...
            </div>
          ) : filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              No matching repositories found.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {filtered.map((repo) => {
                const isConnected = connectedFullNames.has(repo.fullName);
                const isBusy = connecting === repo.fullName;
                return (
                  <li
                    key={repo.githubId}
                    className="flex items-center justify-between gap-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-slate-900">
                          {repo.fullName}
                        </span>
                        {repo.private && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                            <Lock className="h-3 w-3" /> Private
                          </span>
                        )}
                      </div>
                      {repo.description && (
                        <p className="mt-0.5 truncate text-xs text-slate-500">{repo.description}</p>
                      )}
                      <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-400">
                        {repo.language && <span>{repo.language}</span>}
                        <span className="inline-flex items-center gap-1">
                          <Star className="h-3 w-3" /> {repo.stars}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isConnected || Boolean(connecting)}
                      onClick={() => handleConnect(repo)}
                      className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                        isConnected
                          ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                          : 'bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50'
                      }`}
                    >
                      {isConnected ? 'Connected' : isBusy ? 'Connecting...' : 'Connect'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
