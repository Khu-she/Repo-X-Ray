import { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';

/**
 * D3.js Treemap Heatmap of repository files:
 * - Rectangle area = commitCount (change frequency)
 * - Fill color = hotspotScore (0 = emerald, 50 = amber, 100 = rose)
 */
export function TreemapHeatmap({ hotspots = [] }) {
  const containerRef = useRef(null);
  const [width, setWidth] = useState(760);
  const [hovered, setHovered] = useState(null);
  const height = 420;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      if (el.clientWidth > 0) setWidth(el.clientWidth);
    };
    updateWidth();

    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const colorScale = useMemo(
    () =>
      d3
        .scaleLinear()
        .domain([0, 50, 100])
        .range(['#10b981', '#f59e0b', '#ef4444'])
        .clamp(true),
    []
  );

  const leaves = useMemo(() => {
    if (!hotspots.length || width <= 0) return [];

    const root = d3
      .hierarchy({
        name: 'root',
        children: hotspots.map((f) => ({
          ...f,
          value: Math.max(1, f.commitCount || 1),
        })),
      })
      .sum((d) => d.value || 0)
      .sort((a, b) => (b.value || 0) - (a.value || 0));

    d3.treemap().size([width, height]).paddingInner(3).round(true)(root);
    return root.leaves();
  }, [hotspots, width]);

  if (hotspots.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
        No hotspot data yet. Sync this repository to generate the treemap heatmap.
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Hotspot Treemap</h3>
          <p className="text-xs text-slate-500">
            Area = commit count &middot; Color = hotspot score (0–100)
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span>Low</span>
          <div className="h-2.5 w-28 rounded-full bg-gradient-to-r from-emerald-500 via-amber-500 to-rose-500" />
          <span>High</span>
        </div>
      </div>

      <div ref={containerRef} className="relative w-full overflow-hidden rounded-lg bg-slate-100">
        <svg width={width} height={height} className="block">
          {leaves.map((leaf) => {
            const w = Math.max(0, leaf.x1 - leaf.x0);
            const h = Math.max(0, leaf.y1 - leaf.y0);
            const d = leaf.data;
            const fileName = d.path.split('/').pop();
            const fill = colorScale(d.hotspotScore || 0);
            const showLabel = w > 64 && h > 30;

            return (
              <g
                key={d.path}
                transform={`translate(${leaf.x0},${leaf.y0})`}
                onMouseEnter={() => setHovered(d)}
                onMouseLeave={() => setHovered(null)}
                className="cursor-pointer"
              >
                <rect
                  width={w}
                  height={h}
                  rx={4}
                  fill={fill}
                  fillOpacity={hovered?.path === d.path ? 1 : 0.88}
                  stroke="#ffffff"
                  strokeWidth={1.5}
                />
                {showLabel && (
                  <text
                    x={7}
                    y={18}
                    fill="#ffffff"
                    fontSize={11}
                    fontWeight={600}
                    style={{ pointerEvents: 'none' }}
                  >
                    {fileName.length > Math.floor(w / 7)
                      ? `${fileName.slice(0, Math.max(4, Math.floor(w / 7) - 1))}…`
                      : fileName}
                  </text>
                )}
                {showLabel && h > 44 && (
                  <text
                    x={7}
                    y={33}
                    fill="rgba(255,255,255,0.9)"
                    fontSize={10}
                    style={{ pointerEvents: 'none' }}
                  >
                    {Math.round(d.hotspotScore)} pts
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {hovered && (
          <div className="pointer-events-none absolute right-3 bottom-3 max-w-xs rounded-lg border border-slate-200 bg-white/95 p-3 text-xs shadow-lg backdrop-blur-xs">
            <p className="font-mono font-semibold break-all text-slate-900">{hovered.path}</p>
            <div className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 text-slate-600">
              <span>Hotspot: <strong className="text-slate-900">{hovered.hotspotScore}</strong></span>
              <span>Commits: <strong className="text-slate-900">{hovered.commitCount}</strong></span>
              <span>Bugfixes: <strong className="text-slate-900">{hovered.bugfixCount}</strong></span>
              <span>Churn: <strong className="text-slate-900">{hovered.churn}</strong></span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
