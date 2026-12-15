import React, { useEffect, useMemo, useRef, useState } from "react";
import { Compass, RotateCcw, ZoomIn, ZoomOut, ArrowRight } from "lucide-react";
import { CitationEntry, ResearchNote } from "../types/vault";
import { extractCitationKeys, extractWikiLinks } from "../lib/markdown";

interface GraphNode {
  id: string;
  label: string;
  kind: "note" | "citation" | "ghost";
  folder?: string;
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface GraphEdge {
  source: string;
  target: string;
  kind: "wikilink" | "citation";
}

interface GraphViewProps {
  notes: ResearchNote[];
  citations: CitationEntry[];
  activeNoteId: string;
  onOpenNote: (noteId: string) => void;
  onCreateNoteByTitle: (title: string) => void;
}

export const GraphView: React.FC<GraphViewProps> = ({
  notes,
  citations,
  activeNoteId,
  onOpenNote,
  onCreateNoteByTitle,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [showCitations, setShowCitations] = useState(true);
  const [searchFilter, setSearchFilter] = useState("");
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string>(activeNoteId);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [tick, setTick] = useState(0);

  const dragStateRef = useRef<{
    mode: "none" | "node" | "pan";
    nodeId?: string;
    wasAlreadySelected?: boolean;
    moved?: boolean;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  }>({ mode: "none", startX: 0, startY: 0, origPanX: 0, origPanY: 0 });

  const { initialNodes, edges } = useMemo(() => {
    const nodeMap = new Map<string, GraphNode>();
    const edgeList: GraphEdge[] = [];
    const titleToId = new Map<string, string>();

    notes.forEach((n, idx) => {
      const angle = (idx / Math.max(1, notes.length)) * Math.PI * 2;
      const radius = 150;
      titleToId.set(n.title.toLowerCase(), n.id);
      nodeMap.set(n.id, {
        id: n.id,
        label: n.title,
        kind: "note",
        folder: n.folder,
        degree: 0,
        x: 450 + Math.cos(angle) * radius,
        y: 300 + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      });
    });

    if (showCitations) {
      citations.forEach((c, idx) => {
        const angle = (idx / Math.max(1, citations.length)) * Math.PI * 2 + 0.5;
        nodeMap.set(`cit:${c.citeKey}`, {
          id: `cit:${c.citeKey}`,
          label: `@${c.citeKey}`,
          kind: "citation",
          folder: `${c.year}`,
          degree: 0,
          x: 450 + Math.cos(angle) * 240,
          y: 300 + Math.sin(angle) * 240,
          vx: 0,
          vy: 0,
        });
      });
    }

    for (const note of notes) {
      const combined = `${note.content}\n${note.ocrText}`;
      const wikiLinks = extractWikiLinks(combined);
      for (const targetTitle of wikiLinks) {
        let targetId = titleToId.get(targetTitle.toLowerCase());
        if (!targetId) {
          targetId = `ghost:${targetTitle}`;
          if (!nodeMap.has(targetId)) {
            nodeMap.set(targetId, {
              id: targetId,
              label: targetTitle,
              kind: "ghost",
              degree: 0,
              x: 450 + (Math.random() - 0.5) * 300,
              y: 300 + (Math.random() - 0.5) * 240,
              vx: 0,
              vy: 0,
            });
          }
        }
        if (targetId !== note.id) {
          edgeList.push({ source: note.id, target: targetId, kind: "wikilink" });
        }
      }

      if (showCitations) {
        const citeKeys = extractCitationKeys(combined);
        for (const ck of citeKeys) {
          const cid = `cit:${ck}`;
          if (nodeMap.has(cid)) {
            edgeList.push({ source: note.id, target: cid, kind: "citation" });
          }
        }
      }
    }

    for (const e of edgeList) {
      const s = nodeMap.get(e.source);
      const t = nodeMap.get(e.target);
      if (s) s.degree += 1;
      if (t) t.degree += 1;
    }

    return { initialNodes: Array.from(nodeMap.values()), edges: edgeList };
  }, [notes, citations, showCitations]);

  const nodesRef = useRef<GraphNode[]>([]);
  useEffect(() => {
    // Preserve positions if node IDs already exist
    const prevPos = new Map(nodesRef.current.map((n) => [n.id, { x: n.x, y: n.y }]));
    nodesRef.current = initialNodes.map((n) => {
      const old = prevPos.get(n.id);
      return old ? { ...n, x: old.x, y: old.y } : n;
    });
  }, [initialNodes]);

  // Force-directed simulation loop
  useEffect(() => {
    let rafId = 0;
    let steps = 0;

    const stepSimulation = () => {
      const nodes = nodesRef.current;
      const byId = new Map(nodes.map((n) => [n.id, n]));
      const cx = 450;
      const cy = 300;

      // Repulsion
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = b.x - a.x || 0.1;
          const dy = b.y - a.y || 0.1;
          const distSq = Math.max(400, dx * dx + dy * dy);
          const force = 2600 / distSq;
          const dist = Math.sqrt(distSq);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      // Spring attraction along edges
      for (const edge of edges) {
        const s = byId.get(edge.source);
        const t = byId.get(edge.target);
        if (!s || !t) continue;
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const targetDist = edge.kind === "citation" ? 165 : 135;
        const pull = (dist - targetDist) * 0.025;
        const fx = (dx / dist) * pull;
        const fy = (dy / dist) * pull;
        s.vx += fx;
        s.vy += fy;
        t.vx -= fx;
        t.vy -= fy;
      }

      // Center gravity + damping
      for (const n of nodes) {
        if (dragStateRef.current.mode === "node" && dragStateRef.current.nodeId === n.id) {
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx = (n.vx + (cx - n.x) * 0.008) * 0.82;
        n.vy = (n.vy + (cy - n.y) * 0.008) * 0.82;
        n.x += n.vx;
        n.y += n.vy;
      }

      steps += 1;
      setTick((t) => t + 1);
      if (steps < 220) {
        rafId = requestAnimationFrame(stepSimulation);
      }
    };

    rafId = requestAnimationFrame(stepSimulation);
    return () => cancelAnimationFrame(rafId);
  }, [edges, initialNodes]);

  const nodes = nodesRef.current.length > 0 ? nodesRef.current : initialNodes;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  void tick;

  const focusId = hoveredId || selectedNodeId;
  const connectedSet = useMemo(() => {
    const s = new Set<string>();
    if (!focusId) return s;
    s.add(focusId);
    for (const e of edges) {
      if (e.source === focusId) s.add(e.target);
      if (e.target === focusId) s.add(e.source);
    }
    return s;
  }, [edges, focusId]);

  const selectedNote = notes.find((n) => n.id === selectedNodeId);
  const selectedNode = nodeById.get(selectedNodeId);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const st = dragStateRef.current;
    if (st.mode === "none") return;

    if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) > 6) {
      st.moved = true;
    }

    if (st.mode === "pan") {
      setPan({
        x: st.origPanX + (e.clientX - st.startX),
        y: st.origPanY + (e.clientY - st.startY),
      });
    } else if (st.mode === "node" && st.nodeId && svgRef.current) {
      const rect = svgRef.current.getBoundingClientRect();
      const targetNode = nodeById.get(st.nodeId);
      if (targetNode) {
        targetNode.x = (e.clientX - rect.left - pan.x) / zoom;
        targetNode.y = (e.clientY - rect.top - pan.y) / zoom;
        setTick((t) => t + 1);
      }
    }
  };

