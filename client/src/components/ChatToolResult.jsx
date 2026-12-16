import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Wrench,
} from 'lucide-react';

function scoreBadge(score) {
  if (typeof score !== 'number') {
    return (
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
        —
      </span>
    );
  }
  const cls =
    score >= 70
      ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
      : score >= 45
      ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
      : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200';
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>
      {score}/100
    </span>
  );
}

function hotspotBadge(score) {
  const cls =
    score >= 70
      ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
      : score >= 40
      ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
      : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200';
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>
      {Math.round(score)}
    </span>
  );
}

function formatDate(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString();
}

function summarizeToolResult(tool) {
  const r = tool.result;
  if (!r || typeof r !== 'object') return null;

  switch (tool.name) {
    case 'list_repos':
      return `${r.count ?? r.repositories?.length ?? 0} repo(s)`;
    case 'get_hotspots':
      return `${r.count ?? r.hotspots?.length ?? 0} hotspot(s)`;
    case 'get_bus_factor':
      return `Bus factor ${r.repoBusFactor ?? '—'} · ${r.singleOwnerFileCount ?? 0} single-owner`;
    case 'get_coupled_files':
      return `${r.count ?? r.coupledFiles?.length ?? 0} coupled file(s)`;
    case 'risk_check_for_pr':
      return r.analyzed ? `Risk ${r.riskScore}/100 (${r.riskLevel})` : 'Not analyzed yet';
    case 'repo_summary':
      return r.healthScore != null ? `Health ${r.healthScore}/100` : r.repository;
    default:
      return null;
  }
}

