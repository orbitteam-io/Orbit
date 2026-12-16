import type { WikiGraph } from "@cyryx-orbit/client";
import { useWikiGraph } from "@cyryx-orbit/client";
import { isImportedPage, layoutGraph, type Placed } from "@cyryx-orbit/client/lib/wiki";
import { appearanceStyle, Button, PageHeader, Segmented } from "@cyryx-orbit/ui";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingCards } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { lookOf } from "@/lib/look";

export { layoutGraph, type Placed };

const GRAPH_H = 560;
const MAX_ZOOM = 4;

export type GraphCamera = { x: number; y: number; width: number; height: number };

/** Zoom a viewBox around a point in graph coordinates, within the graph's useful range. */
export function zoomGraphCamera(
  camera: GraphCamera,
  factor: number,
  at: { x: number; y: number },
  graph: { width: number; height: number },
) {
  const width = Math.min(graph.width, Math.max(graph.width / MAX_ZOOM, camera.width * factor));
  const height = width * (camera.height / camera.width);
  const ratioX = (at.x - camera.x) / camera.width;
  const ratioY = (at.y - camera.y) / camera.height;
  return clampGraphCamera({ x: at.x - ratioX * width, y: at.y - ratioY * height, width, height }, graph);
}

export function clampGraphCamera(camera: GraphCamera, graph: { width: number; height: number }): GraphCamera {
  return {
    ...camera,
    x: Math.min(graph.width - camera.width, Math.max(0, camera.x)),
    y: Math.min(graph.height - camera.height, Math.max(0, camera.y)),
  };
}

/**
 * The full graph's drawing width for a box of `width` x `height` px: the
 * viewBox takes the box's shape, so the drawing fills it instead of sitting
 * letterboxed in a wide window, and the layout spreads into the extra width.
 */
export function graphWidth(width: number, height: number) {
  if (!(width > 0 && height > 0)) return 960;
  return Math.round(Math.min(4, Math.max(1, width / height)) * GRAPH_H);
}

/** Pages linked to `slug` (both directions). */
export const neighborsOf = (graph: WikiGraph, slug: string) =>
  new Set(graph.edges.flatMap((e) => (e.from === slug ? [e.to] : e.to === slug ? [e.from] : [])));

type Filter = "all" | "agent" | "obsidian" | `folder:${string}`;

/**
 * "Grafo": pages and their links; hover lights the neighbors, click selects and double-click opens;
 * filter by who wrote them (agents), where they came from (Obsidian) or the
 * top folder. `mini`: the home's preview (no filters, no labels, not interactive).
 */