  const handlePointerUp = () => {
    const st = dragStateRef.current;
    // iPad / Apple Pencil friendly: tapping an already-selected node opens it without needing desktop double-click!
    if (st.mode === "node" && st.wasAlreadySelected && !st.moved && st.nodeId) {
      const tapped = nodeById.get(st.nodeId);
      if (tapped?.kind === "note") onOpenNote(tapped.id);
      if (tapped?.kind === "ghost") onCreateNoteByTitle(tapped.label);
    }
    dragStateRef.current.mode = "none";
  };

  return (
    <div className="flex flex-1 h-full overflow-hidden bg-[#F6F7F9] dark:bg-[#0E1117]">
      {/* Graph Canvas */}
      <div className="relative flex-1 flex flex-col overflow-hidden">
        {/* Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-white dark:bg-[#11161F] border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div className="flex items-center gap-3">
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Filter graph nodes..."
              className="h-9 px-3 rounded-lg text-xs bg-[#F6F7F9] dark:bg-[#1A202C] border border-[#E2E6EC] dark:border-[#2C3444] text-slate-800 dark:text-slate-100 outline-none focus:border-[#254EDB]"
            />
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={showCitations}
                onChange={(e) => setShowCitations(e.target.checked)}
                className="rounded accent-[#254EDB]"
              />
              <span>Show Citations</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-xs text-slate-500 dark:text-slate-400 mr-2 tabular-nums">
              {nodes.length} nodes · {edges.length} links
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, z - 0.15))}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161B24] text-slate-600 dark:text-slate-300"
              title="Zoom Out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.2, z + 0.15))}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161B24] text-slate-600 dark:text-slate-300"
              title="Zoom In"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161B24] text-slate-600 dark:text-slate-300"
              title="Reset Viewport"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Interactive SVG Graph */}
        <svg
          ref={svgRef}
          onPointerDown={(e) => {
            if (e.target === svgRef.current) {
              dragStateRef.current = {
                mode: "pan",
                startX: e.clientX,
                startY: e.clientY,
                origPanX: pan.x,
                origPanY: pan.y,
              };
            }
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          className="flex-1 w-full h-full cursor-grab active:cursor-grabbing touch-none"
        >
          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {/* Edges */}
            {edges.map((edge, idx) => {
              const s = nodeById.get(edge.source);
              const t = nodeById.get(edge.target);
              if (!s || !t) return null;
              const isHighlighted =
                focusId && (edge.source === focusId || edge.target === focusId);
              const dimmed = focusId && !isHighlighted;
              return (
                <line
                  key={`${edge.source}-${edge.target}-${idx}`}
                  x1={s.x}
                  y1={s.y}
                  x2={t.x}
                  y2={t.y}
                  stroke={
                    isHighlighted
                      ? edge.kind === "citation"
                        ? "#D97706"
                        : "#254EDB"
                      : "#94A3B8"
                  }
                  strokeOpacity={dimmed ? 0.16 : isHighlighted ? 0.9 : 0.4}
                  strokeWidth={isHighlighted ? 2.2 : 1.2}
                  strokeDasharray={edge.kind === "citation" ? "4 4" : undefined}
                />
              );
            })}

            {/* Nodes */}
            {nodes.map((node) => {
              const matchesSearch =
                !searchFilter.trim() ||
                node.label.toLowerCase().includes(searchFilter.toLowerCase());
              const isConnected = connectedSet.has(node.id);
              const dimmed =
                (!matchesSearch) || (focusId ? !isConnected : false);
              const radius =
                node.kind === "note" ? 9 + Math.min(8, node.degree * 2) : 7;

              const fill =
                node.kind === "citation"
                  ? "#D97706"
                  : node.kind === "ghost"
                  ? "#94A3B8"
                  : node.id === selectedNodeId
                  ? "#254EDB"
                  : "#1E293B";

              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x}, ${node.y})`}
                  style={{ opacity: dimmed ? 0.22 : 1 }}
                  className="cursor-pointer"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const already = selectedNodeId === node.id;
                    setSelectedNodeId(node.id);
                    dragStateRef.current = {
                      mode: "node",
                      nodeId: node.id,
                      wasAlreadySelected: already,
                      moved: false,
                      startX: e.clientX,
                      startY: e.clientY,
                      origPanX: pan.x,
                      origPanY: pan.y,
                    };
                  }}
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onDoubleClick={() => {
                    if (node.kind === "note") onOpenNote(node.id);
                    if (node.kind === "ghost") onCreateNoteByTitle(node.label);
                  }}
                >
                  <circle
                    r={radius + 4}
                    fill="transparent"
                  />
                  <circle
                    r={radius}
                    fill={fill}
                    stroke="#FFFFFF"
                    strokeWidth={node.id === selectedNodeId ? 3 : 1.5}
                  />
                  <text
                    y={radius + 14}
                    textAnchor="middle"
                    className="text-[11px] font-medium fill-slate-700 dark:fill-slate-200 select-none pointer-events-none"
                  >
                    {node.label.length > 28
                      ? `${node.label.slice(0, 26)}…`
                      : node.label}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        {/* Legend Strip */}
        <div className="px-4 py-2 bg-white dark:bg-[#11161F] border-t border-[#E2E6EC] dark:border-[#242B38] flex items-center gap-5 text-xs text-slate-500 dark:text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#1E293B] dark:bg-slate-200" />
            Research Note
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#D97706]" />
            Citation Key
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#94A3B8]" />
            Uncreated Link
          </span>
          <span className="ml-auto hidden sm:inline">
            Drag to arrange · Tap selected node again to open
          </span>
        </div>

        {/* Floating iPad Portrait / Compact Node Action Card */}
        {(selectedNote || selectedNode?.kind === "ghost") && (
          <div className="lg:hidden absolute left-4 right-4 bottom-12 z-20 p-3.5 rounded-xl bg-white/95 dark:bg-[#141923]/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 shadow-xl flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {selectedNote ? selectedNote.title : selectedNode?.label}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {selectedNote
                  ? `${selectedNote.folder} · ${selectedNode?.degree ?? 0} links`
                  : "Uncreated [[wiki-link]]"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (selectedNote) onOpenNote(selectedNote.id);
                else if (selectedNode) onCreateNoteByTitle(selectedNode.label);
              }}
              className="min-h-[38px] px-3.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium shrink-0 flex items-center gap-1.5"
            >
              <span>{selectedNote ? "Open Note" : "Create Note"}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Side Inspector for Selected Node */}
      <aside className="w-80 shrink-0 border-l border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] p-5 hidden lg:flex flex-col">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
          <Compass className="w-3.5 h-3.5" />
          <span>Graph Node Inspector</span>
        </div>

        {selectedNote ? (
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {selectedNote.title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {selectedNote.folder} · {selectedNote.paperTemplate} paper ·{" "}
                {selectedNode?.degree ?? 0} connections
              </p>
            </div>

            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300 line-clamp-6 bg-slate-50 dark:bg-[#161B24] p-3 rounded-lg border border-slate-200 dark:border-slate-800">
              {selectedNote.content || selectedNote.ocrText || "Handwritten sheet."}
            </p>

            <button
              type="button"
              onClick={() => onOpenNote(selectedNote.id)}
              className="w-full min-h-[44px] px-4 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] flex items-center justify-center gap-2 transition-colors"
            >
              <span>Open in Notebook</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : selectedNode?.kind === "ghost" ? (
          <div className="space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {selectedNode.label}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Referenced via [[wiki-link]] but not yet created as a note page.
            </p>
            <button
              type="button"
              onClick={() => onCreateNoteByTitle(selectedNode.label)}
              className="w-full min-h-[44px] px-4 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF]"
            >
              Create Note Page
            </button>
          </div>
        ) : selectedNode?.kind === "citation" ? (
          <div className="space-y-3">
            <h3 className="text-base font-mono font-semibold text-amber-700 dark:text-amber-400">
              {selectedNode.label}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cited across {selectedNode.degree} research note(s).
            </p>
          </div>
        ) : (
          <p className="text-xs text-slate-400">
            Select any node in the graph to inspect its connections.
          </p>
        )}
      </aside>
    </div>
  );
};
