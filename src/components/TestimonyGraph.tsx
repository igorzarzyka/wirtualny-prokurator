
import React, { useEffect, useRef } from 'react';
import * as d3 from 'd3';
import { TestimonyNode, TestimonyLink } from '../types';

interface Props {
  nodes: TestimonyNode[];
  links: TestimonyLink[];
  focusedNodeId?: string | null;
}

export const TestimonyGraph: React.FC<Props> = ({ nodes, links, focusedNodeId }) => {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!svgRef.current || nodes.length === 0) return;

    const svg = d3.select(svgRef.current);
    
    const render = () => {
      svg.selectAll('*').remove();
      const width = svgRef.current?.clientWidth || 800;
      const height = svgRef.current?.clientHeight || 600;

      const validLinks = links.filter(l => 
        nodes.find(n => n.id === (typeof l.source === 'string' ? l.source : (l.source as any).id)) &&
        nodes.find(n => n.id === (typeof l.target === 'string' ? l.target : (l.target as any).id))
      );

      const simulation = d3.forceSimulation<any>(nodes)
        .force('link', d3.forceLink<any, any>(validLinks).id(d => d.id).distance(80))
        .force('charge', d3.forceManyBody().strength(-500))
        .force('center', d3.forceCenter(width / 2, height / 2))
        .force('x', d3.forceX(width / 2).strength(0.1))
        .force('y', d3.forceY(height / 2).strength(0.1))
        .force('collision', d3.forceCollide().radius(45));

      // Links
      const link = svg.append('g')
        .selectAll('line')
        .data(validLinks)
        .join('line')
        .attr('stroke', d => (d as any).type === 'contradicts' ? '#f43f5e' : '#334155')
        .attr('stroke-opacity', 0.8)
        .attr('stroke-width', d => (d as any).type === 'contradicts' ? 3 : 1.5)
        .attr('stroke-dasharray', d => (d as any).type === 'relates' ? '5 5' : '0');

      // Markers for links
      svg.append('defs').selectAll('marker')
        .data(['normal', 'contradiction'])
        .join('marker')
        .attr('id', d => `arrow-${d}`)
        .attr('viewBox', '0 -5 10 10')
        .attr('refX', 28)
        .attr('refY', 0)
        .attr('markerWidth', 5)
        .attr('markerHeight', 5)
        .attr('orient', 'auto')
        .append('path')
        .attr('d', 'M0,-5L10,0L0,5')
        .attr('fill', d => d === 'contradiction' ? '#f43f5e' : '#334155');

      link.attr('marker-end', d => `url(#arrow-${(d as any).type === 'contradicts' ? 'contradiction' : 'normal'})`);

      // Nodes
      const node = svg.append('g')
        .selectAll('g')
        .data(nodes)
        .join('g')
        .attr('id', d => `node-${(d as any).id}`)
        .call(d3.drag<any, any>()
          .on('start', dragstarted)
          .on('drag', dragged)
          .on('end', dragended));

      node.append('circle')
        .attr('r', d => (d as any).id === focusedNodeId ? 32 : 24)
        .attr('fill', d => {
          const status = (d as any).status;
          if (status === 'contradiction') return '#4c0519';
          if (status === 'confirmed') return '#064e4b';
          return '#1e293b';
        })
        .attr('stroke', d => {
          if ((d as any).id === focusedNodeId) return '#ffffff';
          const status = (d as any).status;
          if (status === 'contradiction') return '#f43f5e';
          if (status === 'confirmed') return '#06b6d4';
          return '#475569';
        })
        .attr('stroke-width', d => (d as any).id === focusedNodeId ? 3 : 1.5)
        .style('filter', d => (d as any).id === focusedNodeId ? 'drop-shadow(0 0 12px rgba(255,255,255,0.4))' : 'none');

      node.append('text')
        .text(d => (d as any).label)
        .attr('fill', 'white')
        .attr('font-size', '9px')
        .attr('font-weight', '700')
        .attr('text-anchor', 'middle')
        .attr('dy', '.35em')
        .attr('pointer-events', 'none')
        .attr('class', 'select-none uppercase tracking-tighter');

      // Involvement indicators
      node.each(function(d: any) {
        const g = d3.select(this);
        d.suspects.forEach((suspectId: string, i: number) => {
          const color = suspectId === 'S1' ? '#f59e0b' : suspectId === 'S2' ? '#06b6d4' : suspectId === 'S3' ? '#f43f5e' : '#10b981';
          g.append('rect')
            .attr('x', -15 + (i * 8))
            .attr('y', 28)
            .attr('width', 6)
            .attr('height', 2)
            .attr('fill', color)
            .attr('rx', 1);
        });
      });

      simulation.on('tick', () => {
        link
          .attr('x1', d => (d as any).source.x)
          .attr('y1', d => (d as any).source.y)
          .attr('x2', d => (d as any).target.x)
          .attr('y2', d => (d as any).target.y);

        node.attr('transform', d => `translate(${(d as any).x},${(d as any).y})`);
      });

      function dragstarted(event: any) {
        if (!event.active) simulation.alphaTarget(0.3).restart();
        event.subject.fx = event.subject.x;
        event.subject.fy = event.subject.y;
      }

      function dragged(event: any) {
        event.subject.fx = event.x;
        event.subject.fy = event.y;
      }

      function dragended(event: any) {
        if (!event.active) simulation.alphaTarget(0);
        event.subject.fx = null;
        event.subject.fy = null;
      }

      return simulation;
    };

    let simulation = render();
    
    const resizeObserver = new ResizeObserver(() => {
      simulation.stop();
      simulation = render();
    });

    if (svgRef.current?.parentElement) {
      resizeObserver.observe(svgRef.current.parentElement);
    }

    return () => {
      simulation.stop();
      resizeObserver.disconnect();
    };
  }, [nodes, links, focusedNodeId]);

  return (
    <div className="w-full h-full bg-slate-950/50 rounded-lg border border-slate-800 overflow-hidden relative data-grid-pattern">
      <div className="absolute top-4 left-4 z-10">
        <h3 className="text-[10px] font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2 font-mono">
          <div className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse shadow-[0_0_8px_rgba(6,182,212,0.6)]" />
          SILNIK GRAFÓW RELACYJNYCH: LIVE
        </h3>
      </div>
      <svg ref={svgRef} className="w-full h-full" />
    </div>
  );
};
