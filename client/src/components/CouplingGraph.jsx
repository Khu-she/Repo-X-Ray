import { useEffect, useRef, useState } from 'react';
import * as d3 from 'd3';

/**
 * D3.js Force-Directed Coupling Graph:
 * - Nodes = files involved in temporal co-change pairs
 * - Edges = coupling strength (thickness & opacity scale with coupling 0.5–1.0)
 */
export function CouplingGraph({ pairs = [] }) {
  const containerRef = useRef(null);
  const svgRef = useRef(null);
  const [width, setWidth] = useState(760);
  const [tooltip, setTooltip] = useState(null);
  const height = 440;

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

  useEffect(() => {
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    if (!pairs.length || width <= 0) return;

    const nodeDegree = new Map();
    for (const p of pairs) {
      nodeDegree.set(p.fileA, (nodeDegree.get(p.fileA) || 0) + 1);
      nodeDegree.set(p.fileB, (nodeDegree.get(p.fileB) || 0) + 1);
    }

    const nodes = Array.from(nodeDegree.entries()).map(([id, degree]) => ({
      id,
      label: id.split('/').pop(),
      degree,
    }));

    const links = pairs.map((p) => ({
      source: p.fileA,
      target: p.fileB,
      coupling: p.coupling,
      coChangeCount: p.coChangeCount,
    }));

    const g = svg.append('g');

    svg.call(
      d3
        .zoom()
        .scaleExtent([0.4, 3])
        .on('zoom', (event) => {
          g.attr('transform', event.transform);
        })
    );

    const simulation = d3
      .forceSimulation(nodes)
      .force(
        'link',
        d3
          .forceLink(links)
          .id((d) => d.id)
          .distance((d) => 130 - d.coupling * 45)
      )
      .force('charge', d3.forceManyBody().strength(-240))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('collide', d3.forceCollide().radius(26));

    const link = g
      .append('g')
      .selectAll('line')
      .data(links)
      .join('line')
      .attr('stroke', (d) => (d.coupling >= 0.8 ? '#ef4444' : '#6366f1'))
      .attr('stroke-opacity', (d) => 0.35 + d.coupling * 0.55)
      .attr('stroke-width', (d) => 1.5 + d.coupling * 4)
      .style('cursor', 'pointer')
      .on('mouseenter', (_event, d) => {
        setTooltip({
          title: `${d.source.id} ↔ ${d.target.id}`,
          detail: `Coupling: ${Math.round(d.coupling * 100)}% (${d.coChangeCount} co-changes)`,
        });
      })
      .on('mouseleave', () => setTooltip(null));

    const node = g
      .append('g')
      .selectAll('g')
      .data(nodes)
      .join('g')
      .style('cursor', 'grab')
      .call(
        d3
          .drag()
          .on('start', (event, d) => {
            if (!event.active) simulation.alphaTarget(0.3).restart();
            d.fx = d.x;
            d.fy = d.y;
          })
          .on('drag', (event, d) => {
            d.fx = event.x;
            d.fy = event.y;
          })
          .on('end', (event, d) => {
            if (!event.active) simulation.alphaTarget(0);
            d.fx = null;
            d.fy = null;
          })
      )
      .on('mouseenter', (_event, d) => {
        setTooltip({
          title: d.id,
          detail: `Coupled with ${d.degree} file(s)`,
        });
      })
      .on('mouseleave', () => setTooltip(null));

    node
      .append('circle')
      .attr('r', (d) => Math.min(18, 7 + d.degree * 2))
      .attr('fill', '#4f46e5')
      .attr('stroke', '#ffffff')
      .attr('stroke-width', 2);

    node
      .append('text')
      .text((d) => d.label)
      .attr('x', 12)
      .attr('y', 4)
      .attr('font-size', 11)
      .attr('fill', '#334155')
      .style('pointer-events', 'none');

    simulation.on('tick', () => {
      link
        .attr('x1', (d) => d.source.x)
        .attr('y1', (d) => d.source.y)
        .attr('x2', (d) => d.target.x)
        .attr('y2', (d) => d.target.y);

      node.attr('transform', (d) => `translate(${d.x},${d.y})`);
    });

    return () => {
      simulation.stop();
    };
  }, [pairs, width]);

  if (pairs.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
        No strongly coupled file pairs found for this threshold (requires &ge; 5 co-changes).
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Co-Change Coupling Network</h3>
          <p className="text-xs text-slate-500">
            Drag nodes or scroll to zoom &middot; Red edges indicate &ge; 80% coupling
          </p>
        </div>
      </div>

      <div ref={containerRef} className="relative w-full overflow-hidden rounded-lg border border-slate-100 bg-slate-50">
        <svg ref={svgRef} width={width} height={height} className="block" />
        {tooltip && (
          <div className="pointer-events-none absolute right-3 bottom-3 max-w-sm rounded-lg border border-slate-200 bg-white/95 p-3 text-xs shadow-lg">
            <p className="font-mono font-semibold break-all text-slate-900">{tooltip.title}</p>
            <p className="mt-1 text-slate-600">{tooltip.detail}</p>
          </div>
        )}
      </div>
    </div>
  );
}
