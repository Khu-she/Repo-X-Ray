import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Flame,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Link2,
  RefreshCw,
  ShieldAlert,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchBusFactor,
  fetchCoupling,
  fetchHotspots,
  fetchPullRequests,
  fetchRepoSummary,
} from '../api/analytics.js';
import { getApiErrorMessage } from '../api/client.js';
import { fetchSyncStatus, triggerRepoSync } from '../api/repos.js';
import { BusFactorTable } from '../components/BusFactorTable.jsx';
import { CouplingGraph } from '../components/CouplingGraph.jsx';
import { Navbar } from '../components/Navbar.jsx';
import { ScoreCard } from '../components/ScoreCard.jsx';
import { TreemapHeatmap } from '../components/TreemapHeatmap.jsx';

const TABS = [
  { id: 'hotspots', label: 'Hotspots', icon: Flame },
  { id: 'bus-factor', label: 'Bus Factor', icon: Users },
  { id: 'coupling', label: 'Coupling', icon: Link2 },
  { id: 'prs', label: 'PRs', icon: GitPullRequest },
];

function riskBadge(level, score) {
  if (score === null || level === null) {
    return (
      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
        Not Analyzed
      </span>
    );
  }
  const styles = {
    low: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
    medium: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
    high: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  };
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${styles[level] || styles.low}`}>
      {level} ({score})
    </span>
  );
}

/**
 * RepoDetail page with sync progress bar, summary ScoreCards, and 4 analytics tabs.
 */
export function RepoDetail() {
  const { id } = useParams();
  const [activeTab, setActiveTab] = useState('hotspots');

  const [repo, setRepo] = useState(null);
  const [summary, setSummary] = useState(null);
  const [hotspots, setHotspots] = useState([]);
  const [busFactorData, setBusFactorData] = useState({ files: [], authors: [], busFactor: null });
  const [couplingPairs, setCouplingPairs] = useState([]);
  const [minCoupling, setMinCoupling] = useState(0.5);
  const [prs, setPrs] = useState([]);
  const [prsLoaded, setPrsLoaded] = useState(false);

  const [syncState, setSyncState] = useState({
    syncStatus: 'idle',
    syncProgress: 0,
    syncMessage: '',
    lastSyncedAt: null,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [syncError, setSyncError] = useState('');
  const pollRef = useRef(null);

  const loadAnalytics = useCallback(async () => {
    setError('');
    try {
      const [summaryRes, hotspotsRes, busRes, couplingRes] = await Promise.all([
        fetchRepoSummary(id),
        fetchHotspots(id, 80),
        fetchBusFactor(id),
        fetchCoupling(id, minCoupling),
      ]);

      setRepo(summaryRes.repo);
      setSummary(summaryRes.summary);
      setHotspots(hotspotsRes);
      setBusFactorData(busRes);
      setCouplingPairs(couplingRes.pairs);
      setSyncState({
        syncStatus: summaryRes.repo.syncStatus,
        syncProgress: summaryRes.repo.syncProgress ?? 0,
        syncMessage: summaryRes.repo.syncMessage || '',
        lastSyncedAt: summaryRes.repo.lastSyncedAt,
      });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to load repository analytics'));
    } finally {
      setLoading(false);
    }
  }, [id, minCoupling]);

  const loadPrs = useCallback(async () => {
    try {
      const list = await fetchPullRequests(id, 'open');
      setPrs(list);
      setPrsLoaded(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to load pull requests'));
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    loadAnalytics();
  }, [loadAnalytics]);

  useEffect(() => {
    if (activeTab === 'prs' && !prsLoaded) {
      loadPrs();
    }
  }, [activeTab, prsLoaded, loadPrs]);

  // Poll sync-status while background job is running
  useEffect(() => {
    if (syncState.syncStatus !== 'running') {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return undefined;
    }

    pollRef.current = setInterval(async () => {
      try {
        const status = await fetchSyncStatus(id);
        setSyncState(status);
        if (status.syncStatus !== 'running') {
          clearInterval(pollRef.current);
          pollRef.current = null;
          loadAnalytics();
        }
      } catch {
        // Ignore transient polling error; next tick will retry
      }
    }, 1500);

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [id, syncState.syncStatus, loadAnalytics]);

  const handleSync = async () => {
    setSyncError('');
    try {
      const status = await triggerRepoSync(id, 500);
      setSyncState((prev) => ({
        ...prev,
        syncStatus: status.syncStatus,
        syncProgress: status.syncProgress,
        syncMessage: status.syncMessage,
      }));
    } catch (err) {
      setSyncError(getApiErrorMessage(err, 'Failed to start repository sync'));
    }
  };

  const topChartData = hotspots.slice(0, 10).map((f) => ({
    name: f.path.split('/').pop(),
    fullPath: f.path,
    hotspotScore: f.hotspotScore,
  }));

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Link
          to="/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Dashboard
        </Link>

        {loading && !repo ? (
          <div className="mt-6 space-y-4">
            <div className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
              ))}
            </div>
          </div>
        ) : error && !repo ? (
          <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {error}
          </div>
        ) : (
          <>
            {/* Header & Sync Progress */}
            <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-2xl font-bold text-slate-900">
                      {repo?.fullName || `${repo?.owner}/${repo?.name}`}
                    </h1>
                    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      <GitBranch className="h-3 w-3" />
                      {repo?.defaultBranch}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {syncState.lastSyncedAt
                      ? `Last synced ${new Date(syncState.lastSyncedAt).toLocaleString()}`
                      : 'Not synced yet — click Sync History to mine the last 500 commits.'}
                  </p>
                </div>

                <div className="flex items-center gap-2.5">
                  <Link
                    to={`/repos/${id}/pr`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    PR Risk Checker
                  </Link>
                  <button
                    type="button"
                    onClick={handleSync}
                    disabled={syncState.syncStatus === 'running'}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-4 w-4 ${syncState.syncStatus === 'running' ? 'animate-spin' : ''}`}
                    />
                    {syncState.syncStatus === 'running' ? 'Syncing...' : 'Sync History'}
                  </button>
                </div>
              </div>

              {(syncState.syncStatus === 'running' ||
                syncState.syncStatus === 'failed' ||
                (syncState.syncMessage && syncState.syncProgress > 0 && syncState.syncProgress < 100)) && (
                <div className="mt-4 border-t border-slate-100 pt-4">
                  <div className="flex items-center justify-between text-xs">
                    <span
                      className={
                        syncState.syncStatus === 'failed' ? 'font-medium text-rose-600' : 'text-slate-600'
                      }
                    >
                      {syncState.syncMessage || 'Processing...'}
                    </span>
                    <span className="font-semibold text-slate-700">{syncState.syncProgress}%</span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        syncState.syncStatus === 'failed' ? 'bg-rose-500' : 'bg-indigo-600'
                      }`}
                      style={{ width: `${syncState.syncProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {syncError && (
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{syncError}</span>
                </div>
              )}
            </div>

            {error && (
              <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                {error}
              </div>
            )}

            {/* Headline ScoreCards */}
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <ScoreCard
                title="Health Score"
                value={
                  typeof summary?.healthScore === 'number' ? `${summary.healthScore}/100` : '—'
                }
                subtitle={`${summary?.totalFiles ?? 0} tracked files`}
                tone={
                  summary?.healthScore >= 70
                    ? 'good'
                    : summary?.healthScore >= 45
                    ? 'warn'
                    : summary?.healthScore != null
                    ? 'danger'
                    : 'default'
                }
              />
              <ScoreCard
                title="Repo Bus Factor"
                value={summary?.busFactor ?? '—'}
                subtitle="Min authors owning >= 50% of files"
                tone={summary?.busFactor === 1 ? 'danger' : 'default'}
                icon={Users}
              />
              <ScoreCard
                title="Single-Owner Files"
                value={summary?.singleOwnerFiles ?? 0}
                subtitle="Files with >= 80% single author"
                tone={summary?.singleOwnerFiles > 0 ? 'warn' : 'good'}
                icon={ShieldAlert}
              />
              <ScoreCard
                title="Synced Commits"
                value={summary?.totalCommits ?? 0}
                subtitle={`${summary?.coupledPairs ?? 0} strong co-change pairs`}
                icon={GitCommitHorizontal}
              />
            </div>

            {/* Navigation Tabs */}
            <div className="mt-8 border-b border-slate-200">
              <nav className="-mb-px flex gap-6 overflow-x-auto">
                {TABS.map(({ id: tabId, label, icon: Icon }) => {
                  const active = activeTab === tabId;
                  return (
                    <button
                      key={tabId}
                      type="button"
                      onClick={() => setActiveTab(tabId)}
                      className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-1 py-3 text-sm font-medium transition ${
                        active
                          ? 'border-indigo-600 text-indigo-600'
                          : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {label}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Tab Content */}
            <div className="mt-6">
              {activeTab === 'hotspots' && (
                <div className="space-y-6">
                  <TreemapHeatmap hotspots={hotspots} />

                  {topChartData.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Top 10 Risky Hotspot Files
                      </h3>
                      <p className="mb-4 text-xs text-slate-500">
                        Combined score from time-decayed commit frequency (50%), bugfix ratio (30%), and churn (20%).
                      </p>
                      <div className="h-72 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={topChartData}
                            layout="vertical"
                            margin={{ top: 5, right: 20, left: 40, bottom: 5 }}
                          >
                            <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 12 }} />
                            <YAxis
                              type="category"
                              dataKey="name"
                              width={140}
                              tick={{ fontSize: 11 }}
                            />
                            <Tooltip
                              formatter={(val) => [`${val} / 100`, 'Hotspot Score']}
                              labelFormatter={(_, payload) => payload?.[0]?.payload?.fullPath || ''}
                            />
                            <Bar dataKey="hotspotScore" radius={[0, 6, 6, 0]}>
                              {topChartData.map((entry) => (
                                <Cell
                                  key={entry.fullPath}
                                  fill={
                                    entry.hotspotScore >= 70
                                      ? '#ef4444'
                                      : entry.hotspotScore >= 40
                                      ? '#f59e0b'
                                      : '#10b981'
                                  }
                                />
                              ))}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'bus-factor' && (
                <div className="space-y-6">
                  {busFactorData.authors?.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Top Contributors by Owned Files
                      </h3>
                      <div className="mt-3 flex flex-wrap gap-2.5">
                        {busFactorData.authors.slice(0, 8).map((a) => (
                          <div
                            key={a.name}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                          >
                            <span className="font-semibold text-slate-800">{a.name}</span>
                            <span className="ml-2 text-slate-500">
                              {a.ownedFiles} primary file(s) &middot; {a.totalCommits} commits
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <BusFactorTable files={busFactorData.files || []} />
                </div>
              )}

              {activeTab === 'coupling' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">Minimum Coupling Score</p>
                      <p className="text-xs text-slate-500">
                        Showing pairs with &ge; 5 co-changes and coupling &ge; {Math.round(minCoupling * 100)}%
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min="0.5"
                        max="1"
                        step="0.05"
                        value={minCoupling}
                        onChange={(e) => setMinCoupling(Number(e.target.value))}
                        className="w-40 accent-indigo-600"
                      />
                      <span className="w-12 text-right text-xs font-semibold text-slate-700">
                        {Math.round(minCoupling * 100)}%
                      </span>
                    </div>
                  </div>

                  <CouplingGraph pairs={couplingPairs} />

                  {couplingPairs.length > 0 && (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
                      <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                        <thead className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase">
                          <tr>
                            <th className="px-4 py-3">File A</th>
                            <th className="px-4 py-3">File B</th>
                            <th className="px-4 py-3">Co-Changes</th>
                            <th className="px-4 py-3">Coupling</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {couplingPairs.map((p) => (
                            <tr key={`${p.fileA}-${p.fileB}`} className="hover:bg-slate-50/70">
                              <td className="px-4 py-2.5 font-mono text-xs text-slate-800">{p.fileA}</td>
                              <td className="px-4 py-2.5 font-mono text-xs text-slate-800">{p.fileB}</td>
                              <td className="px-4 py-2.5 text-slate-600">{p.coChangeCount}</td>
                              <td className="px-4 py-2.5 font-semibold text-indigo-600">
                                {Math.round(p.coupling * 100)}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'prs' && (
                <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
                  <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">Open Pull Requests</h3>
                      <p className="text-xs text-slate-500">
                        Select any PR to compute its risk score from hotspots, bus factor, and missing coupled files.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={loadPrs}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Reload PRs
                    </button>
                  </div>

                  {!prsLoaded ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                      Loading open pull requests...
                    </div>
                  ) : prs.length === 0 ? (
                    <div className="p-10 text-center text-sm text-slate-500">
                      No open pull requests found in this repository.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {prs.map((pr) => (
                        <li
                          key={pr.number}
                          className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2.5">
                              <span className="font-mono text-xs font-semibold text-slate-500">
                                #{pr.number}
                              </span>
                              <span className="truncate text-sm font-semibold text-slate-900">
                                {pr.title}
                              </span>
                              {riskBadge(pr.riskLevel, pr.riskScore)}
                            </div>
                            <p className="mt-1 text-xs text-slate-500">
                              by @{pr.author} &middot; updated{' '}
                              {new Date(pr.updatedAt).toLocaleDateString()}
                            </p>
                          </div>

                          <Link
                            to={`/repos/${id}/pr/${pr.number}`}
                            className="inline-flex shrink-0 items-center justify-center rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                          >
                            {pr.riskScore === null ? 'Analyze Risk' : 'View Risk Report'}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
