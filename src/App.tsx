import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Cable,
  Cpu,
  Download,
  GitBranch,
  Maximize2,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Scissors,
  ShieldCheck,
  Square,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { IC_CATEGORIES, IC_DEFS } from './data/icLibrary';
import { LAB_EXPERIMENTS, WIRE_COLORS } from './data/experiments';
import {
  MountedIc,
  N_CLK,
  N_IN,
  N_OUT,
  N_TP,
  PatchWire,
  RAIL_SOCKETS,
  SeqEntry,
  TP_HOLES,
  describeSocket,
  icPinId,
  parseIcPinId,
  runSimulation,
} from './engine/simulator';
import { CompiledCircuit, FLOW_PRESETS } from './engine/flowCompiler';
import { FlowEdge, FlowNode } from './types/flow';
import { PatchSocket, SocketHandlers } from './components/PatchSocket';
import { SevenSegmentPanel } from './components/SevenSegmentUnit';
import { IcSocketCard } from './components/IcSocketCard';
import {
  HoveredConnectionInfo,
  HoveredEndpointInfo,
  PinDiagramPanel,
} from './components/PinDiagramPanel';
import { FlowDesigner } from './components/FlowDesigner';
import { downloadLabSheet } from './utils/exportLabSheet';

interface WireCurve {
  wireId: string;
  a: { x: number; y: number };
  b: { x: number; y: number };
  cp1x: number;
  cp1y: number;
  cp2x: number;
  cp2y: number;
}

interface DragWireState {
  from: string;
  mx: number;
  my: number;
  startX: number;
  startY: number;
  clickMode: boolean;
  rewireWireId?: string;
  rewireFixedEnd?: 'from' | 'to';
  rewireColor?: string;
  replaceWireId?: string;
}

interface UndoEntry {
  desc: string;
  ics: MountedIc[];
  wires: PatchWire[];
}

interface ProbeTipState {
  pid: string;
  x: number;
  y: number;
}

const CLK_FREQS = [0.5, 1, 2, 4, 5, 10, 20];
const CLK_LABELS = ['CLK', '÷2', '÷4', '÷8'];

