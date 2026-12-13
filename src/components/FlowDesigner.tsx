import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Cable,
  Clock,
  Cpu,
  Eye,
  EyeOff,
  FilePlus2,
  Hash,
  Lightbulb,
  Maximize2,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Square,
  ToggleLeft,
  Trash2,
  Undo2,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { IC_DEFS, PinRole } from '../data/icLibrary';
import { WIRE_COLORS } from '../data/experiments';
import {
  N_IN,
  N_OUT,
  SeqEntry,
  parseIcPinId,
  runSimulation,
} from '../engine/simulator';
import {
  CompiledCircuit,
  DipPinSlot,
  compileFlowToTrainer,
  getIcDipRows,
  getNodePorts,
} from '../engine/flowCompiler';
import { FlowEdge, FlowNode, FlowNodeKind } from '../types/flow';
import { HoveredConnectionInfo, HoveredEndpointInfo } from './PinDiagramPanel';

interface FlowDesignerProps {
  nodes: FlowNode[];
  edges: FlowEdge[];
  onChangeNodes: React.Dispatch<React.SetStateAction<FlowNode[]>>;
  onChangeEdges: React.Dispatch<React.SetStateAction<FlowEdge[]>>;
  onSelectIcType: (icType: string | null, focusedPin?: number | null) => void;
  onQuickImplement: (compiled: CompiledCircuit, autoStartClock: boolean) => void;
  onNewFlow: () => void;
  canUndo: boolean;
  onPushUndo: (desc: string) => void;
  onUndo: () => void;
  onHoverConnection?: (conn: HoveredConnectionInfo | null) => void;
  showOutputs: boolean;
  onToggleShowOutputs: () => void;
  clkRunning: boolean;
  onToggleClock: () => void;
  clkFreqIdx: number;
  onChangeClkFreqIdx: (idx: number) => void;
  clkStates: number[];
  monoPosState: number;
  monoNegState: number;
  onSetMonoPos: (v: number) => void;
  onSetMonoNeg: (v: number) => void;
  statusMsg: string;
  onStatusMsg: (msg: string) => void;
}

interface EdgeCurve {
  edgeId: string;
  a: { x: number; y: number };
  b: { x: number; y: number };
  cp1x: number;
  cp1y: number;
  cp2x: number;
  cp2y: number;
}

const CLK_FREQS = [0.5, 1, 2, 4, 5, 10, 20];

const BCD_HEX_SEGS: Record<number, number[]> = {
  0: [1, 1, 1, 1, 1, 1, 0],
  1: [0, 1, 1, 0, 0, 0, 0],
  2: [1, 1, 0, 1, 1, 0, 1],
  3: [1, 1, 1, 1, 0, 0, 1],
  4: [0, 1, 1, 0, 0, 1, 1],
  5: [1, 0, 1, 1, 0, 1, 1],
  6: [1, 0, 1, 1, 1, 1, 1],
  7: [1, 1, 1, 0, 0, 0, 0],
  8: [1, 1, 1, 1, 1, 1, 1],
  9: [1, 1, 1, 1, 0, 1, 1],
  10: [1, 1, 1, 0, 1, 1, 1],
  11: [0, 0, 1, 1, 1, 1, 1],
  12: [1, 0, 0, 1, 1, 1, 0],
  13: [0, 1, 1, 1, 1, 0, 1],
  14: [1, 0, 0, 1, 1, 1, 1],
  15: [1, 0, 0, 0, 1, 1, 1],
};