export function WikiGraphView({ onOpen, mini = false }: { onOpen?: () => void; mini?: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const navigate = useNavigate();
  const graph = useWikiGraph(org.id, true);
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [camera, setCamera] = useState<GraphCamera | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ distance: number; camera: GraphCamera } | null>(null);
  const pan = useRef<{ x: number; y: number; camera: GraphCamera } | null>(null);
  const data = graph.data;
  const filtered = useMemo<WikiGraph | null>(() => {
    if (!data) return null;
    if (filter === "all") return data;
    const keep = new Set(
      data.nodes
        .filter((n) =>
          filter === "agent"
            ? Boolean(n.agentId)
            : filter === "obsidian"
              ? isImportedPage(n.sourceType)
              : (n.folder.split("/")[0] || "") === filter.slice("folder:".length),
        )
        .map((n) => n.slug),
    );
    return {
      nodes: data.nodes.filter((n) => keep.has(n.slug)),
      edges: data.edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
    };
  }, [data, filter]);
  const [el, setEl] = useState<SVGSVGElement | null>(null);
  const [fullW, setFullW] = useState(960);
  useEffect(() => {
    if (mini || !el || typeof ResizeObserver === "undefined") return;
    const measure = () => setFullW(graphWidth(el.clientWidth, el.clientHeight));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mini, el]);
  const W = mini ? 520 : fullW;
  const H = mini ? 200 : GRAPH_H;
  const view = camera ?? { x: 0, y: 0, width: W, height: H };
  const placed = useMemo(() => (filtered ? layoutGraph(filtered, W, H) : []), [filtered, W, H]);
  if (graph.isLoading) return mini ? null : <LoadingCards count={2} />;
  if (!data || !filtered) return mini ? null : <ErrorState error={graph.error} onRetry={() => void graph.refetch()} />;
  const at = new Map(placed.map((p) => [p.slug, p]));
  const near = hover ? neighborsOf(filtered, hover) : null;
  const degree = new Map<string, number>();
  for (const e of filtered.edges) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }
  const folders = [...new Set(data.nodes.map((n) => n.folder.split("/")[0] || ""))].filter(Boolean).sort();
  const hasObsidian = data.nodes.some((n) => isImportedPage(n.sourceType));
  const hasAgents = data.nodes.some((n) => n.agentId);
  const open = (slug: string) => {
    onOpen?.();
    void navigate({ to: "/org/$orgId/wiki/$slug", params: { orgId: org.id, slug } });
  };
  const pointInGraph = (clientX: number, clientY: number) => {
    const rect = el?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return { x: view.x + view.width / 2, y: view.y + view.height / 2 };
    return {
      x: view.x + ((clientX - rect.left) / rect.width) * view.width,
      y: view.y + ((clientY - rect.top) / rect.height) * view.height,
    };
  };
  const zoom = (factor: number, at = { x: view.x + view.width / 2, y: view.y + view.height / 2 }) =>
    setCamera(zoomGraphCamera(view, factor, at, { width: W, height: H }));
  const fit = () => setCamera(null);
  const selectedNode = filtered.nodes.find((node) => node.slug === selected);
  const svg = (
    <svg
      ref={setEl}
      className="wiki-graph__svg"
      viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
      role={mini ? "presentation" : "img"}
      aria-label={mini ? undefined : t("wiki.graphLabel", { count: filtered.nodes.length })}
      aria-hidden={mini || undefined}
      data-pannable={!mini && view.width < W ? "" : undefined}
      onWheel={
        mini
          ? undefined
          : (event) => {
              event.preventDefault();
              zoom(event.deltaY < 0 ? 0.82 : 1.22, pointInGraph(event.clientX, event.clientY));
            }
      }
      onKeyDown={
        mini
          ? undefined
          : (event) => {
              if (event.key === "+" || event.key === "=") zoom(0.8);
              else if (event.key === "-") zoom(1.25);
              else if (event.key === "0" || event.key === "Escape") fit();
              else return;
              event.preventDefault();
            }
      }
      onPointerDown={
        mini
          ? undefined
          : (event) => {
              pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
              // Capture on the hit target. Capturing on the SVG retargets clicks away from the page.
              const hit = event.target instanceof Element ? event.target : event.currentTarget;
              hit.setPointerCapture(event.pointerId);
              const points = [...pointers.current.values()];
              if (points.length === 2) {
                gesture.current = {
                  distance: Math.hypot(
                    (points[0]?.x ?? 0) - (points[1]?.x ?? 0),
                    (points[0]?.y ?? 0) - (points[1]?.y ?? 0),
                  ),
                  camera: view,
                };
                pan.current = null;
              } else if (!(event.target as Element).closest(".wiki-graph__node")) {
                pan.current = { x: event.clientX, y: event.clientY, camera: view };
              }
            }
      }
      onPointerMove={
        mini
          ? undefined
          : (event) => {
              if (!pointers.current.has(event.pointerId)) return;
              pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
              const points = [...pointers.current.values()];
              if (points.length === 2 && gesture.current) {
                const distance = Math.hypot(
                  (points[0]?.x ?? 0) - (points[1]?.x ?? 0),
                  (points[0]?.y ?? 0) - (points[1]?.y ?? 0),
                );
                const center = pointInGraph(
                  ((points[0]?.x ?? 0) + (points[1]?.x ?? 0)) / 2,
                  ((points[0]?.y ?? 0) + (points[1]?.y ?? 0)) / 2,
                );
                setCamera(
                  zoomGraphCamera(gesture.current.camera, gesture.current.distance / Math.max(1, distance), center, {
                    width: W,
                    height: H,
                  }),
                );
              } else if (pan.current && el) {
                const rect = el.getBoundingClientRect();
                setCamera(
                  clampGraphCamera(
                    {
                      ...pan.current.camera,
                      x:
                        pan.current.camera.x -
                        ((event.clientX - pan.current.x) / rect.width) * pan.current.camera.width,
                      y:
                        pan.current.camera.y -
                        ((event.clientY - pan.current.y) / rect.height) * pan.current.camera.height,
                    },
                    { width: W, height: H },
                  ),
                );
              }
            }
      }
      onPointerUp={(event) => {
        pointers.current.delete(event.pointerId);
        if (pointers.current.size < 2) gesture.current = null;
        pan.current = null;
      }}
      onPointerCancel={(event) => {
        pointers.current.delete(event.pointerId);
        gesture.current = null;
        pan.current = null;
      }}
    >
      <g className="wiki-graph__edges">
        {filtered.edges.map((e) => {
          const a = at.get(e.from);
          const b = at.get(e.to);
          if (!a || !b) return null;
          const lit = hover !== null && (e.from === hover || e.to === hover);
          return (
            <line
              key={`${e.from}>${e.to}`}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              data-lit={lit || undefined}
              data-dim={(hover !== null && !lit) || undefined}
            />
          );
        })}
      </g>
      {filtered.nodes.map((node) => {
        const p = at.get(node.slug);
        if (!p) return null;
        const lit = hover === node.slug || near?.has(node.slug);
        const agent = node.agentId ? dir.agentById.get(node.agentId) : undefined;
        const r = 5 + Math.sqrt(degree.get(node.slug) ?? 0) * 2.4;
        const kind = isImportedPage(node.sourceType) ? "obsidian" : agent ? "agent" : "person";
        const showLabel = !mini && ((degree.get(node.slug) ?? 0) >= 2 || lit || filtered.nodes.length <= 16);
        const labelHalf = Math.min(92, Math.max(24, node.title.length * 3.2));
        const labelX = Math.min(view.x + view.width - labelHalf, Math.max(view.x + labelHalf, p.x)) - p.x;
        const labelY = p.y + r + 18 > view.y + view.height ? -r - 9 : r + 14;
        if (mini) {
          return (
            <circle
              key={node.slug}
              className="wiki-graph__dot"
              data-kind={kind}
              cx={p.x}
              cy={p.y}
              r={r * 0.8}
              style={agent ? appearanceStyle(lookOf(agent)) : undefined}
            />
          );
        }
        return (
          // biome-ignore lint/a11y/useSemanticElements: an SVG node acting as a link
          <g
            key={node.slug}
            className="wiki-graph__node"
            data-kind={kind}
            data-lit={lit || undefined}
            data-selected={selected === node.slug || undefined}
            data-dim={(hover !== null && !lit) || undefined}
            data-agent={agent ? "" : undefined}
            style={agent ? appearanceStyle(lookOf(agent)) : undefined}
            transform={`translate(${p.x} ${p.y})`}
            role="link"
            tabIndex={0}
            aria-label={node.title}
            onPointerEnter={() => setHover(node.slug)}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setHover(node.slug)}
            onBlur={() => setHover(null)}
            onClick={() => setSelected(node.slug)}
            onDoubleClick={() => open(node.slug)}
            onKeyDown={(e) => {
              if (e.key === "Enter") open(node.slug);
              if (e.key === " ") {
                e.preventDefault();
                setSelected(node.slug);
              }
            }}
          >
            <circle r={r} />
            {showLabel && (
              <text x={labelX} y={labelY} textAnchor="middle">
                {node.title}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
  if (mini) return svg;
  const chips: [Filter, string][] = [
    ["all", t("wiki.allPages")],
    ...(hasAgents ? ([["agent", t("wiki.graphAgents")]] as [Filter, string][]) : []),
    ...(hasObsidian ? ([["obsidian", t("wiki.legend.imported")]] as [Filter, string][]) : []),
    ...folders.map((f) => [`folder:${f}`, f] as [Filter, string]),
  ];
  return (
    <section className="wiki-graph" aria-label={t("wiki.graph")}>
      <PageHeader title={t("wiki.graph")} meta={t("wiki.graphText")} />
      <div className="wiki-graph__box">
        <Segmented
          size="sm"
          className="wiki-graph__filter"
          label={t("wiki.graphFilter")}
          value={filter}
          onValueChange={(value) => {
            setFilter(value);
            setCamera(null);
            setSelected(null);
          }}
          options={chips.map(([value, label]) => ({ value, label }))}
        />
        <div className="wiki-graph__zoom" role="toolbar" aria-label={t("wiki.graphZoom")}>
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="dash"
            aria-label={t("wiki.graphZoomOut")}
            onClick={() => zoom(1.25)}
            disabled={view.width >= W}
          />
          <span className="wiki-graph__zoom-level" aria-hidden="true">
            {Math.round((W / view.width) * 100)}%
          </span>
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="plus"
            aria-label={t("wiki.graphZoomIn")}
            onClick={() => zoom(0.8)}
            disabled={view.width <= W / MAX_ZOOM}
          />
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="expand"
            aria-label={t("wiki.graphFit")}
            onClick={fit}
            disabled={!camera}
          />
        </div>
        {svg}
        {selectedNode && (
          <div className="wiki-graph__selection" role="status">
            <span>{selectedNode.title}</span>
            <Button size="sm" onClick={() => open(selectedNode.slug)}>
              {t("wiki.graphOpen")}
            </Button>
          </div>
        )}
        <p className="wiki-graph__legend" aria-hidden="true">
          <span data-kind="person">{t("wiki.legend.people")}</span>
          {hasAgents && <span data-kind="agent">{t("wiki.legend.agents")}</span>}
          {hasObsidian && <span data-kind="obsidian">{t("wiki.legend.imported")}</span>}
        </p>
      </div>
    </section>
  );
}