export default function App() {
  // Workspace mode: start on Fusion-style Flow Designer so user can design first, then Quick Implement
  const [workspaceMode, setWorkspaceMode] = useState<'flow' | 'trainer'>('flow');
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>(() => FLOW_PRESETS[0].nodes);
  const [flowEdges, setFlowEdges] = useState<FlowEdge[]>(() => FLOW_PRESETS[0].edges);
  const [flowUndoStack, setFlowUndoStack] = useState<
    { desc: string; nodes: FlowNode[]; edges: FlowEdge[] }[]
  >([]);
  const [flowShowOutputs, setFlowShowOutputs] = useState(true);
  const [selectedFlowPresetId, setSelectedFlowPresetId] = useState<string>(FLOW_PRESETS[0].id);
  const nextFlowIcSeqRef = useRef(1);

  // Initial Full Adder lab setup on the physical Trainer Kit
  const initialExp = useMemo(() => LAB_EXPERIMENTS[1].build(), []);

  const [powered, setPowered] = useState(true);
  const [strictPower, setStrictPower] = useState(false);
  const [ics, setIcs] = useState<MountedIc[]>(initialExp.ics);
  const [wires, setWires] = useState<PatchWire[]>(initialExp.wires);
  const [inStates, setInStates] = useState<number[]>(initialExp.inStates);
  const [segCommonAnode, setSegCommonAnode] = useState(initialExp.segCommonAnode);

  const [selectedIcCode, setSelectedIcCode] = useState('7486');
  const [selectedExpId, setSelectedExpId] = useState('full_adder');
  const [activeExpTitle, setActiveExpTitle] = useState(LAB_EXPERIMENTS[1].label);

  const [selectedIcId, setSelectedIcId] = useState<number | null>(1);
  const [focusedPin, setFocusedPin] = useState<number | null>(null);
  const [pinPanelOpen, setPinPanelOpen] = useState(true);

  const [trimMode, setTrimMode] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [statusMsg, setStatusMsg] = useState(
    'Design your circuit flow with IC blocks, preview live outputs, or click Quick Implement to wire the Trainer Kit.'
  );

  // Clock & Mono-shot Pulser state
  const [clkStates, setClkStates] = useState<number[]>(Array(N_CLK).fill(0));
  const [clkRunning, setClkRunning] = useState(false);
  const [clkFreqIdx, setClkFreqIdx] = useState(1); // 1 Hz default
  const [monoPosState, setMonoPosState] = useState(0);
  const [monoNegState, setMonoNegState] = useState(1);

  // Atomic Viewport Pan & Zoom state (prevents stale zoom/pan drift)
  const [viewport, setViewport] = useState({ zoom: 0.92, x: 16, y: 12 });
  const zoom = viewport.zoom;
  const pan = { x: viewport.x, y: viewport.y };
  const [isPanning, setIsPanning] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, startClientX: 0, startClientY: 0 });
  const panMovedRef = useRef(false);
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

  // Wiring interaction state
  const [dragWire, setDragWire] = useState<DragWireState | null>(null);
  const [hoverWireId, setHoverWireId] = useState<string | null>(null);
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);
  const [selectedWireToolbarPos, setSelectedWireToolbarPos] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [replacingWireId, setReplacingWireId] = useState<string | null>(null);
  const [flowHoveredConn, setFlowHoveredConn] = useState<HoveredConnectionInfo | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ wireId: string; x: number; y: number } | null>(null);
  const [probeTip, setProbeTip] = useState<ProbeTipState | null>(null);

  const pendingTrainerWireGrabRef = useRef<{
    wireId: string;
    end: 'from' | 'to';
    startX: number;
    startY: number;
  } | null>(null);
  const trainerWireGrabJustEndedRef = useRef(false);

  // Refs for mutable sequential engine state, IDs, and canvas geometry
  const seqStateRef = useRef<Record<string, SeqEntry>>({});
  const nextIcIdRef = useRef(4);
  const nextWireIdRef = useRef(200);
  const colorIdxRef = useRef(0);
  const clkPhaseRef = useRef(0);
  const clkStateRef = useRef<number[]>(Array(N_CLK).fill(0));

  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chassisRef = useRef<HTMLDivElement>(null);
  const wireCurvesRef = useRef<WireCurve[]>([]);

  // ── Simulation ─────────────────────────────────────────────────────────────
  const sim = useMemo(
    () =>
      runSimulation(
        {
          powered,
          strictPower,
          ics,
          wires,
          inStates,
          clkStates,
          monoPosState,
          monoNegState,
        },
        seqStateRef.current
      ),
    [powered, strictPower, ics, wires, inStates, clkStates, monoPosState, monoNegState]
  );

  // Wire count lookup map for every socket
  const wireCountMap = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const w of wires) {
      counts[w.from] = (counts[w.from] || 0) + 1;
      counts[w.to] = (counts[w.to] || 0) + 1;
    }
    return counts;
  }, [wires]);

  // ── Auto Clock Divider Interval ────────────────────────────────────────────
  useEffect(() => {
    if (!clkRunning) return;
    const hz = CLK_FREQS[clkFreqIdx] ?? 1;
    const halfPeriodMs = Math.max(25, Math.round(500 / hz));
    const timer = window.setInterval(() => {
      clkPhaseRef.current = clkPhaseRef.current ? 0 : 1;
      const next = [...clkStateRef.current];
      next[0] = clkPhaseRef.current;
      if (clkPhaseRef.current === 0) {
        next[1] = next[1] ? 0 : 1;
        if (next[1] === 0) {
          next[2] = next[2] ? 0 : 1;
          if (next[2] === 0) {
            next[3] = next[3] ? 0 : 1;
          }
        }
      }
      clkStateRef.current = next;
      setClkStates(next);
    }, halfPeriodMs);
    return () => window.clearInterval(timer);
  }, [clkRunning, clkFreqIdx]);

  const toggleClock = () => {
    setClkRunning((prev) => {
      const next = !prev;
      if (!next) {
        clkPhaseRef.current = 0;
        const zeroed = Array(N_CLK).fill(0);
        clkStateRef.current = zeroed;
        setClkStates(zeroed);
      }
      return next;
    });
  };

  // ── Fit View, Clamping & Focal-Point Zoom ──────────────────────────────────
  const clampViewport = useCallback((nextZoom: number, nextX: number, nextY: number) => {
    const z = Math.max(0.35, Math.min(2.4, Math.round(nextZoom * 1000) / 1000));
    const wrap = canvasWrapRef.current;
    const ch = chassisRef.current;
    if (!wrap || !ch) return { zoom: z, x: nextX, y: nextY };
    const wr = wrap.getBoundingClientRect();
    const bw = (ch.offsetWidth || 1160) * z;
    const bh = (ch.offsetHeight || 740) * z;
    const keepVisible = 140;
    const minX = keepVisible - bw;
    const maxX = wr.width - keepVisible;
    const minY = keepVisible - bh;
    const maxY = wr.height - keepVisible;
    return {
      zoom: z,
      x: Math.max(minX, Math.min(maxX, nextX)),
      y: Math.max(minY, Math.min(maxY, nextY)),
    };
  }, []);

  const zoomAt = useCallback(
    (deltaOrNext: number, anchor?: { x: number; y: number }, isFactor = false) => {
      const wrap = canvasWrapRef.current;
      if (!wrap) return;
      const wr = wrap.getBoundingClientRect();
      const ax = anchor ? anchor.x : wr.width / 2;
      const ay = anchor ? anchor.y : wr.height / 2;

      setProbeTip(null);
      setCtxMenu(null);
      setViewport((prev) => {
        const rawNext = isFactor ? prev.zoom * deltaOrNext : prev.zoom + deltaOrNext;
        const nextZ = Math.max(0.35, Math.min(2.4, Math.round(rawNext * 1000) / 1000));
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
    const wrap = canvasWrapRef.current;
    const ch = chassisRef.current;
    if (!wrap || !ch) return;
    const wr = wrap.getBoundingClientRect();
    const bw = ch.offsetWidth || 1160;
    const bh = ch.offsetHeight || 740;
    const padX = 28;
    const padY = 24;
    const s = Math.min((wr.width - padX) / bw, (wr.height - padY) / bh, 1.05);
    const clamped = Math.max(0.35, Math.round(s * 100) / 100);
    setViewport({
      zoom: clamped,
      x: Math.round((wr.width - bw * clamped) / 2),
      y: Math.round((wr.height - bh * clamped) / 2),
    });
  }, []);

  useEffect(() => {
    if (workspaceMode !== 'trainer') return;
    const t = window.setTimeout(fitView, 60);
    return () => window.clearTimeout(t);
  }, [fitView, pinPanelOpen, workspaceMode]);

  // ── Canvas Wire Rendering ──────────────────────────────────────────────────
  const redrawWires = useCallback(() => {
    const wrap = canvasWrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const wr = wrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(wr.width * dpr);
    const targetH = Math.round(wr.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${wr.width}px`;
      canvas.style.height = `${wr.height}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, wr.width, wr.height);

    const curves: WireCurve[] = [];

    const getCenter = (pid: string) => {
      const el = wrap.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
      if (!el) return null;
      const er = el.getBoundingClientRect();
      return {
        x: er.left - wr.left + er.width / 2,
        y: er.top - wr.top + er.height / 2,
      };
    };

    const zScale = Math.max(0.55, Math.min(1.85, zoom));

    for (const w of wires) {
      const a = getCenter(w.from);
      const b = getCenter(w.to);
      if (!a || !b) continue;

      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      const sag = Math.min(54 * zScale, 15 * zScale + dx * 0.08 + dy * 0.05);
      const cp1x = a.x + (b.x - a.x) * 0.25;
      const cp1y = a.y + sag;
      const cp2x = b.x - (b.x - a.x) * 0.25;
      const cp2y = b.y + sag;

      const isHover = w.id === hoverWireId;
      const isSelected = w.id === selectedWireId;
      const isBeingRewired = dragWire?.rewireWireId === w.id;
      const isBeingReplaced = replacingWireId === w.id;
      const isEmphasized = isHover || isSelected || isBeingReplaced;

      // Shadow / Selection Glow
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
        curves.push({ wireId: w.id, a, b, cp1x, cp1y, cp2x, cp2y });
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
      } else {
        ctx.strokeStyle = 'rgba(0,0,0,0.52)';
        ctx.lineWidth = (isHover || trimMode ? 5 : 4) * zScale;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y + 2 * zScale);
        ctx.bezierCurveTo(cp1x, cp1y + 2 * zScale, cp2x, cp2y + 2 * zScale, b.x, b.y + 2 * zScale);
        ctx.stroke();
      }

      // Insulated wire jacket
      ctx.strokeStyle = isBeingReplaced
        ? '#fbbf24'
        : isSelected
          ? '#e0f2fe'
          : isHover
            ? '#ffffff'
            : w.color;
      ctx.lineWidth = (isEmphasized ? 3.5 : 2.5) * zScale;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, b.x, b.y);
      ctx.stroke();

      // Plug terminals (and glowing grab handles on selected wire)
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
      } else {
        ctx.fillStyle = isBeingReplaced ? '#f59e0b' : isHover ? '#ffffff' : w.color;
        const plugR = (isEmphasized ? 3.8 : 3.2) * zScale;
        ctx.beginPath();
        ctx.arc(a.x, a.y, plugR, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(b.x, b.y, plugR, 0, Math.PI * 2);
        ctx.fill();
      }

      curves.push({ wireId: w.id, a, b, cp1x, cp1y, cp2x, cp2y });
    }

    wireCurvesRef.current = curves;

    if (selectedWireId) {
      const selCurve = curves.find((c) => c.wireId === selectedWireId);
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
        const clampedX = Math.max(150, Math.min(wr.width - 150, midX));
        const clampedY = Math.max(46, Math.min(wr.height - 62, midY - 26));
        setSelectedWireToolbarPos((prev) =>
          prev && Math.abs(prev.x - clampedX) < 1 && Math.abs(prev.y - clampedY) < 1
            ? prev
            : { x: clampedX, y: clampedY }
        );
      } else {
        setSelectedWireToolbarPos(null);
      }
    } else {
      setSelectedWireToolbarPos((prev) => (prev === null ? null : null));
    }

    if (dragWire) {
      const a = getCenter(dragWire.from);
      if (a) {
        ctx.strokeStyle = dragWire.replaceWireId
          ? '#f59e0b'
          : dragWire.rewireColor ?? '#38bdf8';
        ctx.lineWidth = 2.6 * zScale;
        ctx.setLineDash([6 * zScale, 4 * zScale]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(dragWire.mx, dragWire.my);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }, [wires, hoverWireId, selectedWireId, replacingWireId, trimMode, dragWire, zoom]);

  // Synchronous layout redraw prevents 1-frame wire lag during zoom & pan
  useLayoutEffect(() => {
    if (workspaceMode !== 'trainer') return;
    redrawWires();
  }, [redrawWires, viewport, ics, pinPanelOpen, workspaceMode]);

  useEffect(() => {
    if (workspaceMode !== 'trainer') return;
    const wrap = canvasWrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => redrawWires());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [redrawWires, workspaceMode]);

  const hitTestWireDetailed = useCallback(
    (mx: number, my: number): { wireId: string; t: number; distToA: number; distToB: number } | null => {
      const curves = wireCurvesRef.current;
      const hitRadius = Math.max(8, Math.min(14, 9 * zoom));
      for (let idx = curves.length - 1; idx >= 0; idx--) {
        const { wireId, a, b, cp1x, cp1y, cp2x, cp2y } = curves[idx];
        let bestDist = Infinity;
        let bestT = 0.5;
        for (let t = 0; t <= 1; t += 0.03) {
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
        if (bestDist < hitRadius) {
          return {
            wireId,
            t: bestT,
            distToA: Math.hypot(a.x - mx, a.y - my),
            distToB: Math.hypot(b.x - mx, b.y - my),
          };
        }
      }
      return null;
    },
    [zoom]
  );

  const hitTestWire = useCallback(
    (mx: number, my: number): string | null => hitTestWireDetailed(mx, my)?.wireId ?? null,
    [hitTestWireDetailed]
  );

  // ── Undo Helper ────────────────────────────────────────────────────────────
  const pushUndo = useCallback(
    (desc: string) => {
      setUndoStack((prev) => [...prev.slice(-39), { desc, ics, wires }]);
    },
    [ics, wires]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setIcs(last.ics);
      setWires(last.wires);
      setStatusMsg(`Undid: ${last.desc}`);
      return prev.slice(0, -1);
    });
  }, []);

  const pushFlowUndo = useCallback(
    (desc: string) => {
      setFlowUndoStack((prev) => [
        ...prev.slice(-39),
        {
          desc,
          nodes: flowNodes.map((n) => ({ ...n })),
          edges: flowEdges.map((e) => ({ ...e })),
        },
      ]);
    },
    [flowNodes, flowEdges]
  );

  const handleFlowUndo = useCallback(() => {
    setFlowUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setFlowNodes(last.nodes);
      setFlowEdges(last.edges);
      setFlowHoveredConn(null);
      setStatusMsg(`Undid: ${last.desc}`);
      return prev.slice(0, -1);
    });
  }, []);

  // ── Circuit Mutations: Connect, Rewire, Replace, Delete, Recolor ───────────
  const deleteWire = useCallback(
    (wireId: string, reason = 'delete wire') => {
      pushUndo(reason);
      setWires((prev) => prev.filter((w) => w.id !== wireId));
      setCtxMenu((cur) => (cur?.wireId === wireId ? null : cur));
      setHoverWireId((cur) => (cur === wireId ? null : cur));
      setSelectedWireId((cur) => (cur === wireId ? null : cur));
      setReplacingWireId((cur) => (cur === wireId ? null : cur));
      setStatusMsg('Patch wire removed.');
    },
    [pushUndo]
  );

  const recolorWire = useCallback(
    (wireId: string, explicitColor?: string) => {
      const target = wires.find((w) => w.id === wireId);
      if (!target) return;
      const curIdx = WIRE_COLORS.indexOf(target.color);
      const nextColor = explicitColor ?? WIRE_COLORS[(curIdx + 1) % WIRE_COLORS.length];
      pushUndo('change wire color');
      setWires((prev) =>
        prev.map((w) => (w.id === wireId ? { ...w, color: nextColor } : w))
      );
      setCtxMenu(null);
      setStatusMsg('Updated patch cord color.');
    },
    [wires, pushUndo]
  );

  const startRewireWire = useCallback(
    (
      wireId: string,
      endToMove: 'from' | 'to',
      pointer?: { mx: number; my: number; clientX: number; clientY: number },
      clickMode = true
    ) => {
      const wire = wires.find((w) => w.id === wireId);
      const wrap = canvasWrapRef.current;
      if (!wire || !wrap) return;
      const fixedEnd: 'from' | 'to' = endToMove === 'to' ? 'from' : 'to';
      const fixedPid = fixedEnd === 'from' ? wire.from : wire.to;
      const movedPid = endToMove === 'to' ? wire.to : wire.from;

      const wr = wrap.getBoundingClientRect();
      let mx = pointer?.mx ?? wr.width / 2;
      let my = pointer?.my ?? wr.height / 2;
      if (!pointer) {
        const el = wrap.querySelector(`[data-pid="${CSS.escape(movedPid)}"]`);
        if (el) {
          const er = el.getBoundingClientRect();
          mx = er.left - wr.left + er.width / 2;
          my = er.top - wr.top + er.height / 2;
        }
      }

      setCtxMenu(null);
      setReplacingWireId(null);
      setTrimMode(false);
      setSelectedWireId(wireId);
      setDragWire({
        from: fixedPid,
        mx,
        my,
        startX: pointer?.clientX ?? wr.left + mx,
        startY: pointer?.clientY ?? wr.top + my,
        clickMode,
        rewireWireId: wire.id,
        rewireFixedEnd: fixedEnd,
        rewireColor: wire.color,
      });
      setStatusMsg(
        `Rewiring ${describeSocket(movedPid, ics)} (anchored at ${describeSocket(fixedPid, ics)}) — ${
          clickMode ? 'click' : 'drop on'
        } a new socket (Esc to cancel)`
      );
    },
    [wires, ics]
  );

  const startReplaceWire = useCallback(
    (wireId: string) => {
      setCtxMenu(null);
      setDragWire(null);
      setTrimMode(false);
      setSelectedWireId(wireId);
      setReplacingWireId(wireId);
      setStatusMsg(
        'Replace mode active — click or drag between two new sockets to replace the amber patch cord (Esc to cancel).'
      );
    },
    []
  );

  const completeWire = useCallback(
    (
      fromPid: string,
      toPid: string,
      opts?: {
        rewireWireId?: string;
        rewireFixedEnd?: 'from' | 'to';
        rewireColor?: string;
        replaceWireId?: string;
      }
    ) => {
      setDragWire(null);
      const ignoreId = opts?.rewireWireId ?? opts?.replaceWireId;
      const exists = wires.some(
        (w) =>
          w.id !== ignoreId &&
          ((w.from === fromPid && w.to === toPid) || (w.from === toPid && w.to === fromPid))
      );
      if (exists) {
        setStatusMsg('Patch cord already exists between these two sockets.');
        return;
      }

      if (opts?.rewireWireId) {
        const rewireId = opts.rewireWireId;
        const newFrom = opts.rewireFixedEnd === 'from' ? fromPid : toPid;
        const newTo = opts.rewireFixedEnd === 'from' ? toPid : fromPid;
        pushUndo(`rewire ${describeSocket(newFrom, ics)} → ${describeSocket(newTo, ics)}`);
        setWires((prev) =>
          prev.map((w) => (w.id === rewireId ? { ...w, from: newFrom, to: newTo } : w))
        );
        setSelectedWireId(rewireId);
        setStatusMsg(
          `Rewired patch cord to ${describeSocket(newFrom, ics)} ↔ ${describeSocket(newTo, ics)}`
        );
        return;
      }

      if (opts?.replaceWireId) {
        const repId = opts.replaceWireId;
        const oldWire = wires.find((w) => w.id === repId);
        pushUndo(`replace wire with ${describeSocket(fromPid, ics)} → ${describeSocket(toPid, ics)}`);
        const newWire: PatchWire = {
          id: `w_${nextWireIdRef.current++}`,
          from: fromPid,
          to: toPid,
          color: oldWire?.color ?? WIRE_COLORS[colorIdxRef.current++ % WIRE_COLORS.length],
        };
        setWires((prev) => [...prev.filter((w) => w.id !== repId), newWire]);
        setReplacingWireId(null);
        setSelectedWireId(newWire.id);
        setStatusMsg(
          `Replaced patch cord with ${describeSocket(fromPid, ics)} ↔ ${describeSocket(toPid, ics)}`
        );
        return;
      }

      pushUndo(`wire ${describeSocket(fromPid, ics)} → ${describeSocket(toPid, ics)}`);
      const col = WIRE_COLORS[colorIdxRef.current++ % WIRE_COLORS.length];
      const newWire: PatchWire = {
        id: `w_${nextWireIdRef.current++}`,
        from: fromPid,
        to: toPid,
        color: col,
      };
      setWires((prev) => [...prev, newWire]);
      setStatusMsg(
        `Connected ${describeSocket(fromPid, ics)} ↔ ${describeSocket(toPid, ics)}`
      );
    },
    [wires, ics, pushUndo]
  );

  const handleMountIc = () => {
    const def = IC_DEFS[selectedIcCode];
    if (!def) return;
    if (workspaceMode === 'flow') {
      pushFlowUndo(`add ${def.name}`);
      const seq = nextFlowIcSeqRef.current++;
      const jitter = ((flowNodes.length * 26) % 120) - 40;
      const newFlowIc: FlowNode = {
        id: `fic_${seq}`,
        kind: 'ic',
        x: 340 + jitter,
        y: 120 + jitter,
        title: `${def.code} ${def.name.split(' ')[1] ?? ''}`.trim(),
        icType: selectedIcCode,
      };
      setFlowNodes((prev) => [...prev, newFlowIc]);
      setSelectedIcId(null);
      setFocusedPin(null);
      setStatusMsg(`Added ${def.full} block to Flow Designer.`);
      return;
    }
    pushUndo(`mount ${def.name}`);
    const newId = nextIcIdRef.current++;
    const newIc: MountedIc = { id: newId, type: selectedIcCode };
    setIcs((prev) => [...prev, newIc]);
    setSelectedIcId(newId);
    setFocusedPin(null);
    setStatusMsg(`Mounted IC #${newId}: ${def.full}`);
  };

  const handleLoadFlowPreset = (presetId: string) => {
    setSelectedFlowPresetId(presetId);
    const preset = FLOW_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    pushFlowUndo(`load ${preset.label}`);
    setFlowNodes(preset.nodes.map((n) => ({ ...n })));
    setFlowEdges(preset.edges.map((e) => ({ ...e })));
    setActiveExpTitle(preset.label);
    setStatusMsg(preset.description);
    const firstIc = preset.nodes.find((n) => n.kind === 'ic' && n.icType);
    if (firstIc?.icType) {
      setSelectedIcCode(firstIc.icType);
      setSelectedIcId(null);
      setFocusedPin(null);
    }
    if (preset.autoStartClock) {
      setClkRunning(true);
    } else if (clkRunning) {
      toggleClock();
    }
  };

  const handleQuickImplement = useCallback(
    (compiled: CompiledCircuit, autoStartClock: boolean) => {
      pushUndo('quick implement from flow designer');
      seqStateRef.current = {};
      const maxId = compiled.ics.reduce((m, c) => Math.max(m, c.id), 0);
      nextIcIdRef.current = maxId + 1;
      setIcs(compiled.ics);
      setWires(compiled.wires);
      setInStates(compiled.inStates);
      setSegCommonAnode(true);
      setPowered(true);
      setSelectedIcId(compiled.ics[0]?.id ?? null);
      setFocusedPin(null);
      setWorkspaceMode('trainer');
      if (autoStartClock && !clkRunning) {
        setClkRunning(true);
      }
      setStatusMsg(
        `Quick Implemented ${compiled.ics.length} ICs & ${compiled.wires.length} patch cords onto Trainer Kit (+5V Power ON).`
      );
      window.setTimeout(fitView, 80);
    },
    [pushUndo, clkRunning, fitView]
  );

  const handleFlowHoverConnection = useCallback((conn: HoveredConnectionInfo | null) => {
    setFlowHoveredConn(conn);
    if (conn?.isSelected) setPinPanelOpen(true);
  }, []);

  const handleRemoveIc = useCallback(
    (id: number) => {
      const target = ics.find((x) => x.id === id);
      if (!target) return;
      pushUndo(`unmount IC #${id}`);
      setIcs((prev) => prev.filter((x) => x.id !== id));
      setWires((prev) =>
        prev.filter((w) => !w.from.startsWith(`IC_${id}_`) && !w.to.startsWith(`IC_${id}_`))
      );
      Object.keys(seqStateRef.current)
        .filter((k) => k.startsWith(`${id}_`))
        .forEach((k) => delete seqStateRef.current[k]);
      setSelectedIcId((cur) => (cur === id ? null : cur));
      setStatusMsg(`Unmounted IC #${id} (${target.type})`);
    },
    [ics, pushUndo]
  );

  const handleAutoWirePower = useCallback(
    (id: number) => {
      const target = ics.find((x) => x.id === id);
      if (!target) return;
      const def = IC_DEFS[target.type];
      if (!def) return;
      const vp = icPinId(id, def.vcc);
      const gp = icPinId(id, def.gnd);
      const toAdd: PatchWire[] = [];
      if (!wires.some((w) => w.from === vp || w.to === vp)) {
        toAdd.push({
          id: `w_${nextWireIdRef.current++}`,
          from: vp,
          to: 'VCC_0',
          color: '#ef4444',
        });
      }
      if (!wires.some((w) => w.from === gp || w.to === gp)) {
        toAdd.push({
          id: `w_${nextWireIdRef.current++}`,
          from: gp,
          to: 'GND_0',
          color: '#94a3b8',
        });
      }
      if (toAdd.length === 0) {
        setStatusMsg(`IC #${id} VCC (Pin ${def.vcc}) & GND (Pin ${def.gnd}) are already wired.`);
        return;
      }
      pushUndo(`auto-wire power for IC #${id}`);
      setWires((prev) => [...prev, ...toAdd]);
      setStatusMsg(
        `Wired IC #${id} Pin ${def.vcc} → +5V VCC and Pin ${def.gnd} → 0V GND`
      );
    },
    [ics, wires, pushUndo]
  );

  const handleClearWires = () => {
    if (wires.length === 0) return;
    pushUndo('clear all wires');
    setWires([]);
    setStatusMsg('Cleared all patch wires.');
  };

  const handleResetKit = () => {
    if (clkRunning) toggleClock();
    if (wires.length > 0 || ics.length > 0) pushUndo('reset trainer kit');
    setIcs([]);
    setWires([]);
    setInStates(Array(N_IN).fill(0));
    seqStateRef.current = {};
    setSelectedIcId(null);
    setFocusedPin(null);
    setActiveExpTitle('Custom Circuit');
    setSelectedExpId('');
    setStatusMsg('Trainer kit cleared. Mount any 74xx IC or load a lab experiment.');
  };

  const handleLoadExperiment = (expId: string) => {
    setSelectedExpId(expId);
    const exp = LAB_EXPERIMENTS.find((e) => e.id === expId);
    if (!exp) return;
    pushUndo(`load ${exp.label}`);
    seqStateRef.current = {};
    const built = exp.build();
    const maxId = built.ics.reduce((m, c) => Math.max(m, c.id), 0);
    nextIcIdRef.current = maxId + 1;
    setIcs(built.ics);
    setWires(built.wires);
    setInStates(built.inStates);
    setSegCommonAnode(built.segCommonAnode);
    setPowered(true);
    setSelectedIcId(built.ics[0]?.id ?? null);
    setFocusedPin(null);
    setActiveExpTitle(exp.label);
    setStatusMsg(exp.instruction);

    if (exp.autoStartClock) {
      setClkRunning(true);
    } else if (clkRunning) {
      toggleClock();
    }
    window.setTimeout(fitView, 60);
  };

  // ── Pin Socket Interaction Handlers ────────────────────────────────────────
  const socketHandlers: SocketHandlers = useMemo(
    () => ({
      onPinMouseDown: (pid, e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.button !== 0 || isPanning || trimMode) return;

        if (dragWire && dragWire.clickMode && dragWire.from !== pid) {
          completeWire(dragWire.from, pid, {
            rewireWireId: dragWire.rewireWireId,
            rewireFixedEnd: dragWire.rewireFixedEnd,
            rewireColor: dragWire.rewireColor,
            replaceWireId: dragWire.replaceWireId,
          });
          return;
        }
        if (dragWire && dragWire.clickMode && dragWire.from === pid) {
          setDragWire(null);
          setStatusMsg('Wiring cancelled.');
          return;
        }

        const wrap = canvasWrapRef.current;
        if (!wrap) return;
        const wr = wrap.getBoundingClientRect();
        setDragWire({
          from: pid,
          mx: e.clientX - wr.left,
          my: e.clientY - wr.top,
          startX: e.clientX,
          startY: e.clientY,
          clickMode: false,
          replaceWireId: replacingWireId ?? undefined,
        });
        setStatusMsg(
          `Patching from ${describeSocket(pid, ics)} — click or release on target socket (Esc to cancel)`
        );
      },
      onPinMouseUp: (pid, e) => {
        if (!dragWire) return;
        e.stopPropagation();
        const moved = Math.hypot(e.clientX - dragWire.startX, e.clientY - dragWire.startY);
        if (pid === dragWire.from && moved < 6) {
          setDragWire((cur) => (cur ? { ...cur, clickMode: true } : null));
          return;
        }
        if (pid !== dragWire.from) {
          completeWire(dragWire.from, pid, {
            rewireWireId: dragWire.rewireWireId,
            rewireFixedEnd: dragWire.rewireFixedEnd,
            rewireColor: dragWire.rewireColor,
            replaceWireId: dragWire.replaceWireId,
          });
        } else if (moved >= 6) {
          setDragWire(null);
        }
      },
      onPinEnter: (pid, e) => {
        setProbeTip({ pid, x: e.clientX, y: e.clientY });
        const parsed = parseIcPinId(pid);
        if (parsed) {
          setSelectedIcId(parsed.icId);
          setFocusedPin(parsed.pin);
        }
      },
      onPinMove: (pid, e) => {
        setProbeTip({ pid, x: e.clientX, y: e.clientY });
      },
      onPinLeave: () => {
        setProbeTip(null);
      },
    }),
    [isPanning, trimMode, dragWire, replacingWireId, completeWire, ics]
  );

  // Native non-passive wheel & touch pinch/pan listeners on canvas stage
  useEffect(() => {
    if (workspaceMode !== 'trainer') return;
    const wrap = canvasWrapRef.current;
    if (!wrap) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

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
        setProbeTip(null);
        setCtxMenu(null);
        setViewport((cur) => clampViewport(cur.zoom, cur.x - panDx, cur.y - panDy));
        return;
      }

      // Discrete mouse scroll wheel -> focal-point zoom
      const clampedDelta = Math.max(-140, Math.min(140, e.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0014);
      zoomAt(factor, { x: mx, y: my }, true);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const rect = wrap.getBoundingClientRect();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        const midX = (t1.clientX + t2.clientX) / 2 - rect.left;
        const midY = (t1.clientY + t2.clientY) / 2 - rect.top;
        setProbeTip(null);
        setCtxMenu(null);
        setViewport((cur) => {
          touchPinchRef.current = { dist: Math.max(1, dist), zoom: cur.zoom, x: cur.x, y: cur.y, midX, midY };
          return cur;
        });
        touchPanRef.current = null;
      } else if (e.touches.length === 1) {
        const target = e.target as HTMLElement;
        const interactive = target.closest('button, input, select, [data-pid]');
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
        const rect = wrap.getBoundingClientRect();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        const midX = (t1.clientX + t2.clientX) / 2 - rect.left;
        const midY = (t1.clientY + t2.clientY) / 2 - rect.top;
        const p = touchPinchRef.current;
        const nextZ = Math.max(0.35, Math.min(2.4, p.zoom * (dist / p.dist)));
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
      if (e.touches.length === 0 || e.touches.length === 1) {
        touchPanRef.current = null;
      }
    };

    const preventSafariGesture = (e: Event) => e.preventDefault();

    wrap.addEventListener('wheel', onWheel, { passive: false });
    wrap.addEventListener('touchstart', onTouchStart, { passive: false });
    wrap.addEventListener('touchmove', onTouchMove, { passive: false });
    wrap.addEventListener('touchend', onTouchEnd);
    wrap.addEventListener('touchcancel', onTouchEnd);
    wrap.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    wrap.addEventListener('gesturechange', preventSafariGesture, { passive: false });
    return () => {
      wrap.removeEventListener('wheel', onWheel);
      wrap.removeEventListener('touchstart', onTouchStart);
      wrap.removeEventListener('touchmove', onTouchMove);
      wrap.removeEventListener('touchend', onTouchEnd);
      wrap.removeEventListener('touchcancel', onTouchEnd);
      wrap.removeEventListener('gesturestart', preventSafariGesture);
      wrap.removeEventListener('gesturechange', preventSafariGesture);
    };
  }, [zoomAt, clampViewport, workspaceMode]);

  // Global mouse & keyboard listeners
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (isPanning) {
        if (
          Math.hypot(
            e.clientX - panStartRef.current.startClientX,
            e.clientY - panStartRef.current.startClientY
          ) > 4
        ) {
          panMovedRef.current = true;
        }
        setProbeTip(null);
        setViewport((cur) =>
          clampViewport(
            cur.zoom,
            e.clientX - panStartRef.current.x,
            e.clientY - panStartRef.current.y
          )
        );
        return;
      }
      const wrap = canvasWrapRef.current;
      if (!wrap) return;
      const wr = wrap.getBoundingClientRect();
      const mx = e.clientX - wr.left;
      const my = e.clientY - wr.top;

      // Direct grab-wire-end-to-rewire gesture on Trainer Kit
      if (pendingTrainerWireGrabRef.current) {
        const grab = pendingTrainerWireGrabRef.current;
        if (Math.hypot(e.clientX - grab.startX, e.clientY - grab.startY) > 6) {
          pendingTrainerWireGrabRef.current = null;
          trainerWireGrabJustEndedRef.current = true;
          startRewireWire(
            grab.wireId,
            grab.end,
            { mx, my, clientX: e.clientX, clientY: e.clientY },
            false
          );
          return;
        }
      }

      if (dragWire) {
        setDragWire((cur) => (cur ? { ...cur, mx, my } : null));
      } else {
        const hit = hitTestWire(mx, my);
        setHoverWireId((prev) => (prev === hit ? prev : hit));
      }
    };

    const onUp = (e: MouseEvent) => {
      if (pendingTrainerWireGrabRef.current) {
        pendingTrainerWireGrabRef.current = null;
      }
      if (isPanning) setIsPanning(false);
      if (dragWire && !dragWire.clickMode) {
        const moved = Math.hypot(e.clientX - dragWire.startX, e.clientY - dragWire.startY);
        if (moved >= 6) {
          if (dragWire.rewireWireId) {
            setStatusMsg('Rewire cancelled — original patch cord kept.');
          }
          setDragWire(null);
        } else {
          setDragWire((cur) => (cur ? { ...cur, clickMode: true } : null));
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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (workspaceMode === 'flow') {
          handleFlowUndo();
        } else {
          handleUndo();
        }
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        zoomAt(0.15);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        zoomAt(-0.15);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        fitView();
      }
      if (e.key === 'Escape') {
        setDragWire(null);
        setTrimMode(false);
        setCtxMenu(null);
        setReplacingWireId(null);
        setSelectedWireId(null);
      }
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !inInput &&
        workspaceMode === 'trainer' &&
        selectedWireId
      ) {
        e.preventDefault();
        deleteWire(selectedWireId, 'delete selected wire');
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
    isPanning,
    dragWire,
    hitTestWire,
    handleUndo,
    handleFlowUndo,
    clampViewport,
    zoomAt,
    fitView,
    workspaceMode,
    selectedWireId,
    startRewireWire,
    deleteWire,
  ]);

  const handleWorkspaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    setCtxMenu(null);
    if (trainerWireGrabJustEndedRef.current) {
      trainerWireGrabJustEndedRef.current = false;
      return;
    }
    if (panMovedRef.current) {
      panMovedRef.current = false;
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest('[data-wire-bar]')) return;

    const wrap = canvasWrapRef.current;
    if (!wrap) return;
    const wr = wrap.getBoundingClientRect();
    if (trimMode) {
      const hit = hitTestWire(e.clientX - wr.left, e.clientY - wr.top);
      if (hit) {
        deleteWire(hit, 'trim wire');
      }
      return;
    }
    if (dragWire && dragWire.clickMode && !target.dataset.pid) {
      const wasRewire = !!dragWire.rewireWireId;
      setDragWire(null);
      setStatusMsg(wasRewire ? 'Rewire cancelled — original patch cord kept.' : 'Wiring cancelled.');
      return;
    }
    if (!target.closest('button, input, select, [data-pid]')) {
      const hit = hitTestWire(e.clientX - wr.left, e.clientY - wr.top);
      if (hit) {
        setSelectedWireId(hit);
        setPinPanelOpen(true);
        setStatusMsg(
          'Selected patch cord — drag either end to rewire, double-click/Del to delete, or use floating actions.'
        );
      } else {
        setSelectedWireId(null);
        setReplacingWireId(null);
      }
    }
  };

  const handleWorkspaceContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const wrap = canvasWrapRef.current;
    if (!wrap) return;
    if (dragWire) {
      e.preventDefault();
      setDragWire(null);
      setStatusMsg('Wiring cancelled.');
      return;
    }
    const wr = wrap.getBoundingClientRect();
    const hit = hitTestWire(e.clientX - wr.left, e.clientY - wr.top);
    if (hit) {
      e.preventDefault();
      setSelectedWireId(hit);
      setCtxMenu({ wireId: hit, x: e.clientX, y: e.clientY });
    }
  };

  const selectedIcObj = useMemo(
    () => (selectedIcId != null ? ics.find((c) => c.id === selectedIcId) ?? null : null),
    [ics, selectedIcId]
  );

  // Probe tooltip details
  const probeDetails = useMemo(() => {
    if (!probeTip) return null;
    const pid = probeTip.pid;
    const parsed = parseIcPinId(pid);
    if (parsed) {
      const ic = ics.find((c) => c.id === parsed.icId);
      const def = ic ? IC_DEFS[ic.type] : null;
      const meta = def?.pinInfo[parsed.pin];
      const pwrOk = ic ? !!sim.icPoweredOk[ic.id] : false;
      const stateVal = ic && powered && pwrOk ? sim.icPinStates[ic.id]?.[parsed.pin] ?? 0 : null;
      return {
        title: `IC #${parsed.icId} (${ic?.type}) · Pin ${parsed.pin} ${meta ? meta.name : ''}`,
        desc: meta ? meta.desc : '',
        stateText:
          stateVal === null
            ? powered
              ? 'NO VCC/GND'
              : 'POWER OFF'
            : stateVal === 1
              ? 'HIGH (1)'
              : 'LOW (0)',
        stateHigh: stateVal === 1,
        wires: wireCountMap[pid] || 0,
      };
    }
    return {
      title: describeSocket(pid, ics),
      desc: `Connected patch cords: ${wireCountMap[pid] || 0}`,
      stateText: null,
      stateHigh: false,
      wires: wireCountMap[pid] || 0,
    };
  }, [probeTip, ics, sim, powered, wireCountMap]);

  // Hovered or selected patch cord details for the Trainer Kit datasheet panel
  const trainerHoveredConn = useMemo<HoveredConnectionInfo | null>(() => {
    const activeId = hoverWireId ?? selectedWireId;
    if (!activeId) return null;
    const w = wires.find((x) => x.id === activeId);
    if (!w) return null;

    const describeTrainerEnd = (pid: string): HoveredEndpointInfo => {
      const parsed = parseIcPinId(pid);
      if (parsed) {
        const ic = ics.find((c) => c.id === parsed.icId);
        const def = ic ? IC_DEFS[ic.type] : null;
        const meta = def?.pinInfo[parsed.pin];
        if (ic && meta) {
          return {
            label: `IC #${ic.id} (${ic.type}) · Pin ${parsed.pin} (${meta.name})`,
            sublabel: meta.desc,
            icType: ic.type,
            icId: ic.id,
            pinNumber: parsed.pin,
          };
        }
      }
      return { label: describeSocket(pid, ics) };
    };

    const evalSocketVal = (pid: string): number | null => {
      if (!powered) return null;
      if (pid.startsWith('VCC_')) return 1;
      if (pid.startsWith('GND_')) return 0;
      if (pid.startsWith('IN_')) return inStates[parseInt(pid.split('_')[1], 10)] ?? 0;
      if (pid.startsWith('OUT_')) return sim.outStates[parseInt(pid.split('_')[1], 10)] ?? 0;
      if (pid.startsWith('CLK_')) return clkStates[parseInt(pid.split('_')[1], 10)] ?? 0;
      if (pid === 'MONO_P') return monoPosState;
      if (pid === 'MONO_N') return monoNegState;
      const parsed = parseIcPinId(pid);
      if (parsed) return sim.icPinStates[parsed.icId]?.[parsed.pin] ?? 0;
      return null;
    };

    const isSelectedOnly = !hoverWireId && selectedWireId === w.id;
    return {
      color: w.color,
      from: describeTrainerEnd(w.from),
      to: describeTrainerEnd(w.to),
      signal: evalSocketVal(w.from) ?? evalSocketVal(w.to),
      isSelected: isSelectedOnly,
      onClearSelection: isSelectedOnly ? () => setSelectedWireId(null) : undefined,
    };
  }, [
    hoverWireId,
    selectedWireId,
    wires,
    ics,
    powered,
    inStates,
    sim,
    clkStates,
    monoPosState,
    monoNegState,
  ]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0a0f17] text-slate-100">
      {/* ── Top Application Bar (Clean 3-Zone Standard Layout) ── */}
      <header className="z-50 flex h-13 shrink-0 items-center justify-between gap-5 border-b border-slate-800 bg-[#0e1522] px-5">
        {/* Zone 1: IC-SIM Brand, Workspace Switcher & Presets */}
        <div className="flex items-center gap-3.5 shrink-0">
          <span className="whitespace-nowrap shrink-0 font-mono text-sm font-extrabold tracking-wider text-white">
            IC-SIM
          </span>

          {/* Standard Segmented Mode Switcher: Flow Designer | Trainer Kit */}
          <div className="flex items-center rounded-md border border-slate-700/80 bg-slate-900 p-0.5">
            <button
              type="button"
              onClick={() => {
                setWorkspaceMode('flow');
                setSelectedIcId(null);
              }}
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-xs font-semibold transition-colors ${
                workspaceMode === 'flow'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" />
              Flow Designer
            </button>
            <button
              type="button"
              onClick={() => {
                setWorkspaceMode('trainer');
                setFlowHoveredConn(null);
                window.setTimeout(fitView, 60);
              }}
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-xs font-semibold transition-colors ${
                workspaceMode === 'trainer'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              Trainer Kit
            </button>
          </div>

          <div className="h-5 w-px shrink-0 bg-slate-800" />

          {workspaceMode === 'flow' ? (
            <select
              aria-label="Load Flow Preset"
              value={selectedFlowPresetId}
              onChange={(e) => handleLoadFlowPreset(e.target.value)}
              className="h-8 w-[225px] cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2.5 text-xs font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              <option value="">Flow Presets...</option>
              {FLOW_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          ) : (
            <select
              aria-label="Load B.Tech Lab Experiment"
              value={selectedExpId}
              onChange={(e) => handleLoadExperiment(e.target.value)}
              className="h-8 w-[225px] cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2.5 text-xs font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              <option value="">Lab Experiments...</option>
              {LAB_EXPERIMENTS.map((exp) => (
                <option key={exp.id} value={exp.id}>
                  {exp.label}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Zone 2: 74xx IC Selector + Add/Mount */}
        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="Select 74xx IC"
            value={selectedIcCode}
            onChange={(e) => {
              setSelectedIcCode(e.target.value);
              setSelectedIcId(null);
              setFocusedPin(null);
            }}
            className="h-8 w-[210px] cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2.5 font-mono text-xs font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            {IC_CATEGORIES.map((cat) => (
              <optgroup key={cat} label={cat}>
                {Object.values(IC_DEFS)
                  .filter((d) => d.category === cat)
                  .map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.code} — {d.full.split('—')[1]?.trim() ?? d.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          <button
            type="button"
            onClick={handleMountIc}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md bg-sky-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500"
          >
            <Plus className="h-3.5 w-3.5" />
            {workspaceMode === 'flow' ? 'Add IC' : 'Mount IC'}
          </button>
        </div>

        {/* Zone 3: Inspector & Export */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setPinPanelOpen((v) => !v)}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-xs font-semibold transition-colors ${
              pinPanelOpen
                ? 'border-sky-500/60 bg-sky-950 text-sky-200'
                : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Pin Diagram
          </button>

          <button
            type="button"
            onClick={() => {
              const activeFlowPreset = FLOW_PRESETS.find((p) => p.id === selectedFlowPresetId);
              const activeTrainerExp = LAB_EXPERIMENTS.find((e) => e.id === selectedExpId);
              const sheetTitle =
                workspaceMode === 'flow'
                  ? activeFlowPreset?.label ?? 'Custom Circuit Design'
                  : activeExpTitle;
              const sheetDesc =
                workspaceMode === 'flow'
                  ? activeFlowPreset?.description
                  : activeTrainerExp?.instruction;
              downloadLabSheet({
                workspaceMode,
                flowNodes,
                flowEdges,
                ics,
                wires,
                powered,
                strictPower,
                inStates,
                outStates: sim.outStates,
                experimentTitle: sheetTitle,
                experimentDescription: sheetDesc,
              });
              setStatusMsg(`Downloaded complete Lab Observation Sheet for "${sheetTitle}".`);
            }}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
          >
            <Download className="h-3.5 w-3.5" />
            Lab Sheet
          </button>
        </div>
      </header>

      {/* ── Main Workbench Body: Active View (Flow Designer or Trainer Kit) + Right Inspector ── */}
      <div className="relative flex flex-1 overflow-hidden">
        {workspaceMode === 'flow' ? (
          <FlowDesigner
            nodes={flowNodes}
            edges={flowEdges}
            onChangeNodes={setFlowNodes}
            onChangeEdges={setFlowEdges}
            onSelectIcType={(icType, pin) => {
              if (icType) {
                setSelectedIcCode(icType);
                setSelectedIcId(null);
              }
              if (pin !== undefined) setFocusedPin(pin);
            }}
            onQuickImplement={handleQuickImplement}
            onNewFlow={() => {
              if (flowNodes.length > 0 || flowEdges.length > 0) {
                pushFlowUndo('new blank flow');
              }
              setFlowNodes([]);
              setFlowEdges([]);
              setSelectedFlowPresetId('');
              setFocusedPin(null);
              setFlowHoveredConn(null);
              if (clkRunning) toggleClock();
              setStatusMsg('New blank design flow created. Add 74xx ICs above or Switch, Clock, LED blocks from the left rail.');
            }}
            onHoverConnection={handleFlowHoverConnection}
            canUndo={flowUndoStack.length > 0}
            onPushUndo={pushFlowUndo}
            onUndo={handleFlowUndo}
            showOutputs={flowShowOutputs}
            onToggleShowOutputs={() => setFlowShowOutputs((v) => !v)}
            clkRunning={clkRunning}
            onToggleClock={toggleClock}
            clkFreqIdx={clkFreqIdx}
            onChangeClkFreqIdx={setClkFreqIdx}
            clkStates={clkStates}
            monoPosState={monoPosState}
            monoNegState={monoNegState}
            onSetMonoPos={setMonoPosState}
            onSetMonoNeg={setMonoNegState}
            statusMsg={statusMsg}
            onStatusMsg={setStatusMsg}
          />
        ) : (
          <>
        {/* Left Vertical Tool Dock (Standard CAD / Circuit Editor Placement) */}
        <nav
          aria-label="Workbench tools"
          className="z-40 flex w-[64px] shrink-0 flex-col items-center gap-1.5 border-r border-slate-800 bg-[#0d1420] px-1.5 py-3"
        >
          {/* Mode Tools */}
          <button
            type="button"
            onClick={() => {
              setTrimMode(false);
              setStatusMsg('Wire mode active — click or drag between any two sockets to connect.');
            }}
            title="Wire / Patch Mode (Esc)"
            className={`flex w-full cursor-pointer flex-col items-center gap-1 rounded-md py-2 text-[10px] font-semibold transition-colors ${
              !trimMode
                ? 'bg-sky-600/20 text-sky-300 ring-1 ring-sky-500/50'
                : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            }`}
          >
            <Cable className="h-4 w-4" />
            <span>Wire</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setDragWire(null);
              setTrimMode((v) => {
                const next = !v;
                setStatusMsg(
                  next
                    ? 'Trim mode active — click any patch wire to cut it.'
                    : 'Wire mode active — click or drag sockets to patch.'
                );
                return next;
              });
            }}
            title="Trim Wire Mode — click individual wires to cut"
            className={`flex w-full cursor-pointer flex-col items-center gap-1 rounded-md py-2 text-[10px] font-semibold transition-colors ${
              trimMode
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-400 hover:bg-slate-800 hover:text-amber-300'
            }`}
          >
            <Scissors className="h-4 w-4" />
            <span>Trim</span>
          </button>

          <div className="my-1 h-px w-8 bg-slate-800" />

          {/* Edit & Clear Actions */}
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title="Undo last action (Ctrl+Z)"
            className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-md py-2 text-[10px] font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Undo2 className="h-4 w-4" />
            <span>Undo</span>
          </button>

          <button
            type="button"
            onClick={handleClearWires}
            disabled={wires.length === 0}
            title="Clear all patch wires (keeps mounted ICs)"
            className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-md py-2 text-[10px] font-medium text-slate-300 transition-colors hover:bg-red-950/60 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Trash2 className="h-4 w-4" />
            <span>Clear</span>
          </button>

          <button
            type="button"
            onClick={handleResetKit}
            title="Reset entire trainer kit (removes ICs, wires & switches)"
            className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-md py-2 text-[10px] font-medium text-slate-300 transition-colors hover:bg-red-950/60 hover:text-red-300"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Reset</span>
          </button>

          {/* Bottom-pinned Lab Validation Mode */}
          <div className="mt-auto flex w-full flex-col items-center gap-1.5 border-t border-slate-800 pt-2">
            <button
              type="button"
              onClick={() => {
                setStrictPower((v) => {
                  const nxt = !v;
                  setStatusMsg(
                    nxt
                      ? 'Strict Lab Mode ON — Each IC requires Pin VCC → +5V and Pin GND → 0V.'
                      : 'Strict Lab Mode OFF — Mounted ICs auto-powered when Trainer Power is ON.'
                  );
                  return nxt;
                });
              }}
              title="Toggle strict VCC & GND pin wiring check"
              className={`flex w-full cursor-pointer flex-col items-center gap-1 rounded-md py-2 text-[10px] font-semibold transition-colors ${
                strictPower
                  ? 'bg-emerald-600/25 text-emerald-300 ring-1 ring-emerald-500/60'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
              <span>{strictPower ? 'VCC ON' : 'VCC'}</span>
            </button>
          </div>
        </nav>

        {/* Interactive Bench Column (Unobstructed Stage + Slim Bottom Bench Bar) */}
        <div className="flex flex-1 flex-col overflow-hidden">
          <div
            ref={canvasWrapRef}
            onClick={handleWorkspaceClick}
            onDoubleClick={(e) => {
              const target = e.target as HTMLElement;
              if (target.closest('button, input, select, [data-pid], [data-wire-bar]')) return;
              const wrap = canvasWrapRef.current;
              if (!wrap) return;
              const wr = wrap.getBoundingClientRect();
              const hit = hitTestWire(e.clientX - wr.left, e.clientY - wr.top);
              if (hit) {
                e.preventDefault();
                e.stopPropagation();
                deleteWire(hit, 'double-click delete wire');
              }
            }}
            onContextMenu={handleWorkspaceContextMenu}
            onMouseDown={(e) => {
              const target = e.target as HTMLElement;
              if (target.closest('[data-wire-bar]')) return;
              const isInteractive = !!target.closest('button, input, select, [data-pid]');

              // Direct gesture: grab any patch cord & drag >6px to unplug and rewire its nearest end
              if (
                e.button === 0 &&
                !trimMode &&
                !dragWire &&
                !isInteractive &&
                !e.altKey &&
                !spacePressed
              ) {
                const wrap = canvasWrapRef.current;
                if (wrap) {
                  const wr = wrap.getBoundingClientRect();
                  const hit = hitTestWireDetailed(e.clientX - wr.left, e.clientY - wr.top);
                  if (hit) {
                    e.preventDefault();
                    setCtxMenu(null);
                    pendingTrainerWireGrabRef.current = {
                      wireId: hit.wireId,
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
                (e.button === 0 && !trimMode && !dragWire && !isInteractive);
              if (wantsPan) {
                e.preventDefault();
                panMovedRef.current = false;
                setIsPanning(true);
                setCtxMenu(null);
                panStartRef.current = {
                  x: e.clientX - pan.x,
                  y: e.clientY - pan.y,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                };
              }
            }}
            className={`bench-grid relative flex-1 touch-none overflow-hidden ${
              isPanning
                ? 'cursor-grabbing'
                : spacePressed
                  ? 'cursor-grab'
                  : trimMode || dragWire
                    ? 'cursor-crosshair'
                    : hoverWireId
                      ? 'cursor-pointer'
                      : 'cursor-default'
            }`}
          >
            {/* Wire Canvas Overlay */}
            <canvas
              ref={canvasRef}
              className="pointer-events-none absolute inset-0 z-30"
            />

            {/* Replace Wire Mode Banner */}
            {replacingWireId && (
              <div
                data-wire-bar="true"
                className="absolute top-3 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 rounded-md border border-amber-500/60 bg-[#1a1408]/95 px-3 py-1.5 shadow-xl backdrop-blur"
              >
                <RefreshCw className="h-3.5 w-3.5 text-amber-400" />
                <span className="font-mono text-[11px] font-semibold text-amber-200">
                  Replace Mode — click or drag between two sockets to replace the amber cord
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setReplacingWireId(null);
                    setDragWire(null);
                    setStatusMsg('Replace mode cancelled.');
                  }}
                  className="cursor-pointer rounded border border-amber-500/40 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300 hover:bg-amber-500/20"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Floating Selected-Wire Action Bar */}
            {selectedWireId &&
              selectedWireToolbarPos &&
              !dragWire &&
              !trimMode &&
              !replacingWireId &&
              (() => {
                const selWire = wires.find((w) => w.id === selectedWireId);
                if (!selWire) return null;
                return (
                  <div
                    data-wire-bar="true"
                    style={{ left: selectedWireToolbarPos.x, top: selectedWireToolbarPos.y }}
                    className="absolute z-40 flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-md border border-sky-500/50 bg-[#0b1322]/95 p-1 shadow-[0_8px_24px_rgba(0,0,0,0.65)] backdrop-blur"
                  >
                    <button
                      type="button"
                      onClick={() => startRewireWire(selWire.id, 'from', undefined, true)}
                      title={`Rewire End A (${describeSocket(selWire.from, ics)})`}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 font-mono text-[10.5px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/20 hover:text-white"
                    >
                      <ArrowLeftRight className="h-3 w-3 text-sky-400" />
                      Rewire A
                    </button>
                    <button
                      type="button"
                      onClick={() => startRewireWire(selWire.id, 'to', undefined, true)}
                      title={`Rewire End B (${describeSocket(selWire.to, ics)})`}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 font-mono text-[10.5px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/20 hover:text-white"
                    >
                      <ArrowLeftRight className="h-3 w-3 text-emerald-400" />
                      Rewire B
                    </button>
                    <button
                      type="button"
                      onClick={() => startReplaceWire(selWire.id)}
                      title="Replace this patch cord with a fresh socket-to-socket connection"
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 font-mono text-[10.5px] font-semibold text-amber-200 transition-colors hover:bg-amber-500/20 hover:text-white"
                    >
                      <RefreshCw className="h-3 w-3 text-amber-400" />
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => recolorWire(selWire.id)}
                      title="Cycle wire color"
                      className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded hover:bg-slate-800"
                    >
                      <span
                        style={{ backgroundColor: selWire.color }}
                        className="h-3 w-3 rounded-full border border-white/60"
                      />
                    </button>
                    <div className="mx-0.5 h-4 w-px bg-slate-700" />
                    <button
                      type="button"
                      onClick={() => deleteWire(selWire.id, 'delete selected wire')}
                      title="Delete this wire (Del / Double-click)"
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 font-mono text-[10.5px] font-semibold text-red-400 transition-colors hover:bg-red-500/20 hover:text-red-200"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  </div>
                );
              })()}

          {/* Transformed Trainer Kit World */}
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
            }}
            className="absolute top-0 left-0 z-10"
          >
            {/* Physical Trainer Kit Chassis */}
            <div
              ref={chassisRef}
              className="relative w-[1160px] rounded-2xl border-2 border-slate-600 bg-gradient-to-br from-[#283140] to-[#19202b] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.75)]"
            >
              {/* Chassis Corner Screws */}
              {[
                'top-2 left-2',
                'top-2 right-2',
                'bottom-2 left-2',
                'bottom-2 right-2',
              ].map((pos, idx) => (
                <div
                  key={idx}
                  className={`pointer-events-none absolute h-2.5 w-2.5 rounded-full border border-slate-900 bg-gradient-to-br from-slate-300 to-slate-600 ${pos}`}
                />
              ))}

              {/* Chassis Top Nameplate & +5V Mains Switch */}
              <div className="mb-2.5 flex items-center justify-between rounded-lg border border-slate-700 bg-[#0e1624] px-4 py-2">
                <div className="flex flex-col">
                  <span className="text-sm font-extrabold tracking-widest text-slate-100">
                    DIGITAL LOGIC IC TRAINER KIT
                  </span>
                  <span className="font-mono text-[10px] tracking-wider text-slate-400">
                    BTECH-DL101 · +5V TTL BENCH · 16 I/O · DUAL 7-SEG · MONO PULSER &amp; CLOCK
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2 rounded border border-slate-700 bg-slate-900 px-3 py-1 font-mono text-xs text-slate-200">
                    <span>+5V DC</span>
                    <span
                      className={`h-2.5 w-2.5 rounded-full border border-black ${
                        powered
                          ? 'bg-red-500 shadow-[0_0_10px_#ef4444]'
                          : 'bg-red-950'
                      }`}
                    />
                    <span className={powered ? 'font-bold text-red-400' : 'text-slate-500'}>
                      {powered ? 'LIVE' : 'OFF'}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setPowered((p) => {
                        const nxt = !p;
                        setStatusMsg(
                          nxt
                            ? 'Trainer mains power ON (+5V DC supply active).'
                            : 'Trainer mains power OFF.'
                        );
                        return nxt;
                      });
                    }}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border-2 px-3.5 py-1.5 font-mono text-xs font-bold transition-all ${
                      powered
                        ? 'border-red-400 bg-red-600 text-white shadow-[0_0_14px_rgba(239,68,68,0.45)] hover:bg-red-500'
                        : 'border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                    {powered ? 'POWER ON' : 'POWER OFF'}
                  </button>
                </div>
              </div>

              {/* Main Emerald-Green Lab PCB Faceplate */}
              <div className="flex flex-col gap-2.5 rounded-lg border-2 border-[#1e7b51] bg-[#134e35] p-2.5 shadow-inner">
                {/* ── TOP DECK: 16 LOGIC OUTPUT LEDs + DUAL 7-SEGMENT DISPLAYS ── */}
                <div className="grid grid-cols-[1fr_312px] items-stretch gap-2.5">
                  <div className="rounded-md border border-emerald-200/15 bg-[#0c3725] p-2">
                    <div className="mb-1.5 font-mono text-[10px] font-bold tracking-wider text-emerald-100/90">
                      LOGIC LEVEL OUTPUT INDICATORS (O0 – O15)
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      {Array.from({ length: N_OUT }, (_, i) => {
                        const pid = `OUT_${i}`;
                        const conn = (wireCountMap[pid] || 0) > 0;
                        const hi = powered && conn && sim.outStates[i] === 1;
                        return (
                          <div
                            key={i}
                            className="flex min-w-[43px] flex-col items-center gap-1 rounded bg-black/15 px-1 py-1"
                          >
                            <span className="font-mono text-[10px] font-bold text-slate-100">
                              O{i}
                            </span>
                            <div
                              className={`h-[18px] w-[18px] rounded-full border-2 transition-all duration-75 ${
                                hi
                                  ? 'border-red-300 bg-[radial-gradient(circle_at_35%_30%,#fecaca,#ef4444_45%,#991b1b_100%)] shadow-[0_0_12px_rgba(239,68,68,0.9)]'
                                  : powered && conn
                                    ? 'border-slate-500 bg-[radial-gradient(circle_at_35%_30%,#475569,#1e293b_70%)]'
                                    : 'border-slate-900 bg-[radial-gradient(circle_at_35%_30%,#374151,#111827_70%)]'
                              }`}
                            />
                            <span
                              className={`font-mono text-[9px] font-bold ${
                                hi
                                  ? 'text-red-300'
                                  : powered && conn
                                    ? 'text-sky-300'
                                    : 'text-slate-400'
                              }`}
                            >
                              {!powered ? 'OFF' : !conn ? 'NC' : hi ? '1' : '0'}
                            </span>
                            <PatchSocket
                              pid={pid}
                              wireCount={wireCountMap[pid] || 0}
                              isDragSource={dragWire?.from === pid}
                              isHigh={hi}
                              handlers={socketHandlers}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-md border border-emerald-200/15 bg-[#0c3725] p-2">
                    <div className="mb-1.5 font-mono text-[10px] font-bold tracking-wider text-emerald-100/90">
                      7-SEGMENT DISPLAYS (RAW a–g &amp; BCD)
                    </div>
                    <SevenSegmentPanel
                      powered={powered}
                      segRawStates={sim.segRawStates}
                      segCommonAnode={segCommonAnode}
                      onToggleSegMode={() => setSegCommonAnode((v) => !v)}
                      bcdMonStates={sim.bcdMonStates}
                      wireCountMap={wireCountMap}
                      dragSourcePid={dragWire?.from ?? null}
                      handlers={socketHandlers}
                    />
                  </div>
                </div>

                {/* ── MIDDLE DECK: +5V/GND RAILS + ZIF IC MOUNTING DECK + TIE-POINT BUS ── */}
                <div className="grid min-h-[285px] grid-cols-[112px_1fr_148px] items-stretch gap-2.5">
                  {/* Power Rails */}
                  <div className="flex flex-col justify-between gap-2 rounded-md border border-emerald-200/15 bg-[#0c3725] p-2">
                    <div className="flex flex-col items-center gap-1.5 rounded border border-emerald-200/15 bg-[#082419] p-2">
                      <span className="font-mono text-[10px] font-bold text-red-400">
                        +5V VCC RAIL
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        {Array.from({ length: RAIL_SOCKETS }, (_, i) => {
                          const pid = `VCC_${i}`;
                          return (
                            <PatchSocket
                              key={pid}
                              pid={pid}
                              variant="vcc"
                              wireCount={wireCountMap[pid] || 0}
                              isDragSource={dragWire?.from === pid}
                              handlers={socketHandlers}
                            />
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex flex-col items-center gap-1.5 rounded border border-emerald-200/15 bg-[#082419] p-2">
                      <span className="font-mono text-[10px] font-bold text-slate-300">
                        0V GND RAIL
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        {Array.from({ length: RAIL_SOCKETS }, (_, i) => {
                          const pid = `GND_${i}`;
                          return (
                            <PatchSocket
                              key={pid}
                              pid={pid}
                              variant="gnd"
                              wireCount={wireCountMap[pid] || 0}
                              isDragSource={dragWire?.from === pid}
                              handlers={socketHandlers}
                            />
                          );
                        })}
                      </div>
                    </div>

                    <p className="font-mono text-[9px] leading-tight text-emerald-100/65">
                      Multi-wire fan-out allowed on any socket.
                    </p>
                  </div>

                  {/* ZIF IC Mounting Deck */}
                  <div className="pcb-mounting-deck relative flex flex-wrap content-start items-start gap-6 rounded-md border border-dashed border-emerald-400/35 p-4">
                    {ics.length === 0 ? (
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 p-6 text-center">
                        <span className="font-mono text-sm font-bold tracking-wider text-emerald-200/80">
                          ZIF IC MOUNTING DECK
                        </span>
                        <span className="text-xs text-emerald-100/60">
                          Choose a 74xx IC and click <strong>Mount IC</strong>, or load a ready-made{' '}
                          <strong>Lab Experiment</strong> above.
                        </span>
                      </div>
                    ) : (
                      ics.map((ic) => (
                        <IcSocketCard
                          key={ic.id}
                          ic={ic}
                          selected={selectedIcId === ic.id}
                          powered={powered}
                          poweredOk={!!sim.icPoweredOk[ic.id]}
                          pinStates={sim.icPinStates[ic.id] ?? {}}
                          highlightedPin={focusedPin}
                          wireCountMap={wireCountMap}
                          dragSourcePid={dragWire?.from ?? null}
                          onSelect={(id) => {
                            setSelectedIcId(id);
                            setFocusedPin(null);
                          }}
                          onRemove={handleRemoveIc}
                          onAutoWirePower={handleAutoWirePower}
                          handlers={socketHandlers}
                        />
                      ))
                    )}
                  </div>

                  {/* Breadboard Tie-Point Bus (TP1–TP8) */}
                  <div className="flex flex-col gap-1.5 rounded-md border border-emerald-200/15 bg-[#0c3725] p-2">
                    <div className="font-mono text-[10px] font-bold tracking-wider text-emerald-100/90">
                      TIE-POINT BUS
                    </div>
                    <div className="flex flex-1 flex-col justify-between gap-1">
                      {Array.from({ length: N_TP }, (_, g) => (
                        <div
                          key={g}
                          className="flex items-center justify-between rounded border border-emerald-200/15 bg-white/5 px-1.5 py-1"
                        >
                          <span className="font-mono text-[9px] font-bold text-amber-300">
                            TP{g + 1}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {Array.from({ length: TP_HOLES }, (_, h) => {
                              const pid = `TP_${g}_${h}`;
                              return (
                                <PatchSocket
                                  key={pid}
                                  pid={pid}
                                  wireCount={wireCountMap[pid] || 0}
                                  isDragSource={dragWire?.from === pid}
                                  handlers={socketHandlers}
                                />
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* ── BOTTOM DECK: 16 LOGIC INPUT SWITCHES + MONO PULSER & CLOCK ── */}
                <div className="grid grid-cols-[1fr_336px] items-stretch gap-2.5">
                  <div className="rounded-md border border-emerald-200/15 bg-[#0c3725] p-2">
                    <div className="mb-1.5 font-mono text-[10px] font-bold tracking-wider text-emerald-100/90">
                      LOGIC INPUT TOGGLE SWITCHES (S0 – S15)
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      {Array.from({ length: N_IN }, (_, i) => {
                        const pid = `IN_${i}`;
                        const val = inStates[i];
                        const lit = powered && val === 1;
                        return (
                          <div
                            key={i}
                            className="flex min-w-[41px] flex-col items-center gap-1 rounded bg-black/15 px-1 py-1"
                          >
                            <PatchSocket
                              pid={pid}
                              wireCount={wireCountMap[pid] || 0}
                              isDragSource={dragWire?.from === pid}
                              isHigh={lit}
                              handlers={socketHandlers}
                            />
                            <div
                              className={`h-3.5 w-3.5 rounded-full border border-slate-950 transition-all duration-75 ${
                                lit
                                  ? 'bg-[radial-gradient(circle_at_35%_30%,#bbf7d0,#22c55e_45%,#166534_100%)] shadow-[0_0_9px_rgba(34,197,94,0.85)]'
                                  : 'bg-slate-800'
                              }`}
                            />
                            <button
                              type="button"
                              aria-label={`Toggle switch S${i}`}
                              onClick={() =>
                                setInStates((prev) => {
                                  const next = [...prev];
                                  next[i] = next[i] ? 0 : 1;
                                  return next;
                                })
                              }
                              className={`relative h-[30px] w-[20px] cursor-pointer rounded border transition-colors ${
                                val
                                  ? 'border-red-400 bg-red-950'
                                  : 'border-slate-600 bg-slate-900'
                              }`}
                            >
                              <span
                                className={`absolute right-0.5 left-0.5 flex h-[13px] items-center justify-center rounded-sm font-mono text-[9px] font-bold text-slate-950 transition-all ${
                                  val
                                    ? 'top-0.5 bg-gradient-to-b from-red-50 to-red-300'
                                    : 'bottom-0.5 bg-gradient-to-b from-slate-200 to-slate-400'
                                }`}
                              >
                                {val}
                              </span>
                            </button>
                            <span className="font-mono text-[10px] font-bold text-slate-100">
                              S{i}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Mono-Shot Pulser + Auto Clock Generator */}
                  <div className="rounded-md border border-emerald-200/15 bg-[#0c3725] p-2">
                    <div className="mb-1.5 font-mono text-[10px] font-bold tracking-wider text-emerald-100/90">
                      MONO-SHOT PULSER &amp; CLOCK GENERATOR
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      {/* MONO+ */}
                      <div className="flex flex-col items-center gap-1">
                        <span className="font-mono text-[9px] font-bold text-emerald-300">
                          MONO+
                        </span>
                        <PatchSocket
                          pid="MONO_P"
                          variant="clk"
                          wireCount={wireCountMap['MONO_P'] || 0}
                          isDragSource={dragWire?.from === 'MONO_P'}
                          isHigh={powered && monoPosState === 1}
                          handlers={socketHandlers}
                        />
                        <button
                          type="button"
                          title="Normal 0 → Press 1 (Rising Edge)"
                          onMouseDown={() => setMonoPosState(1)}
                          onMouseUp={() => setMonoPosState(0)}
                          onMouseLeave={() => setMonoPosState(0)}
                          className={`mt-1 flex h-7 w-9 cursor-pointer items-center justify-center rounded border-2 font-mono text-[11px] font-bold transition-all ${
                            monoPosState
                              ? 'translate-y-0.5 border-emerald-300 bg-emerald-400 text-slate-950'
                              : 'border-emerald-500 bg-slate-900 text-emerald-300 shadow-[0_2px_0_#14532d]'
                          }`}
                        >
                          P+
                        </button>
                      </div>

                      {/* MONO- */}
                      <div className="flex flex-col items-center gap-1">
                        <span className="font-mono text-[9px] font-bold text-amber-300">
                          MONO−
                        </span>
                        <PatchSocket
                          pid="MONO_N"
                          variant="clk"
                          wireCount={wireCountMap['MONO_N'] || 0}
                          isDragSource={dragWire?.from === 'MONO_N'}
                          isHigh={powered && monoNegState === 1}
                          handlers={socketHandlers}
                        />
                        <button
                          type="button"
                          title="Normal 1 → Press 0 (Falling Edge for 7473/7476/7490/7493)"
                          onMouseDown={() => setMonoNegState(0)}
                          onMouseUp={() => setMonoNegState(1)}
                          onMouseLeave={() => setMonoNegState(1)}
                          className={`mt-1 flex h-7 w-9 cursor-pointer items-center justify-center rounded border-2 font-mono text-[11px] font-bold transition-all ${
                            monoNegState === 0
                              ? 'translate-y-0.5 border-amber-300 bg-amber-400 text-slate-950'
                              : 'border-amber-500 bg-slate-900 text-amber-300 shadow-[0_2px_0_#78350f]'
                          }`}
                        >
                          P−
                        </button>
                      </div>

                      {/* Clock Divider Channels CLK, /2, /4, /8 */}
                      <div className="flex items-center gap-2">
                        {CLK_LABELS.map((lbl, i) => {
                          const pid = `CLK_${i}`;
                          const hi = powered && clkStates[i] === 1;
                          return (
                            <div key={lbl} className="flex flex-col items-center gap-1">
                              <span className="font-mono text-[9px] font-bold text-emerald-200">
                                {lbl}
                              </span>
                              <div
                                className={`h-3 w-3 rounded-full border border-slate-950 ${
                                  hi
                                    ? 'bg-emerald-400 shadow-[0_0_8px_#22c55e]'
                                    : 'bg-slate-800'
                                }`}
                              />
                              <PatchSocket
                                pid={pid}
                                variant="clk"
                                wireCount={wireCountMap[pid] || 0}
                                isDragSource={dragWire?.from === pid}
                                isHigh={hi}
                                handlers={socketHandlers}
                              />
                            </div>
                          );
                        })}
                      </div>

                      {/* Clock Frequency Slider + Start/Stop */}
                      <div className="flex min-w-[108px] flex-col gap-1.5 rounded border border-emerald-200/15 bg-[#082419] p-1.5">
                        <div className="flex items-center justify-between font-mono text-[10px] text-emerald-200">
                          <span>FREQ</span>
                          <span className="font-bold">{CLK_FREQS[clkFreqIdx]} Hz</span>
                        </div>
                        <input
                          type="range"
                          aria-label="Clock frequency"
                          min={0}
                          max={CLK_FREQS.length - 1}
                          step={1}
                          value={clkFreqIdx}
                          onChange={(e) => setClkFreqIdx(parseInt(e.target.value, 10))}
                          className="w-full cursor-pointer accent-emerald-400"
                        />
                        <button
                          type="button"
                          onClick={toggleClock}
                          className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded px-2 py-1 text-[11px] font-bold text-white transition-colors ${
                            clkRunning
                              ? 'bg-red-600 hover:bg-red-500'
                              : 'bg-emerald-600 hover:bg-emerald-500'
                          }`}
                        >
                          {clkRunning ? (
                            <>
                              <Square className="h-3 w-3 fill-current" /> Stop
                            </>
                          ) : (
                            <>
                              <Play className="h-3 w-3 fill-current" /> Start
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Standard Bottom-Left Canvas Viewport Zoom HUD */}
          <div
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-3 left-3 z-40 flex items-center rounded-md border border-slate-700/90 bg-[#0d1420]/95 shadow-lg backdrop-blur-sm"
          >
            <button
              type="button"
              onClick={() => zoomAt(-0.15)}
              title="Zoom out (Ctrl + −)"
              aria-label="Zoom out"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-l-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={fitView}
              title="Reset & fit view (Ctrl + 0)"
              className="flex h-8 min-w-[48px] cursor-pointer items-center justify-center border-x border-slate-800 px-1.5 font-mono text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-800 hover:text-white"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => zoomAt(0.15)}
              title="Zoom in (Ctrl + +)"
              aria-label="Zoom in"
              className="flex h-8 w-8 cursor-pointer items-center justify-center text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={fitView}
              title="Fit trainer board to screen"
              aria-label="Fit to screen"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-r-md border-l border-slate-800 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
          </div>

          {/* Slim Non-Overlapping Bottom Guidance Strip */}
          <div className="flex shrink-0 items-center justify-between gap-4 border-t border-slate-800 bg-[#0c1320] px-3.5 py-1.5">
            <span className="truncate font-mono text-[11px] text-sky-200">{statusMsg}</span>
            <span className="hidden shrink-0 font-mono text-[10px] text-slate-400 lg:inline">
              Drag wire ends to rewire · Double-click wire to delete · Click wire for Rewire / Replace · Right-click for options
            </span>
          </div>
        </div>
          </>
        )}

        {/* ── Right Side Panel: Interactive IC Pinout Diagram & Datasheet ── */}
        <PinDiagramPanel
          open={pinPanelOpen}
          onClose={() => setPinPanelOpen(false)}
          selectedIc={workspaceMode === 'trainer' ? selectedIcObj : null}
          previewType={selectedIcCode}
          focusedPin={focusedPin}
          onFocusPin={setFocusedPin}
          powered={powered}
          poweredOk={selectedIcObj ? !!sim.icPoweredOk[selectedIcObj.id] : false}
          pinStates={selectedIcObj ? sim.icPinStates[selectedIcObj.id] ?? {} : {}}
          onAutoWirePower={workspaceMode === 'trainer' ? handleAutoWirePower : undefined}
          hoveredConnection={workspaceMode === 'flow' ? flowHoveredConn : trainerHoveredConn}
        />
      </div>

      {/* ── Floating Logic Probe Tooltip ── */}
      {probeTip && probeDetails && (
        <div
          style={{
            left: Math.min(window.innerWidth - 275, probeTip.x + 14),
            top: Math.min(window.innerHeight - 85, probeTip.y + 14),
          }}
          className="pointer-events-none fixed z-50 max-w-[265px] rounded-md border border-sky-500/80 bg-[#0c1424]/95 px-2.5 py-1.5 shadow-xl"
        >
          <div className="flex items-center justify-between gap-2 font-mono text-[11px] font-bold text-sky-300">
            <span>{probeDetails.title}</span>
            {probeDetails.stateText && (
              <span className={probeDetails.stateHigh ? 'text-red-400' : 'text-sky-400'}>
                {probeDetails.stateText}
              </span>
            )}
          </div>
          {probeDetails.desc && (
            <div className="mt-0.5 text-[11px] text-slate-300">{probeDetails.desc}</div>
          )}
        </div>
      )}

      {/* ── Right-Click Wire Context Menu ── */}
      {ctxMenu &&
        (() => {
          const ctxWire = wires.find((w) => w.id === ctxMenu.wireId);
          return (
            <div
              style={{ left: ctxMenu.x + 2, top: ctxMenu.y + 2 }}
              className="fixed z-50 min-w-[215px] rounded-md border border-slate-700 bg-[#0f172a] py-1 shadow-xl"
            >
              <button
                type="button"
                onClick={() => startRewireWire(ctxMenu.wireId, 'from', undefined, true)}
                className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-1.5 text-left text-xs font-medium text-sky-300 hover:bg-sky-500/15"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  Rewire {ctxWire ? describeSocket(ctxWire.from, ics) : 'End A'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => startRewireWire(ctxMenu.wireId, 'to', undefined, true)}
                className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-1.5 text-left text-xs font-medium text-emerald-300 hover:bg-emerald-500/15"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  Rewire {ctxWire ? describeSocket(ctxWire.to, ics) : 'End B'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => startReplaceWire(ctxMenu.wireId)}
                className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-1.5 text-left text-xs font-medium text-amber-300 hover:bg-amber-500/15"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                Replace patch cord
              </button>
              <div className="my-1 border-t border-slate-800 px-3.5 py-1.5">
                <div className="mb-1 font-mono text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Wire Color
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {WIRE_COLORS.slice(0, 8).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => recolorWire(ctxMenu.wireId, c)}
                      style={{ backgroundColor: c }}
                      aria-label={`Set wire color ${c}`}
                      className="h-4 w-4 cursor-pointer rounded-full border border-white/50 transition-transform hover:scale-125"
                    />
                  ))}
                </div>
              </div>
              <div className="my-1 border-t border-slate-800" />
              <button
                type="button"
                onClick={() => deleteWire(ctxMenu.wireId, 'delete wire')}
                className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-1.5 text-left text-xs font-medium text-red-400 hover:bg-red-500/15"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                Delete wire
              </button>
            </div>
          );
        })()}
    </div>
  );
}