const SEG_KEYS: ('a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g')[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

const MiniSevenSeg: React.FC<{ litMap: Record<string, boolean> }> = ({ litMap }) => {
  const segClass = (k: string) =>
    litMap[k]
      ? 'fill-[#ff3232] [filter:drop-shadow(0_0_5px_rgba(255,50,50,0.85))]'
      : 'fill-[#23191b]';
  return (
    <svg className="block h-[54px] w-[35px]" viewBox="0 0 50 80" aria-hidden="true">
      <polygon className={segClass('a')} points="10,4 40,4 36,10 14,10" />
      <polygon className={segClass('b')} points="42,6 46,10 44,36 39,39 36,34 38,12" />
      <polygon className={segClass('c')} points="40,42 44,45 42,70 38,74 34,68 36,46" />
      <polygon className={segClass('d')} points="12,70 34,70 38,76 8,76" />
      <polygon className={segClass('e')} points="8,42 13,46 11,68 6,73 4,69 6,45" />
      <polygon className={segClass('f')} points="10,6 15,12 13,34 8,39 5,36 7,10" />
      <polygon className={segClass('g')} points="11,37 37,37 40,40 37,43 11,43 8,40" />
    </svg>
  );
};

export const FlowDesigner: React.FC<FlowDesignerProps> = ({
  nodes,
  edges,
  onChangeNodes,
  onChangeEdges,
  onSelectIcType,
  onQuickImplement,
  onNewFlow,
  canUndo,
  onPushUndo,
  onUndo,
  onHoverConnection,
  showOutputs,
  onToggleShowOutputs,
  clkRunning,
  onToggleClock,
  clkFreqIdx,
  onChangeClkFreqIdx,
  clkStates,
  monoPosState,
  monoNegState,
  onSetMonoPos,
  onSetMonoNeg,
  statusMsg,
  onStatusMsg,
}) => {
  const [viewport, setViewport] = useState({ zoom: 0.94, x: 36, y: 28 });
  const [trimMode, setTrimMode] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selectedEdgeToolbarPos, setSelectedEdgeToolbarPos] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [hoverEdgeId, setHoverEdgeId] = useState<string | null>(null);
  const [replacingEdgeId, setReplacingEdgeId] = useState<string | null>(null);
  const [ctxEdge, setCtxEdge] = useState<{ edgeId: string; x: number; y: number } | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  const [draggingNode, setDraggingNode] = useState<{
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const [dragPipe, setDragPipe] = useState<{
    fromNodeId: string;
    fromPortId: string;
    fromDir: 'in' | 'out';
    fromSide: 'left' | 'right';
    mx: number;
    my: number;
    startX: number;
    startY: number;
    clickMode: boolean;
    rewireEdgeId?: string;
    rewireColor?: string;
    replaceEdgeId?: string;
  } | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const edgeCurvesRef = useRef<EdgeCurve[]>([]);
  const seqStateRef = useRef<Record<string, SeqEntry>>({});
  const panStartRef = useRef({ x: 0, y: 0, startClientX: 0, startClientY: 0 });
  const panMovedRef = useRef(false);
  const pendingWireGrabRef = useRef<{
    edgeId: string;
    end: 'from' | 'to';
    startX: number;
    startY: number;
  } | null>(null);
  const wireGrabJustEndedRef = useRef(false);
  const dragUndoPushedRef = useRef(false);
  const touchPinchRef = useRef<{
    dist: number;
    zoom: number;
    x: number;
    y: number;
    midX: number;
    midY: number;
  } | null>(null);
  const touchPanRef = useRef<{ x: number; y: number } | null>(null);
  const lastTrackpadPanRef = useRef(0);
  const colorIdxRef = useRef(0);
  const nextNodeSeqRef = useRef(100);
  const nextEdgeSeqRef = useRef(100);

  // Compile flow diagram continuously for live output preview & Quick Implement
  const compiled = useMemo(() => compileFlowToTrainer(nodes, edges), [nodes, edges]);

  const sim = useMemo(
    () =>
      runSimulation(
        {
          powered: showOutputs,
          strictPower: false,
          ics: compiled.ics,
          wires: compiled.wires,
          inStates: compiled.inStates,
          clkStates,
          monoPosState,
          monoNegState,
        },
        seqStateRef.current
      ),
    [showOutputs, compiled, clkStates, monoPosState, monoNegState]
  );

  // Reset sequential state when node topology changes significantly
  const nodeKey = useMemo(() => nodes.map((n) => `${n.id}:${n.icType ?? n.kind}`).join('|'), [nodes]);
  useEffect(() => {
    seqStateRef.current = {};
  }, [nodeKey]);

  // Evaluate live logic level (0 | 1 | null) for any node port when showOutputs is ON
  const getPortSignal = useCallback(
    (nodeId: string, portId: string): number | null => {
      if (!showOutputs) return null;
      const sock = compiled.portToSocket[`${nodeId}:${portId}`];
      if (!sock) return null;
      if (sock.startsWith('VCC_')) return 1;
      if (sock.startsWith('GND_')) return 0;
      if (sock.startsWith('IN_')) return compiled.inStates[parseInt(sock.split('_')[1], 10)] ?? 0;
      if (sock.startsWith('OUT_')) return sim.outStates[parseInt(sock.split('_')[1], 10)] ?? 0;
      if (sock.startsWith('CLK_')) return clkStates[parseInt(sock.split('_')[1], 10)] ?? 0;
      if (sock === 'MONO_P') return monoPosState;
      if (sock === 'MONO_N') return monoNegState;
      if (sock.startsWith('SEG_')) {
        const k = sock.split('_')[1] as keyof typeof sim.segRawStates;
        return sim.segRawStates[k] ?? 0;
      }
      if (sock.startsWith('BCD_')) {
        const k = sock.split('_')[1] as keyof typeof sim.bcdMonStates;
        return sim.bcdMonStates[k] ?? 0;
      }
      const parsed = parseIcPinId(sock);
      if (parsed) return sim.icPinStates[parsed.icId]?.[parsed.pin] ?? 0;
      return null;
    },
    [showOutputs, compiled, sim, clkStates, monoPosState, monoNegState]
  );

  // ── Viewport Helpers (Focal-Point Zoom, Clamping & Fit) ────────────────────
  const getGraphBounds = useCallback(() => {
    if (nodes.length === 0) {
      return { minX: 0, minY: 0, maxX: 900, maxY: 540 };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    nodes.forEach((n) => {
      const def = n.icType ? IC_DEFS[n.icType] : null;
      const w = n.kind === 'ic' ? 366 : n.kind === 'clock' ? 190 : 168;
      const h =
        n.kind === 'ic'
          ? def?.pins === 16
            ? 376
            : 336
          : n.kind === 'sevenseg_raw'
            ? 260
            : 155;
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + w);
      maxY = Math.max(maxY, n.y + h);
    });
    return { minX, minY, maxX, maxY };
  }, [nodes]);

  const clampViewport = useCallback(
    (nextZoom: number, nextX: number, nextY: number) => {
      const z = Math.max(0.32, Math.min(2.4, Math.round(nextZoom * 1000) / 1000));
      const stage = stageRef.current;
      if (!stage) return { zoom: z, x: nextX, y: nextY };
      const sr = stage.getBoundingClientRect();
      const { minX, minY, maxX, maxY } = getGraphBounds();
      const pad = 160;
      const minAllowedX = pad - maxX * z;
      const maxAllowedX = sr.width - pad - minX * z;
      const minAllowedY = pad - maxY * z;
      const maxAllowedY = sr.height - pad - minY * z;
      return {
        zoom: z,
        x: Math.max(minAllowedX, Math.min(maxAllowedX, nextX)),
        y: Math.max(minAllowedY, Math.min(maxAllowedY, nextY)),
      };
    },
    [getGraphBounds]
  );

  const zoomAt = useCallback(
    (deltaOrFactor: number, anchor?: { x: number; y: number }, isFactor = false) => {
      const stage = stageRef.current;
      if (!stage) return;
      const sr = stage.getBoundingClientRect();
      const ax = anchor ? anchor.x : sr.width / 2;
      const ay = anchor ? anchor.y : sr.height / 2;
      setCtxEdge(null);
      setViewport((prev) => {
        const raw = isFactor ? prev.zoom * deltaOrFactor : prev.zoom + deltaOrFactor;
        const nextZ = Math.max(0.32, Math.min(2.4, Math.round(raw * 1000) / 1000));
        if (Math.abs(nextZ - prev.zoom) < 0.0005) return prev;
        const ratio = nextZ / prev.zoom;
        const nx = ax - (ax - prev.x) * ratio;
        const ny = ay - (ay - prev.y) * ratio;
        return clampViewport(nextZ, nx, ny);
      });
    },
    [clampViewport]
  );

  const fitView = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const sr = stage.getBoundingClientRect();
    if (nodes.length === 0) {
      setViewport({ zoom: 1, x: 40, y: 40 });
      return;
    }
    const { minX, minY, maxX, maxY } = getGraphBounds();
    const bw = Math.max(320, maxX - minX);
    const bh = Math.max(260, maxY - minY);
    const s = Math.min((sr.width - 80) / bw, (sr.height - 90) / bh, 1.02);
    const z = Math.max(0.36, Math.round(s * 100) / 100);
    setViewport({
      zoom: z,
      x: Math.round((sr.width - bw * z) / 2 - minX * z),
      y: Math.round((sr.height - bh * z) / 2 - minY * z),
    });
  }, [nodes, getGraphBounds]);

  const presetLayoutKey = useMemo(
    () => `${nodes.length}:${nodes.map((n) => n.id).join(',')}`,
    [nodes]
  );

  useEffect(() => {
    const t = window.setTimeout(fitView, 50);
    return () => window.clearTimeout(t);
    // Fit automatically when loading a preset or resetting, not on every node drag
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetLayoutKey]);

  // ── Canvas Bezier Flow Pipe Rendering ──────────────────────────────────────
  const redrawPipes = useCallback(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const sr = stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const tw = Math.round(sr.width * dpr);
    const th = Math.round(sr.height * dpr);
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw;
      canvas.height = th;
      canvas.style.width = `${sr.width}px`;
      canvas.style.height = `${sr.height}px`;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, sr.width, sr.height);

    const zScale = Math.max(0.55, Math.min(1.8, viewport.zoom));
    const curves: EdgeCurve[] = [];

    const getPortPos = (nodeId: string, portId: string) => {
      const key = `${nodeId}:${portId}`;
      const el = stage.querySelector(`[data-fport="${CSS.escape(key)}"]`);
      if (!el) return null;
      const er = el.getBoundingClientRect();
      const sideAttr = el.getAttribute('data-fside');
      return {
        x: er.left - sr.left + er.width / 2,
        y: er.top - sr.top + er.height / 2,
        side: (sideAttr === 'left' ? 'left' : 'right') as 'left' | 'right',
      };
    };

    for (const e of edges) {
      const a = getPortPos(e.fromNodeId, e.fromPortId);
      const b = getPortPos(e.toNodeId, e.toPortId);
      if (!a || !b) continue;

      const dirA = a.side === 'left' ? -1 : 1;
      const dirB = b.side === 'left' ? -1 : 1;
      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);

      let cp1x: number;
      let cp1y: number;
      let cp2x: number;
      let cp2y: number;

      if (e.fromNodeId === e.toNodeId && a.side === b.side) {
        // Same-side DIP jumper loop (e.g. 7486 pin 3 -> pin 4)
        const loopBend = Math.max(38 * zScale, Math.min(72 * zScale, dy * 0.48 + 26 * zScale));
        cp1x = a.x + loopBend * dirA;
        cp1y = a.y;
        cp2x = b.x + loopBend * dirB;
        cp2y = b.y;
      } else if (e.fromNodeId === e.toNodeId && a.side !== b.side) {
        // Cross-package jumper (e.g. 7490 pin 12 QA right -> pin 1 CLKB left)
        const sideOut = 64 * zScale;
        const arcY = Math.min(a.y, b.y) - 56 * zScale;
        cp1x = a.x + sideOut * dirA;
        cp1y = arcY;
        cp2x = b.x + sideOut * dirB;
        cp2y = arcY;
      } else {
        const bend = Math.max(44 * zScale, Math.min(148 * zScale, Math.hypot(dx, dy) * 0.32));
        cp1x = a.x + bend * dirA;
        cp1y = a.y;
        cp2x = b.x + bend * dirB;
        cp2y = b.y;
      }

      const isHover = e.id === hoverEdgeId;
      const isSelected = e.id === selectedEdgeId;
      const isBeingRewired = dragPipe?.rewireEdgeId === e.id;
      const isBeingReplaced = replacingEdgeId === e.id;
      const isEmphasized = isHover || isSelected || isBeingReplaced;
      const sig = getPortSignal(e.fromNodeId, e.fromPortId);
      const isLiveHigh = showOutputs && sig === 1;

      // Subtle glow / shadow
      ctx.lineCap = 'round';
      if (isBeingRewired) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 2 * zScale;
        ctx.setLineDash([5 * zScale, 5 * zScale]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
        curves.push({ edgeId: e.id, a, b, cp1x, cp1y, cp2x, cp2y });
        continue;
      }

      if (isBeingReplaced) {
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.lineWidth = 8.5 * zScale;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, b.x, b.y);
        ctx.stroke();
      } else if (isSelected) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 8.5 * zScale;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, b.x, b.y);
        ctx.stroke();
      } else if (isLiveHigh) {
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.35)';
        ctx.lineWidth = 7 * zScale;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, b.x, b.y);
        ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.lineWidth = (isHover || trimMode ? 5 : 3.8) * zScale;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y + 1.5 * zScale);
        ctx.bezierCurveTo(cp1x, cp1y + 1.5 * zScale, cp2x, cp2y + 1.5 * zScale, b.x, b.y + 1.5 * zScale);
        ctx.stroke();
      }

      // Main Fusion-style pipe
      ctx.strokeStyle = isBeingReplaced
        ? '#fbbf24'
        : isSelected
          ? '#e0f2fe'
          : isHover
            ? '#ffffff'
            : showOutputs
              ? isLiveHigh
                ? '#f87171'
                : '#475569'
              : e.color;
      ctx.lineWidth = (isEmphasized ? 3.5 : isLiveHigh ? 2.8 : 2.2) * zScale;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, b.x, b.y);
      ctx.stroke();

      // Direction indicator midpoint dot
      const midX = 0.125 * a.x + 0.375 * cp1x + 0.375 * cp2x + 0.125 * b.x;
      const midY = 0.125 * a.y + 0.375 * cp1y + 0.375 * cp2y + 0.125 * b.y;
      ctx.fillStyle = isBeingReplaced
        ? '#f59e0b'
        : isSelected
          ? '#38bdf8'
          : isHover
            ? '#ffffff'
            : isLiveHigh
              ? '#fca5a5'
              : e.color;
      ctx.beginPath();
      ctx.arc(midX, midY, (isEmphasized ? 3.2 : 2.5) * zScale, 0, Math.PI * 2);
      ctx.fill();

      // Glowing grab handles at both ends of a selected pipe so user sees it can be unplugged/rewired
      if (isSelected) {
        for (const pt of [a, b]) {
          ctx.fillStyle = '#0f172a';
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2 * zScale;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 5.5 * zScale, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#e0f2fe';
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 2.2 * zScale, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      curves.push({ edgeId: e.id, a, b, cp1x, cp1y, cp2x, cp2y });
    }

    edgeCurvesRef.current = curves;

    // Position the floating action bar near the selected pipe's midpoint (clamped within stage)
    if (selectedEdgeId) {
      const selCurve = curves.find((c) => c.edgeId === selectedEdgeId);
      if (selCurve) {
        const midX =
          0.125 * selCurve.a.x +
          0.375 * selCurve.cp1x +
          0.375 * selCurve.cp2x +
          0.125 * selCurve.b.x;
        const midY =
          0.125 * selCurve.a.y +
          0.375 * selCurve.cp1y +
          0.375 * selCurve.cp2y +
          0.125 * selCurve.b.y;
        const clampedX = Math.max(150, Math.min(sr.width - 150, midX));
        const clampedY = Math.max(46, Math.min(sr.height - 62, midY - 26));
        setSelectedEdgeToolbarPos((prev) =>
          prev && Math.abs(prev.x - clampedX) < 1 && Math.abs(prev.y - clampedY) < 1
            ? prev
            : { x: clampedX, y: clampedY }
        );
      } else {
        setSelectedEdgeToolbarPos(null);
      }
    } else {
      setSelectedEdgeToolbarPos((prev) => (prev === null ? null : null));
    }

    if (dragPipe) {
      const a = getPortPos(dragPipe.fromNodeId, dragPipe.fromPortId);
      if (a) {
        const sign = dragPipe.fromSide === 'right' ? 1 : -1;
        const bend = Math.max(42 * zScale, Math.abs(dragPipe.mx - a.x) * 0.38);
        ctx.strokeStyle = dragPipe.replaceEdgeId
          ? '#f59e0b'
          : dragPipe.rewireColor ?? '#38bdf8';
        ctx.lineWidth = 2.6 * zScale;
        ctx.setLineDash([6 * zScale, 4 * zScale]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.bezierCurveTo(
          a.x + bend * sign,
          a.y,
          dragPipe.mx - bend * sign,
          dragPipe.my,
          dragPipe.mx,
          dragPipe.my
        );
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }, [
    edges,
    hoverEdgeId,
    selectedEdgeId,
    replacingEdgeId,
    trimMode,
    dragPipe,
    viewport.zoom,
    showOutputs,
    getPortSignal,
  ]);

  useLayoutEffect(() => {
    redrawPipes();
  }, [redrawPipes, viewport, nodes]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const ro = new ResizeObserver(() => redrawPipes());
    ro.observe(stage);
    return () => ro.disconnect();
  }, [redrawPipes]);

  const hitTestEdgeDetailed = useCallback(
    (mx: number, my: number): { edgeId: string; t: number; distToA: number; distToB: number } | null => {
      const curves = edgeCurvesRef.current;
      const r = Math.max(9, Math.min(16, 11 * viewport.zoom));
      for (let i = curves.length - 1; i >= 0; i--) {
        const { edgeId, a, b, cp1x, cp1y, cp2x, cp2y } = curves[i];
        let bestDist = Infinity;
        let bestT = 0.5;
        for (let t = 0; t <= 1; t += 0.025) {
          const mt = 1 - t;
          const bx =
            mt * mt * mt * a.x +
            3 * mt * mt * t * cp1x +
            3 * mt * t * t * cp2x +
            t * t * t * b.x;
          const by =
            mt * mt * mt * a.y +
            3 * mt * mt * t * cp1y +
            3 * mt * t * t * cp2y +
            t * t * t * b.y;
          const d = Math.hypot(bx - mx, by - my);
          if (d < bestDist) {
            bestDist = d;
            bestT = t;
          }
        }
        if (bestDist < r) {
          return {
            edgeId,
            t: bestT,
            distToA: Math.hypot(a.x - mx, a.y - my),
            distToB: Math.hypot(b.x - mx, b.y - my),
          };
        }
      }
      return null;
    },
    [viewport.zoom]
  );

  const hitTestEdge = useCallback(
    (mx: number, my: number): string | null => hitTestEdgeDetailed(mx, my)?.edgeId ?? null,
    [hitTestEdgeDetailed]
  );

  // Sync hovered or selected pipe's connected pin(s) to the right-side Datasheet inspector
  useEffect(() => {
    if (!onHoverConnection) return;
    const activeEdgeId = hoverEdgeId ?? selectedEdgeId;
    if (!activeEdgeId) {
      onHoverConnection(null);
      return;
    }
    const edge = edges.find((ed) => ed.id === activeEdgeId);
    if (!edge) {
      if (selectedEdgeId === activeEdgeId) setSelectedEdgeId(null);
      onHoverConnection(null);
      return;
    }

    const describeEndpoint = (nodeId: string, portId: string): HoveredEndpointInfo => {
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return { label: `${nodeId}:${portId}` };
      if (node.kind === 'ic' && node.icType && IC_DEFS[node.icType]) {
        const def = IC_DEFS[node.icType];
        const pinNum = parseInt(portId.replace(/^p/i, ''), 10);
        const meta = Number.isFinite(pinNum) ? def.pinInfo[pinNum] : undefined;
        if (meta && Number.isFinite(pinNum)) {
          return {
            label: `${node.title} · Pin ${pinNum} (${meta.name})`,
            sublabel: meta.desc,
            icType: node.icType,
            pinNumber: pinNum,
          };
        }
      }
      const { inputs, outputs } = getNodePorts(node);
      const port = [...inputs, ...outputs].find((p) => p.id === portId);
      return {
        label: port ? `${node.title} · ${port.label}` : node.title,
        sublabel: port?.sublabel,
      };
    };

    const isSelectedOnly = !hoverEdgeId && selectedEdgeId === edge.id;
    onHoverConnection({
      color: edge.color,
      from: describeEndpoint(edge.fromNodeId, edge.fromPortId),
      to: describeEndpoint(edge.toNodeId, edge.toPortId),
      signal: getPortSignal(edge.fromNodeId, edge.fromPortId),
      isSelected: isSelectedOnly,
      onClearSelection: isSelectedOnly ? () => setSelectedEdgeId(null) : undefined,
    });
  }, [hoverEdgeId, selectedEdgeId, edges, nodes, getPortSignal, onHoverConnection]);

  useEffect(() => {
    return () => {
      onHoverConnection?.(null);
    };
  }, [onHoverConnection]);

  // ── Non-Passive 2-Finger Trackpad & Touchscreen Zoom + Pan Navigation ──────
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const sr = stage.getBoundingClientRect();
      const mx = e.clientX - sr.left;
      const my = e.clientY - sr.top;

      // Trackpad 2-finger pinch (ctrlKey/metaKey) -> focal-point zoom
      if (e.ctrlKey || e.metaKey) {
        const clamped = Math.max(-120, Math.min(120, e.deltaY));
        zoomAt(Math.exp(-clamped * 0.0085), { x: mx, y: my }, true);
        return;
      }

      // Detect trackpad 2-finger pan vs discrete desktop mouse wheel
      const now = performance.now();
      const absY = Math.abs(e.deltaY);
      const isDiscreteMouseWheel =
        e.deltaMode !== 0 ||
        (e.deltaX === 0 &&
          !e.shiftKey &&
          absY >= 80 &&
          (absY % 40 === 0 || absY % 50 === 0));

      const isTrackpadPan =
        e.deltaX !== 0 ||
        e.shiftKey ||
        !isDiscreteMouseWheel ||
        now - lastTrackpadPanRef.current < 320;

      if (isTrackpadPan) {
        if (e.deltaX !== 0 || !isDiscreteMouseWheel) {
          lastTrackpadPanRef.current = now;
        }
        const panDx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX;
        const panDy = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY;
        setCtxEdge(null);
        setViewport((cur) => clampViewport(cur.zoom, cur.x - panDx, cur.y - panDy));
        return;
      }

      // Discrete mouse scroll wheel -> focal-point zoom
      const clamped = Math.max(-140, Math.min(140, e.deltaY));
      zoomAt(Math.exp(-clamped * 0.0014), { x: mx, y: my }, true);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const sr = stage.getBoundingClientRect();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        const midX = (t1.clientX + t2.clientX) / 2 - sr.left;
        const midY = (t1.clientY + t2.clientY) / 2 - sr.top;
        setCtxEdge(null);
        setViewport((cur) => {
          touchPinchRef.current = {
            dist: Math.max(1, dist),
            zoom: cur.zoom,
            x: cur.x,
            y: cur.y,
            midX,
            midY,
          };
          return cur;
        });
        touchPanRef.current = null;
      } else if (e.touches.length === 1) {
        const target = e.target as HTMLElement;
        const interactive = target.closest('button, input, select, [data-fport], [data-fnode]');
        if (!interactive) {
          const t = e.touches[0];
          setViewport((cur) => {
            touchPanRef.current = { x: t.clientX - cur.x, y: t.clientY - cur.y };
            return cur;
          });
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && touchPinchRef.current) {
        e.preventDefault();
        const sr = stage.getBoundingClientRect();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        const midX = (t1.clientX + t2.clientX) / 2 - sr.left;
        const midY = (t1.clientY + t2.clientY) / 2 - sr.top;
        const p = touchPinchRef.current;
        const nextZ = Math.max(0.32, Math.min(2.4, p.zoom * (dist / p.dist)));
        const ratio = nextZ / p.zoom;
        // Simultaneous 2-finger pinch-zoom + 2-finger pan navigation
        const nx = midX - (p.midX - p.x) * ratio;
        const ny = midY - (p.midY - p.y) * ratio;
        setViewport(clampViewport(nextZ, nx, ny));
      } else if (e.touches.length === 1 && touchPanRef.current) {
        e.preventDefault();
        const t = e.touches[0];
        const start = touchPanRef.current;
        setViewport((cur) => clampViewport(cur.zoom, t.clientX - start.x, t.clientY - start.y));
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        touchPinchRef.current = null;
      }
      if (e.touches.length === 0) {
        touchPanRef.current = null;
      } else if (e.touches.length === 1) {
        // Prevent jump when lifting one of two fingers
        touchPanRef.current = null;
      }
    };

    const preventSafariGesture = (e: Event) => e.preventDefault();

    stage.addEventListener('wheel', onWheel, { passive: false });
    stage.addEventListener('touchstart', onTouchStart, { passive: false });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd);
    stage.addEventListener('touchcancel', onTouchEnd);
    stage.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    stage.addEventListener('gesturechange', preventSafariGesture, { passive: false });
    return () => {
      stage.removeEventListener('wheel', onWheel);
      stage.removeEventListener('touchstart', onTouchStart);
      stage.removeEventListener('touchmove', onTouchMove);
      stage.removeEventListener('touchend', onTouchEnd);
      stage.removeEventListener('touchcancel', onTouchEnd);
      stage.removeEventListener('gesturestart', preventSafariGesture);
      stage.removeEventListener('gesturechange', preventSafariGesture);
    };
  }, [zoomAt, clampViewport]);

  // ── Pipe Mutations: Connect, Rewire, Replace, Delete, Recolor ──────────────
  const deleteEdge = useCallback(
    (edgeId: string, reason = 'remove signal pipe') => {
      onPushUndo(reason);
      onChangeEdges((prev) => prev.filter((ed) => ed.id !== edgeId));
      setCtxEdge((cur) => (cur?.edgeId === edgeId ? null : cur));
      setHoverEdgeId((cur) => (cur === edgeId ? null : cur));
      setSelectedEdgeId((cur) => (cur === edgeId ? null : cur));
      setReplacingEdgeId((cur) => (cur === edgeId ? null : cur));
      onStatusMsg('Removed signal pipe.');
    },
    [onChangeEdges, onPushUndo, onStatusMsg]
  );

  const recolorEdge = useCallback(
    (edgeId: string, explicitColor?: string) => {
      const target = edges.find((e) => e.id === edgeId);
      if (!target) return;
      const curIdx = WIRE_COLORS.indexOf(target.color);
      const nextColor = explicitColor ?? WIRE_COLORS[(curIdx + 1) % WIRE_COLORS.length];
      onPushUndo('change pipe color');
      onChangeEdges((prev) =>
        prev.map((ed) => (ed.id === edgeId ? { ...ed, color: nextColor } : ed))
      );
      setCtxEdge(null);
      onStatusMsg('Updated signal pipe color.');
    },
    [edges, onChangeEdges, onPushUndo, onStatusMsg]
  );

  const startRewireEdge = useCallback(
    (
      edgeId: string,
      endToMove: 'from' | 'to',
      pointer?: { mx: number; my: number; clientX: number; clientY: number },
      clickMode = true
    ) => {
      const edge = edges.find((e) => e.id === edgeId);
      const stage = stageRef.current;
      if (!edge || !stage) return;

      // Keep the opposite end anchored while the chosen end floats with the cursor
      const anchorNodeId = endToMove === 'to' ? edge.fromNodeId : edge.toNodeId;
      const anchorPortId = endToMove === 'to' ? edge.fromPortId : edge.toPortId;
      const anchorDir: 'in' | 'out' = endToMove === 'to' ? 'out' : 'in';

      const sr = stage.getBoundingClientRect();
      const anchorEl = stage.querySelector(
        `[data-fport="${CSS.escape(`${anchorNodeId}:${anchorPortId}`)}"]`
      );
      const sideAttr = anchorEl?.getAttribute('data-fside');
      const fromSide: 'left' | 'right' = sideAttr === 'left' ? 'left' : 'right';

      let mx = pointer?.mx ?? sr.width / 2;
      let my = pointer?.my ?? sr.height / 2;
      if (!pointer) {
        const movedKey =
          endToMove === 'to'
            ? `${edge.toNodeId}:${edge.toPortId}`
            : `${edge.fromNodeId}:${edge.fromPortId}`;
        const movedEl = stage.querySelector(`[data-fport="${CSS.escape(movedKey)}"]`);
        if (movedEl) {
          const mr = movedEl.getBoundingClientRect();
          mx = mr.left - sr.left + mr.width / 2;
          my = mr.top - sr.top + mr.height / 2;
        }
      }

      setCtxEdge(null);
      setReplacingEdgeId(null);
      setTrimMode(false);
      setSelectedEdgeId(edgeId);
      setDragPipe({
        fromNodeId: anchorNodeId,
        fromPortId: anchorPortId,
        fromDir: anchorDir,
        fromSide,
        mx,
        my,
        startX: pointer?.clientX ?? sr.left + mx,
        startY: pointer?.clientY ?? sr.top + my,
        clickMode,
        rewireEdgeId: edge.id,
        rewireColor: edge.color,
      });
      onStatusMsg(
        `Rewiring ${endToMove === 'from' ? 'Source (From)' : 'Target (To)'} end — ${
          clickMode ? 'click' : 'drop on'
        } a compatible ${endToMove === 'from' ? 'Output / Source' : 'Input / Control'} pin (Esc to cancel)`
      );
    },
    [edges, onStatusMsg]
  );

  const startReplaceEdge = useCallback(
    (edgeId: string) => {
      setCtxEdge(null);
      setDragPipe(null);
      setTrimMode(false);
      setSelectedEdgeId(edgeId);
      setReplacingEdgeId(edgeId);
      onStatusMsg(
        'Replace mode active — drag or click a new Source → Target pin pair to replace the amber pipe (Esc to cancel).'
      );
    },
    [onStatusMsg]
  );

  const completePipe = useCallback(
    (
      aNodeId: string,
      aPortId: string,
      aDir: 'in' | 'out',
      bNodeId: string,
      bPortId: string,
      bDir: 'in' | 'out',
      opts?: { rewireEdgeId?: string; rewireColor?: string; replaceEdgeId?: string }
    ) => {
      setDragPipe(null);
      if (aNodeId === bNodeId && aPortId === bPortId) return;
      if (aDir === bDir) {
        onStatusMsg('Connect an Output / Source pin to an Input / Control / Power pin.');
        return;
      }
      const fromNodeId = aDir === 'out' ? aNodeId : bNodeId;
      const fromPortId = aDir === 'out' ? aPortId : bPortId;
      const toNodeId = aDir === 'in' ? aNodeId : bNodeId;
      const toPortId = aDir === 'in' ? aPortId : bPortId;

      const ignoreId = opts?.rewireEdgeId ?? opts?.replaceEdgeId;
      const exists = edges.some(
        (e) =>
          e.id !== ignoreId &&
          e.fromNodeId === fromNodeId &&
          e.fromPortId === fromPortId &&
          e.toNodeId === toNodeId &&
          e.toPortId === toPortId
      );
      if (exists) {
        onStatusMsg('Signal pipe already exists between these two ports.');
        return;
      }

      // Single-driver auto-replace: if destination Input port already has another incoming pipe, replace it cleanly
      const conflictingIncoming = edges.filter(
        (e) => e.id !== ignoreId && e.toNodeId === toNodeId && e.toPortId === toPortId
      );

      if (opts?.rewireEdgeId) {
        const rewireId = opts.rewireEdgeId;
        onPushUndo('rewire signal pipe');
        onChangeEdges((prev) =>
          prev
            .filter(
              (ed) =>
                ed.id === rewireId ||
                !(ed.toNodeId === toNodeId && ed.toPortId === toPortId)
            )
            .map((ed) =>
              ed.id === rewireId
                ? { ...ed, fromNodeId, fromPortId, toNodeId, toPortId }
                : ed
            )
        );
        setSelectedEdgeId(rewireId);
        onStatusMsg(
          conflictingIncoming.length > 0
            ? 'Rewired signal pipe and replaced previous input connection.'
            : 'Rewired signal pipe.'
        );
        return;
      }

      if (opts?.replaceEdgeId) {
        const repId = opts.replaceEdgeId;
        const oldEdge = edges.find((e) => e.id === repId);
        onPushUndo('replace signal pipe');
        const newEdge: FlowEdge = {
          id: `fe_${nextEdgeSeqRef.current++}`,
          fromNodeId,
          fromPortId,
          toNodeId,
          toPortId,
          color: oldEdge?.color ?? WIRE_COLORS[colorIdxRef.current++ % WIRE_COLORS.length],
        };
        onChangeEdges((prev) => [
          ...prev.filter(
            (ed) =>
              ed.id !== repId &&
              !(ed.toNodeId === toNodeId && ed.toPortId === toPortId)
          ),
          newEdge,
        ]);
        setReplacingEdgeId(null);
        setSelectedEdgeId(newEdge.id);
        onStatusMsg('Replaced signal pipe with new connection.');
        return;
      }

      onPushUndo(
        conflictingIncoming.length > 0 ? 'replace input connection' : 'connect signal pipe'
      );
      const col = WIRE_COLORS[colorIdxRef.current++ % WIRE_COLORS.length];
      const newEdge: FlowEdge = {
        id: `fe_${nextEdgeSeqRef.current++}`,
        fromNodeId,
        fromPortId,
        toNodeId,
        toPortId,
        color: col,
      };
      onChangeEdges((prev) => [
        ...prev.filter((ed) => !(ed.toNodeId === toNodeId && ed.toPortId === toPortId)),
        newEdge,
      ]);
      onStatusMsg(
        conflictingIncoming.length > 0
          ? 'Replaced existing wire on input pin with new connection.'
          : 'Connected signal flow pipe.'
      );
    },
    [edges, onChangeEdges, onPushUndo, onStatusMsg]
  );

  // ── Global Mouse & Keyboard Handlers ───────────────────────────────────────
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (draggingNode) {
        const dx = (e.clientX - draggingNode.startClientX) / viewport.zoom;
        const dy = (e.clientY - draggingNode.startClientY) / viewport.zoom;
        const nx = Math.round((draggingNode.origX + dx) / 10) * 10;
        const ny = Math.round((draggingNode.origY + dy) / 10) * 10;
        if (!dragUndoPushedRef.current && (nx !== draggingNode.origX || ny !== draggingNode.origY)) {
          dragUndoPushedRef.current = true;
          onPushUndo('move block');
        }
        onChangeNodes((prev) =>
          prev.map((n) => (n.id === draggingNode.id ? { ...n, x: nx, y: ny } : n))
        );
        return;
      }
      if (isPanning) {
        if (
          Math.hypot(
            e.clientX - panStartRef.current.startClientX,
            e.clientY - panStartRef.current.startClientY
          ) > 4
        ) {
          panMovedRef.current = true;
        }
        setViewport((cur) =>
          clampViewport(cur.zoom, e.clientX - panStartRef.current.x, e.clientY - panStartRef.current.y)
        );
        return;
      }
      const stage = stageRef.current;
      if (!stage) return;
      const sr = stage.getBoundingClientRect();
      const mx = e.clientX - sr.left;
      const my = e.clientY - sr.top;

      // Direct wire grab-to-rewire gesture: dragging > 6px on a wire detaches the nearest end!
      if (pendingWireGrabRef.current) {
        const grab = pendingWireGrabRef.current;
        if (Math.hypot(e.clientX - grab.startX, e.clientY - grab.startY) > 6) {
          pendingWireGrabRef.current = null;
          wireGrabJustEndedRef.current = true;
          startRewireEdge(
            grab.edgeId,
            grab.end,
            { mx, my, clientX: e.clientX, clientY: e.clientY },
            false
          );
          return;
        }
      }

      if (dragPipe) {
        setDragPipe((cur) => (cur ? { ...cur, mx, my } : null));
      } else {
        const hit = hitTestEdge(mx, my);
        setHoverEdgeId((prev) => (prev === hit ? prev : hit));
      }
    };

    const onUp = (e: MouseEvent) => {
      if (pendingWireGrabRef.current) {
        pendingWireGrabRef.current = null;
      }
      if (draggingNode) {
        setDraggingNode(null);
        dragUndoPushedRef.current = false;
      }
      if (isPanning) setIsPanning(false);
      if (dragPipe && !dragPipe.clickMode) {
        const moved = Math.hypot(e.clientX - dragPipe.startX, e.clientY - dragPipe.startY);
        if (moved >= 6) {
          if (dragPipe.rewireEdgeId) {
            onStatusMsg('Rewire cancelled — original pipe kept.');
          }
          setDragPipe(null);
        } else {
          setDragPipe((cur) => (cur ? { ...cur, clickMode: true } : null));
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName);
      if (e.code === 'Space' && !inInput) {
        e.preventDefault();
        setSpacePressed(true);
      }
      if (e.key === 'Escape') {
        setDragPipe(null);
        setTrimMode(false);
        setCtxEdge(null);
        setReplacingEdgeId(null);
        setSelectedEdgeId(null);
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !inInput && selectedEdgeId) {
        e.preventDefault();
        deleteEdge(selectedEdgeId, 'remove selected pipe');
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    draggingNode,
    isPanning,
    dragPipe,
    viewport.zoom,
    onChangeNodes,
    onChangeEdges,
    onPushUndo,
    onStatusMsg,
    hitTestEdge,
    clampViewport,
    selectedEdgeId,
    startRewireEdge,
    deleteEdge,
  ]);

  // ── Quick Add Non-IC Blocks ────────────────────────────────────────────────
  const addBlock = (kind: FlowNodeKind) => {
    const id = `fn_${nextNodeSeqRef.current++}`;
    const stage = stageRef.current;
    const sr = stage?.getBoundingClientRect();
    const cx = sr ? (sr.width / 2 - viewport.x) / viewport.zoom - 85 : 220;
    const cy = sr ? (sr.height / 2 - viewport.y) / viewport.zoom - 60 : 160;
    const jitter = ((nodes.length * 24) % 96) - 48;

    let newNode: FlowNode;
    if (kind === 'switch') {
      const used = new Set(nodes.filter((n) => n.kind === 'switch').map((n) => n.switchIndex ?? 0));
      let idx = 0;
      while (used.has(idx) && idx < N_IN - 1) idx++;
      newNode = { id, kind, x: Math.round(cx + jitter), y: Math.round(cy + jitter), title: `Switch S${idx}`, switchIndex: idx, value: 0 };
    } else if (kind === 'led') {
      const used = new Set(nodes.filter((n) => n.kind === 'led').map((n) => n.ledIndex ?? 0));
      let idx = 0;
      while (used.has(idx) && idx < N_OUT - 1) idx++;
      newNode = { id, kind, x: Math.round(cx + jitter), y: Math.round(cy + jitter), title: `Output O${idx}`, ledIndex: idx };
    } else if (kind === 'clock') {
      newNode = { id, kind, x: Math.round(cx + jitter), y: Math.round(cy + jitter), title: 'Clock / Pulser' };
    } else if (kind === 'power') {
      newNode = { id, kind, x: Math.round(cx + jitter), y: Math.round(cy + jitter), title: 'Power Rail' };
    } else if (kind === 'sevenseg_raw') {
      newNode = { id, kind, x: Math.round(cx + jitter), y: Math.round(cy + jitter), title: 'DIS-1 (7-Seg)' };
    } else {
      newNode = { id, kind: 'sevenseg_bcd', x: Math.round(cx + jitter), y: Math.round(cy + jitter), title: 'DIS-2 (BCD)' };
    }

    onPushUndo(`add ${newNode.title}`);
    onChangeNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(id);
    onStatusMsg(`Added ${newNode.title} block to flow canvas.`);
  };

  const removeNode = (id: string) => {
    const target = nodes.find((n) => n.id === id);
    onPushUndo(`delete ${target?.title ?? 'block'}`);
    onChangeNodes((prev) => prev.filter((n) => n.id !== id));
    onChangeEdges((prev) => prev.filter((e) => e.fromNodeId !== id && e.toNodeId !== id));
    if (selectedNodeId === id) {
      setSelectedNodeId(null);
      onSelectIcType(null);
    }
  };

  const handleNewFlow = () => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setDragPipe(null);
    setTrimMode(false);
    setCtxEdge(null);
    setViewport({ zoom: 1, x: 40, y: 40 });
    onSelectIcType(null);
    onNewFlow();
  };

  // Summary of active LED outputs for Live Output Strip
  const ledNodes = useMemo(
    () =>
      nodes
        .filter((n) => n.kind === 'led')
        .sort((a, b) => (a.ledIndex ?? 0) - (b.ledIndex ?? 0)),
    [nodes]
  );

  const hasClockNode = useMemo(() => nodes.some((n) => n.kind === 'clock'), [nodes]);

  return (
    <div className="relative flex flex-1 overflow-hidden">
      {/* Left Vertical Flow Tool Dock (Matches Trainer Kit Standard) */}
      <nav
        aria-label="Flow designer tools"
        className="z-40 flex w-[66px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-slate-800 bg-[#0d1420] px-1.5 py-2.5"
      >
        <button
          type="button"
          onClick={() => {
            setTrimMode(false);
            onStatusMsg('Pipe mode active — drag or click from an output port to an input port.');
          }}
          title="Connect Pipe Mode (Esc)"
          className={`flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-semibold transition-colors ${
            !trimMode
              ? 'bg-sky-600/20 text-sky-300 ring-1 ring-sky-500/50'
              : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
          }`}
        >
          <Cable className="h-4 w-4" />
          <span>Pipe</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setDragPipe(null);
            setTrimMode((v) => !v);
          }}
          title="Trim Pipe Mode — click any connection line to remove"
          className={`flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-semibold transition-colors ${
            trimMode
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-400 hover:bg-slate-800 hover:text-amber-300'
          }`}
        >
          <Scissors className="h-4 w-4" />
          <span>Trim</span>
        </button>

        <div className="my-1 h-px w-8 bg-slate-800" />

        {/* Add I/O & Support Nodes */}
        <span className="font-mono text-[8px] font-bold tracking-wider text-slate-500">ADD</span>

        <button
          type="button"
          onClick={() => addBlock('switch')}
          title="Add Logic Input Switch block"
          className="flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium text-emerald-300 transition-colors hover:bg-slate-800"
        >
          <ToggleLeft className="h-4 w-4" />
          <span>Switch</span>
        </button>

        <button
          type="button"
          onClick={() => addBlock('clock')}
          title="Add Clock & Mono-Pulser block"
          className="flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium text-emerald-300 transition-colors hover:bg-slate-800"
        >
          <Clock className="h-4 w-4" />
          <span>Clock</span>
        </button>

        <button
          type="button"
          onClick={() => addBlock('power')}
          title="Add +5V VCC / 0V GND rail block"
          className="flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium text-red-300 transition-colors hover:bg-slate-800"
        >
          <Zap className="h-4 w-4" />
          <span>+5V/0V</span>
        </button>

        <button
          type="button"
          onClick={() => addBlock('led')}
          title="Add Logic Output LED block"
          className="flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium text-amber-300 transition-colors hover:bg-slate-800"
        >
          <Lightbulb className="h-4 w-4" />
          <span>LED</span>
        </button>

        <button
          type="button"
          onClick={() => addBlock('sevenseg_raw')}
          title="Add 7-Segment (a–g) Display block"
          className="flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium text-amber-300 transition-colors hover:bg-slate-800"
        >
          <Hash className="h-4 w-4" />
          <span>7-Seg</span>
        </button>

        <button
          type="button"
          onClick={() => addBlock('sevenseg_bcd')}
          title="Add 4-Bit BCD Hex Display block"
          className="flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium text-amber-300 transition-colors hover:bg-slate-800"
        >
          <Activity className="h-4 w-4" />
          <span>BCD</span>
        </button>

        <div className="my-1 h-px w-8 bg-slate-800" />

        {/* Edit Actions: Undo / Clear / Reset (Matches Trainer Kit Standard) */}
        <button
          type="button"
          onClick={() => {
            setSelectedEdgeId(null);
            setHoverEdgeId(null);
            onUndo();
          }}
          disabled={!canUndo}
          title="Undo last flow action (Ctrl+Z)"
          className="flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Undo2 className="h-4 w-4" />
          <span>Undo</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onPushUndo('clear all pipes');
            onChangeEdges([]);
            setSelectedEdgeId(null);
            onStatusMsg('Cleared all flow pipes.');
          }}
          disabled={edges.length === 0}
          title="Clear all flow pipes (keeps blocks)"
          className="flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium text-slate-300 transition-colors hover:bg-red-950/60 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Trash2 className="h-4 w-4" />
          <span>Clear</span>
        </button>

        <button
          type="button"
          onClick={handleNewFlow}
          title="Start a new blank flow diagram"
          className="mt-auto flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium text-slate-300 transition-colors hover:bg-red-950/60 hover:text-red-300"
        >
          <RotateCcw className="h-4 w-4" />
          <span>Reset</span>
        </button>
      </nav>

      {/* Main Node Graph Canvas Column */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Compact Action & Live Output Bar above the Node Canvas */}
        <div className="z-30 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#0b111d] px-4 py-2">
          {/* Left: New Flow + Live Output Preview Toggle + Inline LED Summary */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleNewFlow}
              title="Start a new blank circuit flow"
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-700 bg-slate-800/90 px-3 text-xs font-semibold text-slate-100 transition-colors hover:border-sky-500/70 hover:bg-slate-700 hover:text-white"
            >
              <FilePlus2 className="h-3.5 w-3.5 text-sky-400" />
              New
            </button>

            <button
              type="button"
              onClick={onToggleShowOutputs}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-xs font-semibold transition-colors ${
                showOutputs
                  ? 'border-emerald-500/70 bg-emerald-950/90 text-emerald-200 hover:bg-emerald-900'
                  : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {showOutputs ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              Live Outputs: {showOutputs ? 'ON' : 'OFF'}
            </button>

            {showOutputs && ledNodes.length > 0 && (
              <div className="flex items-center gap-2.5 border-l border-slate-800 pl-3 font-mono text-xs">
                {ledNodes.map((ln) => {
                  const idx = ln.ledIndex ?? 0;
                  const hi = sim.outStates[idx] === 1;
                  return (
                    <span
                      key={ln.id}
                      className={`inline-flex items-center gap-1.5 ${
                        hi ? 'font-bold text-red-300' : 'text-slate-400'
                      }`}
                    >
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          hi ? 'bg-red-500 shadow-[0_0_8px_#ef4444]' : 'bg-slate-700'
                        }`}
                      />
                      O{idx}={hi ? '1' : '0'}
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Quick Implement to Trainer Kit CTA */}
          <div className="flex items-center gap-3">
            <span className="hidden font-mono text-[11px] text-slate-400 sm:inline">
              {compiled.ics.length} ICs · {edges.length} Pipes
            </span>
            <button
              type="button"
              onClick={() => onQuickImplement(compiled, hasClockNode && clkRunning)}
              disabled={nodes.length === 0}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-sky-600 px-4 text-xs font-bold text-white shadow-sm transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Cpu className="h-3.5 w-3.5" />
              Quick Implement on Trainer Kit
            </button>
          </div>
        </div>

        {/* Interactive Node Graph Stage */}
        <div
          ref={stageRef}
          onMouseLeave={() => setHoverEdgeId(null)}
          onMouseDown={(e) => {
            const target = e.target as HTMLElement;
            const onNode = !!target.closest('[data-fnode]');
            const onPort = !!target.closest('[data-fport]');
            const onWireBar = !!target.closest('[data-wire-bar]');
            if (onWireBar) return;

            // Check if grabbing an existing wire directly to unplug & rewire it!
            if (
              e.button === 0 &&
              !trimMode &&
              !dragPipe &&
              !onPort &&
              !e.altKey &&
              !spacePressed &&
              !target.closest('button, input, select')
            ) {
              const stage = stageRef.current;
              if (stage) {
                const sr = stage.getBoundingClientRect();
                const hit = hitTestEdgeDetailed(e.clientX - sr.left, e.clientY - sr.top);
                if (hit && (!onNode || hit.distToA < 18 || hit.distToB < 18)) {
                  e.preventDefault();
                  setCtxEdge(null);
                  pendingWireGrabRef.current = {
                    edgeId: hit.edgeId,
                    end: hit.distToA < hit.distToB ? 'from' : 'to',
                    startX: e.clientX,
                    startY: e.clientY,
                  };
                  return;
                }
              }
            }

            const wantsPan =
              e.button === 1 ||
              (e.button === 0 && (e.altKey || spacePressed)) ||
              (e.button === 0 && !trimMode && !dragPipe && !onNode && !onPort);
            if (wantsPan) {
              e.preventDefault();
              panMovedRef.current = false;
              setIsPanning(true);
              setCtxEdge(null);
              panStartRef.current = {
                x: e.clientX - viewport.x,
                y: e.clientY - viewport.y,
                startClientX: e.clientX,
                startClientY: e.clientY,
              };
            }
          }}
          onDoubleClick={(e) => {
            const target = e.target as HTMLElement;
            if (target.closest('[data-fport], [data-wire-bar], button, input, select')) return;
            const stage = stageRef.current;
            if (!stage) return;
            const sr = stage.getBoundingClientRect();
            const hit = hitTestEdge(e.clientX - sr.left, e.clientY - sr.top);
            if (hit) {
              e.preventDefault();
              e.stopPropagation();
              deleteEdge(hit, 'double-click delete pipe');
            }
          }}
          onClick={(e) => {
            setCtxEdge(null);
            if (wireGrabJustEndedRef.current) {
              wireGrabJustEndedRef.current = false;
              return;
            }
            if (panMovedRef.current) {
              panMovedRef.current = false;
              return;
            }
            const target = e.target as HTMLElement;
            if (target.closest('[data-wire-bar]')) return;

            const stage = stageRef.current;
            if (!stage) return;
            const sr = stage.getBoundingClientRect();
            if (trimMode) {
              const hit = hitTestEdge(e.clientX - sr.left, e.clientY - sr.top);
              if (hit) {
                deleteEdge(hit, 'trim signal pipe');
              }
              return;
            }
            if (dragPipe && dragPipe.clickMode && !target.closest('[data-fport]')) {
              const wasRewire = !!dragPipe.rewireEdgeId;
              setDragPipe(null);
              onStatusMsg(wasRewire ? 'Rewire cancelled — original pipe kept.' : 'Pipe connection cancelled.');
              return;
            }
            if (!target.closest('[data-fport], button, input, select')) {
              const hit = hitTestEdge(e.clientX - sr.left, e.clientY - sr.top);
              if (hit) {
                setSelectedEdgeId(hit);
                setSelectedNodeId(null);
                onStatusMsg(
                  'Selected pipe — drag either end to rewire, double-click/Del to delete, or use floating actions.'
                );
              } else if (!target.closest('[data-fnode]')) {
                setSelectedEdgeId(null);
                setReplacingEdgeId(null);
              }
            }
          }}
          onContextMenu={(e) => {
            const stage = stageRef.current;
            if (!stage) return;
            if (dragPipe) {
              e.preventDefault();
              setDragPipe(null);
              return;
            }
            const sr = stage.getBoundingClientRect();
            const hit = hitTestEdge(e.clientX - sr.left, e.clientY - sr.top);
            if (hit) {
              e.preventDefault();
              setSelectedEdgeId(hit);
              setCtxEdge({ edgeId: hit, x: e.clientX, y: e.clientY });
            }
          }}
          className={`bench-grid relative flex-1 touch-none overflow-hidden ${
            isPanning
              ? 'cursor-grabbing'
              : spacePressed
                ? 'cursor-grab'
                : trimMode || dragPipe
                  ? 'cursor-crosshair'
                  : hoverEdgeId
                    ? 'cursor-pointer'
                    : 'cursor-default'
          }`}
        >
          {/* Flow Pipes Canvas */}
          <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 z-20" />

          {/* Replace Mode Banner */}
          {replacingEdgeId && (
            <div
              data-wire-bar="true"
              className="absolute top-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-md border border-amber-500/60 bg-[#1a1408]/95 px-3 py-1.5 shadow-xl backdrop-blur"
            >
              <RefreshCw className="h-3.5 w-3.5 text-amber-400" />
              <span className="font-mono text-[11px] font-semibold text-amber-200">
                Replace Mode — drag or click a new Source → Target pin pair
              </span>
              <button
                type="button"
                onClick={() => {
                  setReplacingEdgeId(null);
                  setDragPipe(null);
                  onStatusMsg('Replace mode cancelled.');
                }}
                className="cursor-pointer rounded border border-amber-500/40 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300 hover:bg-amber-500/20"
              >
                Cancel
              </button>
            </div>
          )}

          {/* Floating Selected-Pipe Quick Action Bar */}
          {selectedEdgeId &&
            selectedEdgeToolbarPos &&
            !dragPipe &&
            !trimMode &&
            !replacingEdgeId &&
            (() => {
              const selEdge = edges.find((ed) => ed.id === selectedEdgeId);
              if (!selEdge) return null;
              return (
                <div
                  data-wire-bar="true"
                  style={{ left: selectedEdgeToolbarPos.x, top: selectedEdgeToolbarPos.y }}
                  className="absolute z-30 flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-md border border-sky-500/50 bg-[#0b1322]/95 p-1 shadow-[0_8px_24px_rgba(0,0,0,0.65)] backdrop-blur"
                >
                  <button
                    type="button"
                    onClick={() => startRewireEdge(selEdge.id, 'from', undefined, true)}
                    title="Detach & rewire the Source (From) pin"
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 font-mono text-[10.5px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/20 hover:text-white"
                  >
                    <ArrowLeftRight className="h-3 w-3 text-sky-400" />
                    Rewire From
                  </button>
                  <button
                    type="button"
                    onClick={() => startRewireEdge(selEdge.id, 'to', undefined, true)}
                    title="Detach & rewire the Target (To) pin"
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 font-mono text-[10.5px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/20 hover:text-white"
                  >
                    <ArrowLeftRight className="h-3 w-3 text-emerald-400" />
                    Rewire To
                  </button>
                  <button
                    type="button"
                    onClick={() => startReplaceEdge(selEdge.id)}
                    title="Replace this pipe with a new Source → Target connection"
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 font-mono text-[10.5px] font-semibold text-amber-200 transition-colors hover:bg-amber-500/20 hover:text-white"
                  >
                    <RefreshCw className="h-3 w-3 text-amber-400" />
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={() => recolorEdge(selEdge.id)}
                    title="Cycle pipe color"
                    className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded hover:bg-slate-800"
                  >
                    <span
                      style={{ backgroundColor: selEdge.color }}
                      className="h-3 w-3 rounded-full border border-white/60"
                    />
                  </button>
                  <div className="mx-0.5 h-4 w-px bg-slate-700" />
                  <button
                    type="button"
                    onClick={() => deleteEdge(selEdge.id, 'delete selected pipe')}
                    title="Delete this pipe (Del / Double-click)"
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 font-mono text-[10.5px] font-semibold text-red-400 transition-colors hover:bg-red-500/20 hover:text-red-200"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete
                  </button>
                </div>
              );
            })()}

          {/* Empty State */}
          {nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center">
              <span className="font-mono text-sm font-bold tracking-wide text-slate-300">
                SYSTEM FLOW DESIGNER
              </span>
              <span className="max-w-md text-xs text-slate-400">
                Add 74xx ICs from the top bar and Switches, Clocks, LEDs, or 7-Segment blocks from
                the left rail, then connect output ports to input ports—or load a Lab Experiment
                preset.
              </span>
            </div>
          )}

          {/* Transformed Node Graph World */}
          <div
            style={{
              transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
              transformOrigin: '0 0',
            }}
            className="absolute top-0 left-0 z-10"
          >
            {nodes.map((node) => {
              const { inputs, outputs } = getNodePorts(node);
              const isSelected = selectedNodeId === node.id;
              const maxRows = Math.max(inputs.length, outputs.length);

              const headerAccent =
                node.kind === 'ic'
                  ? 'border-b-sky-500/40 bg-[#132238] text-sky-200'
                  : node.kind === 'switch' || node.kind === 'clock' || node.kind === 'power'
                    ? 'border-b-emerald-500/40 bg-[#102920] text-emerald-200'
                    : 'border-b-amber-500/40 bg-[#2b1f10] text-amber-200';

              const def = node.icType ? IC_DEFS[node.icType] : null;

              // Live 7-segment display calculation for inline preview
              let segLitMap: Record<string, boolean> | null = null;
              let bcdHexChar = '—';
              if (node.kind === 'sevenseg_raw') {
                segLitMap = {};
                for (const s of SEG_KEYS) {
                  const connected = edges.some(
                    (ed) => ed.toNodeId === node.id && ed.toPortId === `SEG_${s}`
                  );
                  const val = sim.segRawStates[s];
                  segLitMap[s] = showOutputs && connected && val === 0; // Common Anode for 7447
                }
              } else if (node.kind === 'sevenseg_bcd') {
                const connected = edges.some((ed) => ed.toNodeId === node.id);
                const val =
                  (sim.bcdMonStates.A || 0) +
                  ((sim.bcdMonStates.B || 0) << 1) +
                  ((sim.bcdMonStates.C || 0) << 2) +
                  ((sim.bcdMonStates.D || 0) << 3);
                const pat = BCD_HEX_SEGS[val] ?? BCD_HEX_SEGS[0];
                segLitMap = {};
                SEG_KEYS.forEach((s, i) => {
                  segLitMap![s] = showOutputs && connected && pat[i] === 1;
                });
                if (showOutputs && connected) bcdHexChar = val.toString(16).toUpperCase();
              }

              const renderPortDot = (
                portId: string,
                dir: 'in' | 'out',
                side: 'left' | 'right',
                role?: PinRole,
                pinNum?: number,
                tooltip?: string
              ) => {
                const key = `${node.id}:${portId}`;
                const sig = getPortSignal(node.id, portId);
                const isDragSrc =
                  dragPipe?.fromNodeId === node.id && dragPipe?.fromPortId === portId;
                const isHi = showOutputs && sig === 1;

                const roleStyle =
                  role === 'pwr'
                    ? 'border-red-400 bg-red-600/80'
                    : role === 'gnd'
                      ? 'border-slate-400 bg-slate-700'
                      : role === 'clk'
                        ? 'border-emerald-300 bg-emerald-950'
                        : role === 'ctrl'
                          ? 'border-violet-300 bg-violet-950'
                          : dir === 'out'
                            ? 'border-amber-300 bg-amber-500/80'
                            : 'border-sky-300 bg-slate-900';

                return (
                  <div
                    data-fport={key}
                    data-fside={side}
                    title={tooltip}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.button !== 0 || trimMode) return;
                      if (dragPipe && dragPipe.clickMode) {
                        completePipe(
                          dragPipe.fromNodeId,
                          dragPipe.fromPortId,
                          dragPipe.fromDir,
                          node.id,
                          portId,
                          dir,
                          {
                            rewireEdgeId: dragPipe.rewireEdgeId,
                            rewireColor: dragPipe.rewireColor,
                            replaceEdgeId: dragPipe.replaceEdgeId,
                          }
                        );
                        return;
                      }
                      const sr = stageRef.current?.getBoundingClientRect();
                      if (!sr) return;
                      setDragPipe({
                        fromNodeId: node.id,
                        fromPortId: portId,
                        fromDir: dir,
                        fromSide: side,
                        mx: e.clientX - sr.left,
                        my: e.clientY - sr.top,
                        startX: e.clientX,
                        startY: e.clientY,
                        clickMode: false,
                        replaceEdgeId: replacingEdgeId ?? undefined,
                      });
                    }}
                    onMouseUp={(e) => {
                      if (!dragPipe) return;
                      e.stopPropagation();
                      const moved = Math.hypot(
                        e.clientX - dragPipe.startX,
                        e.clientY - dragPipe.startY
                      );
                      if (
                        dragPipe.fromNodeId === node.id &&
                        dragPipe.fromPortId === portId &&
                        moved < 6
                      ) {
                        setDragPipe((cur) => (cur ? { ...cur, clickMode: true } : null));
                        return;
                      }
                      completePipe(
                        dragPipe.fromNodeId,
                        dragPipe.fromPortId,
                        dragPipe.fromDir,
                        node.id,
                        portId,
                        dir,
                        {
                          rewireEdgeId: dragPipe.rewireEdgeId,
                          rewireColor: dragPipe.rewireColor,
                          replaceEdgeId: dragPipe.replaceEdgeId,
                        }
                      );
                    }}
                    onMouseEnter={() => {
                      if (node.kind === 'ic' && node.icType && pinNum) {
                        onSelectIcType(node.icType, pinNum);
                      }
                    }}
                    className={`h-3.5 w-3.5 shrink-0 cursor-crosshair rounded-full border-2 transition-transform hover:scale-125 ${
                      isDragSrc
                        ? 'scale-125 border-sky-300 bg-sky-400 shadow-[0_0_10px_#38bdf8]'
                        : isHi
                          ? 'border-red-300 bg-red-500 shadow-[0_0_8px_#ef4444]'
                          : roleStyle
                    }`}
                  />
                );
              };

              const renderDipSlot = (slot: DipPinSlot) => {
                const sig = slot.role === 'nc' ? null : getPortSignal(node.id, slot.id);
                const isLeft = slot.side === 'left';
                const tooltip = `Pin ${slot.pinNumber} · ${slot.name} — ${slot.desc}`;

                const nameColor =
                  slot.role === 'pwr'
                    ? 'text-red-300'
                    : slot.role === 'gnd'
                      ? 'text-slate-400'
                      : slot.role === 'out'
                        ? 'text-amber-200'
                        : slot.role === 'clk'
                          ? 'text-emerald-300'
                          : slot.role === 'ctrl'
                            ? 'text-violet-300'
                            : slot.role === 'nc'
                              ? 'text-slate-600'
                              : 'text-sky-200';

                const pinNumColor =
                  slot.role === 'pwr'
                    ? 'text-red-400'
                    : slot.role === 'gnd'
                      ? 'text-slate-400'
                      : slot.role === 'nc'
                        ? 'text-slate-600'
                        : 'text-slate-300';

                const portEl =
                  slot.direction !== null ? (
                    renderPortDot(slot.id, slot.direction, slot.side, slot.role, slot.pinNumber, tooltip)
                  ) : (
                    <div
                      title={tooltip}
                      className="h-3.5 w-3.5 shrink-0 rounded-full border border-dashed border-slate-700 bg-slate-900/60"
                    />
                  );

                return (
                  <div
                    key={slot.pinNumber}
                    title={tooltip}
                    onMouseEnter={() => {
                      if (node.icType) onSelectIcType(node.icType, slot.pinNumber);
                    }}
                    className={`flex min-h-[34px] flex-1 items-center gap-1.5 rounded px-1 py-0.5 transition-colors hover:bg-slate-800/70 ${
                      isLeft ? 'flex-row text-left' : 'flex-row-reverse text-right'
                    } ${slot.role === 'nc' ? 'opacity-50' : ''}`}
                  >
                    {portEl}
                    <span
                      className={`w-4 shrink-0 font-mono text-[10px] font-bold tabular-nums ${pinNumColor}`}
                    >
                      {slot.pinNumber}
                    </span>
                    <div className="min-w-0 flex-1 leading-tight">
                      <div
                        className={`flex items-center gap-1 ${
                          isLeft ? 'justify-start' : 'flex-row-reverse justify-start'
                        }`}
                      >
                        <span className={`font-mono text-[10px] font-bold ${nameColor}`}>
                          {slot.name}
                        </span>
                        {showOutputs && sig !== null && (
                          <span
                            className={`font-mono text-[9px] font-bold tabular-nums ${
                              sig ? 'text-red-400' : 'text-sky-400'
                            }`}
                          >
                            {sig}
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[8.5px] leading-tight text-slate-400">
                        {slot.desc}
                      </div>
                    </div>
                  </div>
                );
              };

              const dipRows = node.kind === 'ic' && node.icType ? getIcDipRows(node.icType) : null;

              const ledHi =
                node.kind === 'led' && showOutputs && sim.outStates[node.ledIndex ?? 0] === 1;

              return (
                <div
                  key={node.id}
                  data-fnode={node.id}
                  style={{ left: node.x, top: node.y }}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setSelectedNodeId(node.id);
                    if (node.kind === 'ic' && node.icType) {
                      onSelectIcType(node.icType, null);
                    }
                  }}
                  className={`absolute flex flex-col rounded-lg border bg-[#111927] shadow-xl transition-shadow ${
                    node.kind === 'ic' ? 'w-[366px]' : 'min-w-[168px]'
                  } ${
                    isSelected
                      ? 'border-sky-400 shadow-[0_0_0_2px_rgba(56,189,248,0.28)]'
                      : 'border-slate-700 hover:border-slate-500'
                  }`}
                >
                  {/* Draggable Fusion Node Header */}
                  <div
                    onMouseDown={(e) => {
                      if ((e.target as HTMLElement).closest('button')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setSelectedNodeId(node.id);
                      if (node.kind === 'ic' && node.icType) {
                        onSelectIcType(node.icType, null);
                      }
                      setDraggingNode({
                        id: node.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origX: node.x,
                        origY: node.y,
                      });
                    }}
                    className={`flex cursor-grab items-center justify-between gap-2 rounded-t-[7px] border-b px-2.5 py-1.5 active:cursor-grabbing ${headerAccent}`}
                  >
                    <div className="flex flex-col leading-tight">
                      <span className="font-mono text-[11px] font-bold">{node.title}</span>
                      {def && (
                        <span className="font-mono text-[9px] text-slate-400">
                          {def.shortLabel} · DIP-{def.pins} · VCC P{def.vcc} / GND P{def.gnd}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeNode(node.id);
                      }}
                      title="Delete block"
                      className="flex h-4 w-4 cursor-pointer items-center justify-center rounded text-slate-400 hover:bg-red-600 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>

                  {/* Interactive Inline Controls for Special Nodes */}
                  {node.kind === 'switch' && (
                    <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-2.5 py-2">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeNodes((prev) =>
                            prev.map((n) => (n.id === node.id ? { ...n, value: n.value ? 0 : 1 } : n))
                          )
                        }
                        className={`cursor-pointer rounded border px-2.5 py-1 font-mono text-xs font-bold transition-colors ${
                          node.value
                            ? 'border-emerald-400 bg-emerald-600 text-white'
                            : 'border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {node.value ? 'HIGH (1)' : 'LOW (0)'}
                      </button>
                      <span className="font-mono text-[10px] text-slate-400">
                        S{node.switchIndex ?? 0}
                      </span>
                    </div>
                  )}

                  {node.kind === 'clock' && (
                    <div className="space-y-1.5 border-b border-slate-800/80 px-2.5 py-2">
                      <div className="flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={onToggleClock}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] font-bold text-white ${
                            clkRunning ? 'bg-red-600 hover:bg-red-500' : 'bg-emerald-600 hover:bg-emerald-500'
                          }`}
                        >
                          {clkRunning ? (
                            <>
                              <Square className="h-2.5 w-2.5 fill-current" /> Stop
                            </>
                          ) : (
                            <>
                              <Play className="h-2.5 w-2.5 fill-current" /> Start
                            </>
                          )}
                        </button>
                        <span className="font-mono text-[10px] text-emerald-300">
                          {CLK_FREQS[clkFreqIdx]} Hz
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={CLK_FREQS.length - 1}
                        step={1}
                        value={clkFreqIdx}
                        onChange={(e) => onChangeClkFreqIdx(parseInt(e.target.value, 10))}
                        className="w-full cursor-pointer accent-emerald-400"
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onMouseDown={() => onSetMonoPos(1)}
                          onMouseUp={() => onSetMonoPos(0)}
                          onMouseLeave={() => onSetMonoPos(0)}
                          className="flex-1 cursor-pointer rounded border border-emerald-500/60 bg-slate-800 py-0.5 font-mono text-[10px] font-bold text-emerald-300 active:bg-emerald-500 active:text-slate-950"
                        >
                          Pulse +
                        </button>
                        <button
                          type="button"
                          onMouseDown={() => onSetMonoNeg(0)}
                          onMouseUp={() => onSetMonoNeg(1)}
                          onMouseLeave={() => onSetMonoNeg(1)}
                          className="flex-1 cursor-pointer rounded border border-amber-500/60 bg-slate-800 py-0.5 font-mono text-[10px] font-bold text-amber-300 active:bg-amber-500 active:text-slate-950"
                        >
                          Pulse −
                        </button>
                      </div>
                    </div>
                  )}

                  {node.kind === 'led' && (
                    <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-2.5 py-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-4 w-4 rounded-full border-2 ${
                            ledHi
                              ? 'border-red-300 bg-red-500 shadow-[0_0_12px_#ef4444]'
                              : 'border-slate-700 bg-slate-800'
                          }`}
                        />
                        <span
                          className={`font-mono text-xs font-bold ${
                            !showOutputs
                              ? 'text-slate-500'
                              : ledHi
                                ? 'text-red-300'
                                : 'text-sky-300'
                          }`}
                        >
                          {!showOutputs ? 'HIDDEN' : ledHi ? 'HIGH (1)' : 'LOW (0)'}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400">
                        O{node.ledIndex ?? 0}
                      </span>
                    </div>
                  )}

                  {(node.kind === 'sevenseg_raw' || node.kind === 'sevenseg_bcd') && segLitMap && (
                    <div className="flex items-center justify-center gap-3 border-b border-slate-800/80 bg-[#0b1019] px-2.5 py-2">
                      <div className="rounded border border-slate-700 bg-[#09090b] px-2 py-1">
                        <MiniSevenSeg litMap={segLitMap} />
                      </div>
                      {node.kind === 'sevenseg_bcd' && (
                        <div className="font-mono text-xs text-slate-300">
                          <div className="text-[10px] text-slate-500">HEX</div>
                          <div className="text-base font-bold text-emerald-400">{bcdHexChar}</div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Authentic Physical DIP-14 / DIP-16 Package Layout for IC Blocks */}
                  {node.kind === 'ic' && dipRows && def ? (
                    <div className="relative flex items-stretch px-1 py-1.5">
                      {/* Left DIP Pin Column: Pin 1 .. 7 (DIP-14) or Pin 1 .. 8 (DIP-16) */}
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5 pr-1">
                        {dipRows.map((row) => renderDipSlot(row.left))}
                      </div>

                      {/* Physical IC Epoxy Center Spine with Top Orientation Notch & Pin-1 Dot */}
                      <div className="relative flex w-8 shrink-0 flex-col items-center justify-center rounded-sm border border-slate-800 bg-[#080d16]">
                        {/* Semicircular DIP Notch at Top */}
                        <div
                          aria-hidden="true"
                          className="absolute -top-px left-1/2 h-2.5 w-4 -translate-x-1/2 rounded-b-full border-x border-b border-slate-600 bg-[#111927]"
                        />
                        {/* Pin-1 Registration Dot */}
                        <div
                          title="Pin 1 orientation marker"
                          className="absolute top-2.5 left-1.5 h-1.5 w-1.5 rounded-full bg-slate-500"
                        />
                        <span className="-rotate-90 whitespace-nowrap font-mono text-[10px] font-bold tracking-widest text-slate-500 select-none">
                          {def.code}
                        </span>
                      </div>

                      {/* Right DIP Pin Column: Pin 14 .. 8 (DIP-14) or Pin 16 .. 9 (DIP-16) */}
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5 pl-1">
                        {dipRows.map((row) => renderDipSlot(row.right))}
                      </div>
                    </div>
                  ) : (
                    /* Non-IC Block Ports Grid (Left = Inputs, Right = Outputs) */
                    <div className="flex flex-col gap-1 px-2 py-2">
                      {Array.from({ length: maxRows }, (_, ri) => {
                        const inp = inputs[ri];
                        const out = outputs[ri];
                        const inSig = inp ? getPortSignal(node.id, inp.id) : null;
                        const outSig = out ? getPortSignal(node.id, out.id) : null;
                        return (
                          <div key={ri} className="flex min-h-[20px] items-center justify-between gap-4">
                            {/* Left Input Port */}
                            <div className="flex items-center gap-1.5">
                              {inp && (
                                <>
                                  {renderPortDot(inp.id, 'in', 'left', inp.role, inp.pinNumber, inp.label)}
                                  <span className="font-mono text-[10px] font-semibold text-slate-200">
                                    {inp.label}
                                  </span>
                                  {inp.sublabel && (
                                    <span className="font-mono text-[9px] text-slate-500">
                                      {inp.sublabel}
                                    </span>
                                  )}
                                  {showOutputs && inSig !== null && (
                                    <span
                                      className={`font-mono text-[9px] font-bold tabular-nums ${
                                        inSig ? 'text-red-400' : 'text-sky-400'
                                      }`}
                                    >
                                      {inSig}
                                    </span>
                                  )}
                                </>
                              )}
                            </div>

                            {/* Right Output Port */}
                            <div className="flex items-center gap-1.5">
                              {out && (
                                <>
                                  {showOutputs && outSig !== null && (
                                    <span
                                      className={`font-mono text-[9px] font-bold tabular-nums ${
                                        outSig ? 'text-red-400' : 'text-sky-400'
                                      }`}
                                    >
                                      {outSig}
                                    </span>
                                  )}
                                  {out.sublabel && (
                                    <span className="font-mono text-[9px] text-slate-500">
                                      {out.sublabel}
                                    </span>
                                  )}
                                  <span className="font-mono text-[10px] font-semibold text-slate-200">
                                    {out.label}
                                  </span>
                                  {renderPortDot(out.id, 'out', 'right', out.role, out.pinNumber, out.label)}
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Standard Bottom-Left Viewport Zoom HUD */}
          <div
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-3 left-3 z-40 flex items-center rounded-md border border-slate-700/90 bg-[#0d1420]/95 shadow-lg backdrop-blur-sm"
          >
            <button
              type="button"
              onClick={() => zoomAt(-0.15)}
              title="Zoom out"
              aria-label="Zoom out"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-l-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={fitView}
              title="Reset & fit flow diagram"
              className="flex h-8 min-w-[48px] cursor-pointer items-center justify-center border-x border-slate-800 px-1.5 font-mono text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-800 hover:text-white"
            >
              {Math.round(viewport.zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => zoomAt(0.15)}
              title="Zoom in"
              aria-label="Zoom in"
              className="flex h-8 w-8 cursor-pointer items-center justify-center text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={fitView}
              title="Fit flow diagram to screen"
              aria-label="Fit to screen"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-r-md border-l border-slate-800 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Bottom Status Bar */}
        <div className="flex shrink-0 items-center justify-between gap-4 border-t border-slate-800 bg-[#0c1320] px-3.5 py-1.5">
          <span className="truncate font-mono text-[11px] text-sky-200">{statusMsg}</span>
          <span className="hidden shrink-0 font-mono text-[10px] text-slate-400 lg:inline">
            Drag wire ends to rewire · Double-click wire to delete · Drop on occupied input to replace · Right-click for options
          </span>
        </div>
      </div>

      {/* Right-Click Pipe Context Menu */}
      {ctxEdge && (
        <div
          style={{ left: ctxEdge.x + 2, top: ctxEdge.y + 2 }}
          className="fixed z-50 min-w-[196px] rounded-md border border-slate-700 bg-[#0f172a] py-1 shadow-xl"
        >
          <button
            type="button"
            onClick={() => startRewireEdge(ctxEdge.edgeId, 'from', undefined, true)}
            className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-1.5 text-left text-xs font-medium text-sky-300 hover:bg-sky-500/15"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Rewire source (From end)
          </button>
          <button
            type="button"
            onClick={() => startRewireEdge(ctxEdge.edgeId, 'to', undefined, true)}
            className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-1.5 text-left text-xs font-medium text-emerald-300 hover:bg-emerald-500/15"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Rewire target (To end)
          </button>
          <button
            type="button"
            onClick={() => startReplaceEdge(ctxEdge.edgeId)}
            className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-1.5 text-left text-xs font-medium text-amber-300 hover:bg-amber-500/15"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Replace connection
          </button>
          <div className="my-1 border-t border-slate-800 px-3.5 py-1.5">
            <div className="mb-1 font-mono text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
              Pipe Color
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {WIRE_COLORS.slice(0, 8).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => recolorEdge(ctxEdge.edgeId, c)}
                  style={{ backgroundColor: c }}
                  aria-label={`Set pipe color ${c}`}
                  className="h-4 w-4 cursor-pointer rounded-full border border-white/50 transition-transform hover:scale-125"
                />
              ))}
            </div>
          </div>
          <div className="my-1 border-t border-slate-800" />
          <button
            type="button"
            onClick={() => deleteEdge(ctxEdge.edgeId, 'remove signal pipe')}
            className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-1.5 text-left text-xs font-medium text-red-400 hover:bg-red-500/15"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete pipe
          </button>
        </div>
      )}
    </div>
  );
};