function FormattedResultBody({ tool }) {
  const data = tool.result;

  if (tool.isError || typeof data === 'string' || !data || typeof data !== 'object') {
    return (
      <p className="text-xs text-slate-700">
        {typeof data === 'string' ? data : JSON.stringify(data)}
      </p>
    );
  }

  if (tool.name === 'list_repos' && Array.isArray(data.repositories)) {
    return (
      <div className="space-y-2">
        {data.repositories.map((repo) => (
          <div
            key={repo.id || repo.fullName}
            className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2"
          >
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900">{repo.fullName}</p>
              <p className="text-[11px] text-slate-500">
                Branch: {repo.defaultBranch} &middot; Bus factor: {repo.busFactor ?? '—'} &middot;
                Synced {formatDate(repo.lastSyncedAt)}
              </p>
            </div>
            {scoreBadge(repo.healthScore)}
          </div>
        ))}
      </div>
    );
  }

  if (tool.name === 'get_hotspots' && Array.isArray(data.hotspots)) {
    return (
      <div className="space-y-1.5">
        {data.hotspots.map((file) => (
          <div
            key={file.path}
            className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2"
          >
            <div className="min-w-0">
              <p className="truncate font-mono text-[11px] font-medium text-slate-800">
                {file.path}
              </p>
              <p className="text-[11px] text-slate-500">
                {file.commitCount} commits &middot; {file.bugfixCount} fixes &middot; {file.churn}{' '}
                lines churn
              </p>
            </div>
            {hotspotBadge(file.hotspotScore)}
          </div>
        ))}
      </div>
    );
  }

  if (tool.name === 'get_bus_factor') {
    return (
      <div className="space-y-2">
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-slate-50 p-2">
            <p className="text-[10px] text-slate-500 uppercase">Bus Factor</p>
            <p className="text-sm font-bold text-slate-900">{data.repoBusFactor ?? '—'}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-2">
            <p className="text-[10px] text-slate-500 uppercase">Single-Owner</p>
            <p className="text-sm font-bold text-rose-600">{data.singleOwnerFileCount ?? 0}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-2">
            <p className="text-[10px] text-slate-500 uppercase">Total Files</p>
            <p className="text-sm font-bold text-slate-900">{data.totalAnalyzedFiles ?? 0}</p>
          </div>
        </div>
        {Array.isArray(data.singleOwnerFiles) && data.singleOwnerFiles.length > 0 && (
          <div className="space-y-1">
            {data.singleOwnerFiles.slice(0, 6).map((f) => (
              <div
                key={f.path}
                className="flex items-center justify-between gap-2 rounded-lg bg-rose-50/50 px-2.5 py-1.5 text-[11px]"
              >
                <span className="truncate font-mono text-slate-800">{f.path}</span>
                <span className="shrink-0 font-medium text-rose-700">
                  {f.topAuthor} ({Math.round((f.topAuthorShare || 0) * 100)}%)
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (tool.name === 'get_coupled_files' && Array.isArray(data.coupledFiles)) {
    return data.coupledFiles.length === 0 ? (
      <p className="text-xs text-slate-500">No strongly coupled partner files found.</p>
    ) : (
      <div className="space-y-1.5">
        {data.coupledFiles.map((item) => (
          <div
            key={item.partnerFile}
            className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px]"
          >
            <span className="truncate font-mono text-slate-800">{item.partnerFile}</span>
            <span className="shrink-0 font-semibold text-indigo-600">
              {Math.round(item.coupling * 100)}% ({item.coChangeCount}x)
            </span>
          </div>
        ))}
      </div>
    );
  }

  if (tool.name === 'risk_check_for_pr') {
    if (!data.analyzed) {
      return <p className="text-xs text-slate-600">{data.message}</p>;
    }
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-slate-900">
            PR #{data.prNumber}: {data.title}
          </p>
          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 capitalize">
            {data.riskLevel} ({data.riskScore})
          </span>
        </div>
        {Array.isArray(data.reasons) && data.reasons.length > 0 && (
          <ul className="list-disc space-y-1 pl-4 text-[11px] text-slate-600">
            {data.reasons.map((reason, idx) => (
              <li key={idx}>{reason}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (tool.name === 'repo_summary') {
    return (
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg bg-slate-50 p-2">
          <span className="text-[10px] text-slate-500 uppercase">Health</span>
          <p className="font-semibold text-slate-900">
            {data.healthScore != null ? `${data.healthScore}/100` : '—'}
          </p>
        </div>
        <div className="rounded-lg bg-slate-50 p-2">
          <span className="text-[10px] text-slate-500 uppercase">Bus Factor</span>
          <p className="font-semibold text-slate-900">{data.busFactor ?? '—'}</p>
        </div>
        <div className="rounded-lg bg-slate-50 p-2">
          <span className="text-[10px] text-slate-500 uppercase">Commits</span>
          <p className="font-semibold text-slate-900">{data.totalCommits ?? 0}</p>
        </div>
        <div className="rounded-lg bg-slate-50 p-2">
          <span className="text-[10px] text-slate-500 uppercase">Single-Owner Files</span>
          <p className="font-semibold text-slate-900">{data.singleOwnerFiles ?? 0}</p>
        </div>
      </div>
    );
  }

  return (
    <pre className="max-h-40 overflow-auto rounded bg-slate-900 p-2 font-mono text-[11px] text-slate-100">
      {JSON.stringify(data, null, 2)}
    </pre>
  );
}

/**
 * Compact, user-friendly MCP tool execution card with formatted results
 * and an optional Raw JSON toggle for inspection.
 */
export function ChatToolResult({ tool }) {
  const [expanded, setExpanded] = useState(false);
  const [showRaw, setShowRaw] = useState(false);

  const argEntries = Object.entries(tool.args || {});
  const summary = summarizeToolResult(tool);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white text-xs shadow-2xs">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-slate-50"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          )}
          <Wrench className="h-3 w-3 shrink-0 text-indigo-600" />
          <span className="font-mono text-[11px] font-semibold text-slate-800">{tool.name}</span>
          {summary && (
            <span className="truncate text-[11px] text-slate-500">&middot; {summary}</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {typeof tool.durationMs === 'number' && (
            <span className="text-[10px] text-slate-400">{tool.durationMs}ms</span>
          )}
          {tool.isError ? (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
              <AlertCircle className="h-2.5 w-2.5" /> Error
            </span>
          ) : (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
              <CheckCircle2 className="h-2.5 w-2.5" /> OK
            </span>
          )}
        </div>
      </button>

      {expanded && (
        <div className="space-y-2.5 border-t border-slate-100 px-3 py-2.5">
          {argEntries.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {argEntries.map(([k, v]) => (
                <span
                  key={k}
                  className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700"
                >
                  {k}: {typeof v === 'string' ? v : JSON.stringify(v)}
                </span>
              ))}
            </div>
          )}

          {showRaw ? (
            <pre className="max-h-48 overflow-auto rounded-lg bg-slate-900 p-2.5 font-mono text-[11px] text-slate-100">
              {typeof tool.result === 'string'
                ? tool.result
                : JSON.stringify(tool.result, null, 2)}
            </pre>
          ) : (
            <FormattedResultBody tool={tool} />
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowRaw((r) => !r)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-indigo-600"
            >
              <Code2 className="h-3 w-3" />
              {showRaw ? 'Formatted view' : 'View raw JSON'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
