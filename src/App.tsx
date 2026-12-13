import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  Maximize2,
  Play,
  Plus,
  Power,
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
import { PatchSocket, SocketHandlers } from './components/PatchSocket';
import { SevenSegmentPanel } from './components/SevenSegmentUnit';
import { IcSocketCard } from './components/IcSocketCard';
import { PinDiagramPanel } from './components/PinDiagramPanel';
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
  // Initial Full Adder lab setup so the bench opens alive and immediately demonstrable
  const initialExp = useMemo(() => LAB_EXPERIMENTS[1].build(), []);

  const [powered, setPowered] = useState(true);
  const [strictPower, setStrictPower] = useState(false);
  const [ics, setIcs] = useState<MountedIc[]>(initialExp.ics);
  const [wires, setWires] = useState<PatchWire[]>(initialExp.wires);
  const [inStates, setInStates] = useState<number[]>(initialExp.inStates);
  const [segCommonAnode, setSegCommonAnode] = useState(initialExp.segCommonAnode);

  const [selectedIcCode, setSelectedIcCode] = useState('7408');
  const [selectedExpId, setSelectedExpId] = useState('full_adder');
  const [activeExpTitle, setActiveExpTitle] = useState(LAB_EXPERIMENTS[1].label);

  const [selectedIcId, setSelectedIcId] = useState<number | null>(1);
  const [focusedPin, setFocusedPin] = useState<number | null>(null);
  const [pinPanelOpen, setPinPanelOpen] = useState(true);

  const [trimMode, setTrimMode] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [statusMsg, setStatusMsg] = useState(LAB_EXPERIMENTS[1].instruction);

  // Clock & Mono-shot Pulser state
  const [clkStates, setClkStates] = useState<number[]>(Array(N_CLK).fill(0));
  const [clkRunning, setClkRunning] = useState(false);
  const [clkFreqIdx, setClkFreqIdx] = useState(1); // 1 Hz default
  const [monoPosState, setMonoPosState] = useState(0);
  const [monoNegState, setMonoNegState] = useState(1);

  // Viewport Pan & Zoom
  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 16, y: 12 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0 });

  // Wiring interaction state
  const [dragWire, setDragWire] = useState<DragWireState | null>(null);
  const [hoverWireId, setHoverWireId] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ wireId: string; x: number; y: number } | null>(null);
  const [probeTip, setProbeTip] = useState<ProbeTipState | null>(null);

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

  // ── Fit View & Zoom ────────────────────────────────────────────────────────
  const fitView = useCallback(() => {
    const wrap = canvasWrapRef.current;
    const ch = chassisRef.current;
    if (!wrap || !ch) return;
    const wr = wrap.getBoundingClientRect();
    const bw = ch.offsetWidth || 1160;
    const bh = ch.offsetHeight || 740;
    const s = Math.min((wr.width - 28) / bw, (wr.height - 24) / bh, 1.04);
    const clamped = Math.max(0.42, Math.round(s * 100) / 100);
    setZoom(clamped);
    setPan({
      x: Math.max(12, Math.round((wr.width - bw * clamped) / 2)),
      y: Math.max(10, Math.round((wr.height - bh * clamped) / 2)),
    });
  }, []);

  useEffect(() => {
    const t = window.setTimeout(fitView, 60);
    return () => window.clearTimeout(t);
  }, [fitView, pinPanelOpen]);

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

    for (const w of wires) {
      const a = getCenter(w.from);
      const b = getCenter(w.to);
      if (!a || !b) continue;

      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      const sag = Math.min(54, 15 + dx * 0.08 + dy * 0.05);
      const cp1x = a.x + (b.x - a.x) * 0.25;
      const cp1y = a.y + sag;
      const cp2x = b.x - (b.x - a.x) * 0.25;
      const cp2y = b.y + sag;

      const isHover = w.id === hoverWireId;

      // Shadow
      ctx.strokeStyle = 'rgba(0,0,0,0.52)';
      ctx.lineWidth = isHover || trimMode ? 5 : 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y + 2);
      ctx.bezierCurveTo(cp1x, cp1y + 2, cp2x, cp2y + 2, b.x, b.y + 2);
      ctx.stroke();

      // Insulated wire jacket
      ctx.strokeStyle = isHover ? '#ffffff' : w.color;
      ctx.lineWidth = isHover ? 3.5 : 2.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, b.x, b.y);
      ctx.stroke();

      // Plug terminals
      ctx.fillStyle = isHover ? '#ffffff' : w.color;
      ctx.beginPath();
      ctx.arc(a.x, a.y, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(b.x, b.y, 3.4, 0, Math.PI * 2);
      ctx.fill();

      curves.push({ wireId: w.id, a, b, cp1x, cp1y, cp2x, cp2y });
    }

    wireCurvesRef.current = curves;

    if (dragWire) {
      const a = getCenter(dragWire.from);
      if (a) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(dragWire.mx, dragWire.my);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }, [wires, hoverWireId, trimMode, dragWire]);

  useEffect(() => {
    const id = window.requestAnimationFrame(redrawWires);
    return () => window.cancelAnimationFrame(id);
  }, [redrawWires, zoom, pan, ics, pinPanelOpen]);

  useEffect(() => {
    const wrap = canvasWrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => redrawWires());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [redrawWires]);

  const hitTestWire = useCallback((mx: number, my: number): string | null => {
    const curves = wireCurvesRef.current;
    for (let idx = curves.length - 1; idx >= 0; idx--) {
      const { wireId, a, b, cp1x, cp1y, cp2x, cp2y } = curves[idx];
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
        if (Math.hypot(bx - mx, by - my) < 8) return wireId;
      }
    }
    return null;
  }, []);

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

  // ── Circuit Mutations ──────────────────────────────────────────────────────
  const completeWire = useCallback(
    (fromPid: string, toPid: string) => {
      setDragWire(null);
      const exists = wires.some(
        (w) => (w.from === fromPid && w.to === toPid) || (w.from === toPid && w.to === fromPid)
      );
      if (exists) {
        setStatusMsg('Patch cord already exists between these two sockets.');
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
    pushUndo(`mount ${def.name}`);
    const newId = nextIcIdRef.current++;
    const newIc: MountedIc = { id: newId, type: selectedIcCode };
    setIcs((prev) => [...prev, newIc]);
    setSelectedIcId(newId);
    setFocusedPin(null);
    setStatusMsg(`Mounted IC #${newId}: ${def.full}`);
  };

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
          completeWire(dragWire.from, pid);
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
          completeWire(dragWire.from, pid);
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
    [isPanning, trimMode, dragWire, completeWire, ics]
  );

  // Global mouse & keyboard listeners
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (isPanning) {
        setPan({
          x: e.clientX - panStartRef.current.x,
          y: e.clientY - panStartRef.current.y,
        });
        return;
      }
      const wrap = canvasWrapRef.current;
      if (!wrap) return;
      const wr = wrap.getBoundingClientRect();
      const mx = e.clientX - wr.left;
      const my = e.clientY - wr.top;

      if (dragWire) {
        setDragWire((cur) => (cur ? { ...cur, mx, my } : null));
      } else {
        const hit = hitTestWire(mx, my);
        setHoverWireId((prev) => (prev === hit ? prev : hit));
      }
    };

    const onUp = (e: MouseEvent) => {
      if (isPanning) setIsPanning(false);
      if (dragWire && !dragWire.clickMode) {
        const moved = Math.hypot(e.clientX - dragWire.startX, e.clientY - dragWire.startY);
        if (moved >= 6) {
          setDragWire(null);
        } else {
          setDragWire((cur) => (cur ? { ...cur, clickMode: true } : null));
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      }
      if (e.key === 'Escape') {
        setDragWire(null);
        setTrimMode(false);
        setCtxMenu(null);
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isPanning, dragWire, hitTestWire, handleUndo]);

  const handleCanvasWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const wrap = canvasWrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const delta = e.deltaY > 0 ? -0.07 : 0.07;
    const nextZoom = Math.max(0.4, Math.min(2.2, Math.round((zoom + delta) * 100) / 100));
    setPan((prev) => ({
      x: mx - (mx - prev.x) * (nextZoom / zoom),
      y: my - (my - prev.y) * (nextZoom / zoom),
    }));
    setZoom(nextZoom);
  };

  const handleWorkspaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    setCtxMenu(null);
    const wrap = canvasWrapRef.current;
    if (!wrap) return;
    if (trimMode) {
      const wr = wrap.getBoundingClientRect();
      const hit = hitTestWire(e.clientX - wr.left, e.clientY - wr.top);
      if (hit) {
        pushUndo('trim wire');
        setWires((prev) => prev.filter((w) => w.id !== hit));
        setHoverWireId(null);
        setStatusMsg('Patch wire removed.');
      }
      return;
    }
    if (dragWire && dragWire.clickMode && !(e.target as HTMLElement).dataset.pid) {
      setDragWire(null);
      setStatusMsg('Wiring cancelled.');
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

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0a0f17] text-slate-100">
      {/* ── Top Workbench Control Bar ── */}
      <header className="z-50 flex items-center justify-between gap-4 border-b border-slate-800 bg-[#0e1522] px-4 py-2.5">
        <div className="flex items-center gap-3 overflow-x-auto">
          {/* Brand Title */}
          <span className="whitespace-nowrap shrink-0 text-sm font-extrabold tracking-tight text-white">
            B.Tech IC Trainer
          </span>

          <div className="h-5 w-px shrink-0 bg-slate-800" />

          {/* IC Library Picker + Mount */}
          <div className="flex items-center gap-1.5 shrink-0">
            <select
              aria-label="Select 74xx IC"
              value={selectedIcCode}
              onChange={(e) => {
                setSelectedIcCode(e.target.value);
                setSelectedIcId(null);
                setFocusedPin(null);
              }}
              className="h-8 max-w-[215px] cursor-pointer rounded border border-slate-700 bg-slate-900 px-2 font-mono text-xs font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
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
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded bg-sky-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-sky-500"
            >
              <Plus className="h-3.5 w-3.5" />
              Mount IC
            </button>
          </div>

          <div className="h-5 w-px shrink-0 bg-slate-800" />

          {/* Lab Experiment Presets */}
          <div className="flex items-center gap-1.5 shrink-0">
            <select
              aria-label="Load B.Tech Lab Experiment"
              value={selectedExpId}
              onChange={(e) => handleLoadExperiment(e.target.value)}
              className="h-8 max-w-[240px] cursor-pointer rounded border border-slate-700 bg-slate-900 px-2 text-xs font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              <option value="">Lab Experiments...</option>
              {LAB_EXPERIMENTS.map((exp) => (
                <option key={exp.id} value={exp.id}>
                  {exp.label}
                </option>
              ))}
            </select>
          </div>

          <div className="h-5 w-px shrink-0 bg-slate-800" />

          {/* Wiring & Lab Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Undo (Ctrl+Z)"
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-slate-700 bg-slate-800 px-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo
            </button>
            <button
              type="button"
              onClick={() => {
                setDragWire(null);
                setTrimMode((v) => !v);
                setStatusMsg((prev) =>
                  !trimMode ? 'Trim Mode active — click any patch wire to cut.' : prev
                );
              }}
              className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border px-2.5 text-xs font-semibold transition-colors ${
                trimMode
                  ? 'border-amber-400 bg-amber-500 text-slate-950'
                  : 'border-slate-700 bg-slate-800 text-amber-300 hover:bg-slate-700'
              }`}
            >
              <Scissors className="h-3.5 w-3.5" />
              Trim Wire
            </button>
            <button
              type="button"
              onClick={handleClearWires}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-slate-700 bg-slate-800 px-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-red-500/60 hover:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Wires
            </button>
            <button
              type="button"
              onClick={handleResetKit}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-slate-700 bg-slate-800 px-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-red-500/60 hover:text-red-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
        </div>

        {/* Right Controls: Strict Lab Mode, Zoom, Pinout Drawer, Export */}
        <div className="flex items-center gap-1.5 shrink-0">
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
            title="Require physical VCC & GND wiring like a real college laboratory"
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border px-2.5 text-xs font-semibold transition-colors ${
              strictPower
                ? 'border-emerald-400 bg-emerald-600 text-white'
                : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            VCC Check: {strictPower ? 'ON' : 'OFF'}
          </button>

          <div className="flex items-center rounded border border-slate-700 bg-slate-900">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.1) * 100) / 100))}
              aria-label="Zoom out"
              className="flex h-8 w-7 cursor-pointer items-center justify-center text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[40px] text-center font-mono text-[11px] text-slate-300">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.1) * 100) / 100))}
              aria-label="Zoom in"
              className="flex h-8 w-7 cursor-pointer items-center justify-center text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={fitView}
              title="Auto-fit trainer kit to screen"
              className="flex h-8 cursor-pointer items-center border-l border-slate-700 px-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPinPanelOpen((v) => !v)}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border px-2.5 text-xs font-semibold transition-colors ${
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
            onClick={() =>
              downloadLabSheet({
                ics,
                wires,
                powered,
                inStates,
                outStates: sim.outStates,
                experimentTitle: activeExpTitle,
              })
            }
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded bg-emerald-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
          >
            <Download className="h-3.5 w-3.5" />
            Lab Sheet
          </button>
        </div>
      </header>

      {/* ── Main Split Workspace ── */}
      <div className="relative flex flex-1 overflow-hidden">
        {/* Interactive Bench Stage */}
        <div
          ref={canvasWrapRef}
          onWheel={handleCanvasWheel}
          onClick={handleWorkspaceClick}
          onContextMenu={handleWorkspaceContextMenu}
          onMouseDown={(e) => {
            if (e.button === 1 || (e.button === 0 && e.altKey)) {
              e.preventDefault();
              setIsPanning(true);
              panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
            }
          }}
          className={`bench-grid relative flex-1 overflow-hidden ${
            isPanning ? 'cursor-grabbing' : trimMode ? 'cursor-crosshair' : 'cursor-default'
          }`}
        >
          {/* Floating Live Guidance Strip (compact, single line) */}
          <div className="pointer-events-none absolute top-2.5 left-3 right-3 z-40 flex items-center justify-between gap-4">
            <div className="pointer-events-auto max-w-[760px] truncate rounded border border-slate-700/90 bg-[#0d1420]/95 px-3 py-1 font-mono text-[11px] text-sky-200 shadow-md">
              {statusMsg}
            </div>
            <div className="hidden rounded border border-slate-800 bg-[#0d1420]/90 px-2.5 py-1 font-mono text-[10px] text-slate-400 xl:block">
              Click or Drag sockets to patch · Right-click wire to cut · Alt+Drag to pan
            </div>
          </div>

          {/* Wire Canvas Overlay */}
          <canvas
            ref={canvasRef}
            className="pointer-events-none absolute inset-0 z-30"
          />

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
        </div>

        {/* ── Right Side Panel: Interactive IC Pinout Diagram & Datasheet ── */}
        <PinDiagramPanel
          open={pinPanelOpen}
          onClose={() => setPinPanelOpen(false)}
          selectedIc={selectedIcObj}
          previewType={selectedIcCode}
          focusedPin={focusedPin}
          onFocusPin={setFocusedPin}
          powered={powered}
          poweredOk={selectedIcObj ? !!sim.icPoweredOk[selectedIcObj.id] : false}
          pinStates={selectedIcObj ? sim.icPinStates[selectedIcObj.id] ?? {} : {}}
          onAutoWirePower={handleAutoWirePower}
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
      {ctxMenu && (
        <div
          style={{ left: ctxMenu.x + 2, top: ctxMenu.y + 2 }}
          className="fixed z-50 min-w-[150px] rounded-md border border-slate-700 bg-[#0f172a] py-1 shadow-xl"
        >
          <button
            type="button"
            onClick={() => {
              pushUndo('delete wire');
              setWires((prev) => prev.filter((w) => w.id !== ctxMenu.wireId));
              setCtxMenu(null);
              setHoverWireId(null);
              setStatusMsg('Patch wire deleted.');
            }}
            className="block w-full cursor-pointer px-3.5 py-1.5 text-left text-xs font-medium text-red-400 hover:bg-red-500/15"
          >
            Remove this wire
          </button>
          <button
            type="button"
            onClick={() => setCtxMenu(null)}
            className="block w-full cursor-pointer px-3.5 py-1.5 text-left text-xs text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
