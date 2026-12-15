const TONE_STYLES = {
  default: 'border-slate-200 bg-white',
  good: 'border-emerald-200 bg-emerald-50/40',
  warn: 'border-amber-200 bg-amber-50/40',
  danger: 'border-rose-200 bg-rose-50/40',
};

const VALUE_STYLES = {
  default: 'text-slate-900',
  good: 'text-emerald-700',
  warn: 'text-amber-700',
  danger: 'text-rose-700',
};

/**
 * Minimal summary metric card used on Dashboard and RepoDetail.
 */
export function ScoreCard({ title, value, subtitle, badge, tone = 'default', icon: Icon }) {
  return (
    <div className={`rounded-xl border p-5 shadow-xs transition ${TONE_STYLES[tone] || TONE_STYLES.default}`}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{title}</p>
        {Icon && <Icon className="h-4 w-4 text-slate-400" />}
      </div>
      <div className="mt-2 flex items-baseline gap-2.5">
        <span className={`text-2xl font-bold tracking-tight ${VALUE_STYLES[tone] || VALUE_STYLES.default}`}>
          {value}
        </span>
        {badge && (
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
            {badge}
          </span>
        )}
      </div>
      {subtitle && <p className="mt-1.5 text-xs text-slate-500">{subtitle}</p>}
    </div>
  );
}
