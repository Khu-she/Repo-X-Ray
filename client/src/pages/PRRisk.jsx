import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, FileCode2, GitPullRequest, ShieldAlert } from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts';
import { fetchPullRequestRisk, fetchPullRequests } from '../api/analytics.js';
import { getApiErrorMessage } from '../api/client.js';
import { Navbar } from '../components/Navbar.jsx';

const LEVEL_COLORS = {
  low: '#10b981',
  medium: '#f59e0b',
  high: '#ef4444',
};

const LEVEL_BADGE = {
  low: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  medium: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
  high: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
};

/**
 * PRRisk page: pick an open PR (or load by URL :number) and view its risk gauge and reasons.
 */
export function PRRisk() {
  const { id, number } = useParams();
  const navigate = useNavigate();

  const [prs, setPrs] = useState([]);
  const [selectedNumber, setSelectedNumber] = useState(number || '');
  const [assessment, setAssessment] = useState(null);
  const [loadingPrs, setLoadingPrs] = useState(true);
  const [loadingRisk, setLoadingRisk] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function loadPrList() {
      setLoadingPrs(true);
      try {
        const list = await fetchPullRequests(id, 'all');
        if (!active) return;
        setPrs(list);
        if (!number && list.length > 0) {
          setSelectedNumber(String(list[0].number));
        }
      } catch (err) {
        if (active) setError(getApiErrorMessage(err, 'Failed to fetch pull requests'));
      } finally {
        if (active) setLoadingPrs(false);
      }
    }
    loadPrList();
    return () => {
      active = false;
    };
  }, [id, number]);

  useEffect(() => {
    if (number) {
      setSelectedNumber(String(number));
    }
  }, [number]);

  useEffect(() => {
    if (!selectedNumber) {
      setAssessment(null);
      return;
    }

    let active = true;
    async function evaluate() {
      setLoadingRisk(true);
      setError('');
      try {
        const res = await fetchPullRequestRisk(id, selectedNumber);
        if (active) setAssessment(res);
      } catch (err) {
        if (active) {
          setAssessment(null);
          setError(getApiErrorMessage(err, `Failed to analyze PR #${selectedNumber}`));
        }
      } finally {
        if (active) setLoadingRisk(false);
      }
    }
    evaluate();
    return () => {
      active = false;
    };
  }, [id, selectedNumber]);

  const handleSelectChange = (val) => {
    setSelectedNumber(val);
    if (val) {
      navigate(`/repos/${id}/pr/${val}`, { replace: true });
    }
  };

  const score = assessment?.riskScore ?? 0;
  const level = assessment?.riskLevel ?? 'low';
  const gaugeColor = LEVEL_COLORS[level] || '#4f46e5';
  const gaugeData = [
    { name: 'Risk', value: score },
    { name: 'Remaining', value: Math.max(0, 100 - score) },
  ];

  const breakdownRows = assessment?.breakdown
    ? [
        { label: 'Hotspot Exposure (40%)', value: assessment.breakdown.avgHotspot },
        { label: 'Single-Owner Share (25%)', value: assessment.breakdown.singleOwnerShare },
        { label: 'Missing Coupled Files (20%)', value: assessment.breakdown.missingCoupledShare },
        { label: 'Diff Size (15%)', value: assessment.breakdown.diffSizeNorm },
      ]
    : [];

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <Link
          to={`/repos/${id}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Repository X-Ray
        </Link>

        <div className="mt-4 flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
              <GitPullRequest className="h-5 w-5 text-indigo-600" />
              Pull Request Risk Analyzer
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              Select a pull request to score risk using historical hotspots, bus factor, and missing coupled files.
            </p>
          </div>

          <div className="sm:w-72">
            <select
              value={selectedNumber}
              disabled={loadingPrs || prs.length === 0}
              onChange={(e) => handleSelectChange(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
            >
              {prs.length === 0 ? (
                <option value="">{loadingPrs ? 'Loading PRs...' : 'No PRs available'}</option>
              ) : (
                prs.map((pr) => (
                  <option key={pr.number} value={pr.number}>
                    #{pr.number} — {pr.title}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {error && (
          <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {error}
          </div>
        )}

        {loadingRisk ? (
          <div className="mt-6 flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20 text-sm text-slate-500">
            <div className="mr-3 h-5 w-5 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
            Evaluating PR #{selectedNumber} against commit history...
          </div>
        ) : assessment ? (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Risk Score Gauge */}
            <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                Overall Risk Score
              </span>

              <div className="relative mt-2 h-44 w-full max-w-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={gaugeData}
                      dataKey="value"
                      startAngle={180}
                      endAngle={0}
                      cx="50%"
                      cy="78%"
                      innerRadius={64}
                      outerRadius={88}
                      stroke="none"
                      paddingAngle={0}
                    >
                      <Cell fill={gaugeColor} />
                      <Cell fill="#e2e8f0" />
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-x-0 bottom-6 text-center">
                  <p className="text-3xl font-bold text-slate-900">{Math.round(score)}</p>
                  <p className="text-xs text-slate-400">out of 100</p>
                </div>
              </div>

              <span
                className={`mt-1 rounded-full px-3 py-1 text-xs font-semibold uppercase ${
                  LEVEL_BADGE[level] || LEVEL_BADGE.low
                }`}
              >
                {level} Risk
              </span>

              <div className="mt-5 w-full space-y-2.5 border-t border-slate-100 pt-4">
                {breakdownRows.map((row) => (
                  <div key={row.label}>
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600">{row.label}</span>
                      <span className="font-semibold text-slate-800">{Math.round(row.value)}%</span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-indigo-500"
                        style={{ width: `${Math.min(100, row.value)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Reasons & Changed Files */}
            <div className="space-y-6 lg:col-span-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      #{assessment.pr.number} {assessment.pr.title}
                    </h2>
                    <p className="text-xs text-slate-500">
                      Opened by @{assessment.pr.author} &middot;{' '}
                      {assessment.pr.filesChanged?.length || 0} file(s) changed
                    </p>
                  </div>
                </div>

                <h3 className="mt-5 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Risk Drivers &amp; Reasons
                </h3>
                <ul className="mt-3 space-y-2.5">
                  {assessment.reasons.map((reason, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700"
                    >
                      {level === 'low' ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : level === 'medium' ? (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                      ) : (
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                      )}
                      <span>{reason}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {assessment.missingCoupledFiles?.length > 0 && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-5">
                  <h3 className="text-xs font-semibold tracking-wide text-amber-800 uppercase">
                    Potentially Missing Coupled Files
                  </h3>
                  <ul className="mt-2.5 space-y-1.5 text-xs text-amber-900">
                    {assessment.missingCoupledFiles.map((item) => (
                      <li key={item.missingFile} className="font-mono">
                        {item.missingFile}{' '}
                        <span className="font-sans text-amber-700">
                          (usually changes with {item.coupledWith} at{' '}
                          {Math.round(item.coupling * 100)}%)
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  <FileCode2 className="h-4 w-4 text-slate-400" />
                  Changed Files ({assessment.pr.filesChanged?.length || 0})
                </h3>
                <ul className="mt-3 max-h-56 space-y-1 overflow-y-auto font-mono text-xs text-slate-700">
                  {(assessment.pr.filesChanged || []).map((file) => (
                    <li key={file} className="rounded bg-slate-50 px-2.5 py-1.5">
                      {file}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
