import { IC_DEFS, PinRole } from '../data/icLibrary';
import { WIRE_COLORS } from '../data/experiments';
import {
  MountedIc,
  N_IN,
  N_OUT,
  N_TP,
  PatchWire,
  TP_HOLES,
  icPinId,
} from './simulator';
import { FlowEdge, FlowNode, FlowPort, FlowPreset } from '../types/flow';

export interface DipPinSlot {
  id: string;
  pinNumber: number;
  name: string;
  desc: string;
  role: PinRole;
  direction: 'in' | 'out' | null;
  side: 'left' | 'right';
}

export interface DipPinRow {
  left: DipPinSlot;
  right: DipPinSlot;
}

/**
 * Returns IC pins arranged in their authentic physical DIP-14 or DIP-16 order:
 * - Left column (top to bottom): Pin 1 .. half (7 or 8)
 * - Right column (top to bottom): Pin N .. half+1 (14..8 or 16..9)
 */
export function getIcDipRows(icType: string): DipPinRow[] {
  const def = IC_DEFS[icType];
  if (!def) return [];
  const half = def.pins / 2;
  const makeSlot = (pinNumber: number, side: 'left' | 'right'): DipPinSlot => {
    const meta = def.pinInfo[pinNumber] ?? { name: `P${pinNumber}`, role: 'nc' as PinRole, desc: 'No Connection' };
    const direction: 'in' | 'out' | null =
      meta.role === 'nc' ? null : meta.role === 'out' ? 'out' : 'in';
    return {
      id: `p${pinNumber}`,
      pinNumber,
      name: meta.name,
      desc: meta.desc,
      role: meta.role,
      direction,
      side,
    };
  };
  const rows: DipPinRow[] = [];
  for (let i = 0; i < half; i++) {
    rows.push({
      left: makeSlot(i + 1, 'left'),
      right: makeSlot(def.pins - i, 'right'),
    });
  }
  return rows;
}

/** Returns ordered left (input) and right (output) ports for any FlowNode */
export function getNodePorts(node: FlowNode): { inputs: FlowPort[]; outputs: FlowPort[] } {
  if (node.kind === 'switch') {
    const idx = node.switchIndex ?? 0;
    return {
      inputs: [],
      outputs: [{ id: 'out', label: `S${idx}`, sublabel: 'OUT', direction: 'out', role: 'out' }],
    };
  }
  if (node.kind === 'clock') {
    return {
      inputs: [],
      outputs: [
        { id: 'CLK_0', label: 'CLK', sublabel: '1×', direction: 'out', role: 'clk' },
        { id: 'CLK_1', label: 'CLK ÷2', sublabel: '÷2', direction: 'out', role: 'clk' },
        { id: 'CLK_2', label: 'CLK ÷4', sublabel: '÷4', direction: 'out', role: 'clk' },
        { id: 'MONO_P', label: 'MONO+', sublabel: '↑', direction: 'out', role: 'clk' },
        { id: 'MONO_N', label: 'MONO−', sublabel: '↓', direction: 'out', role: 'clk' },
      ],
    };
  }
  if (node.kind === 'power') {
    return {
      inputs: [],
      outputs: [
        { id: 'VCC', label: '+5V VCC', sublabel: 'HIGH', direction: 'out', role: 'pwr' },
        { id: 'GND', label: '0V GND', sublabel: 'LOW', direction: 'out', role: 'gnd' },
      ],
    };
  }
  if (node.kind === 'led') {
    const idx = node.ledIndex ?? 0;
    return {
      inputs: [{ id: 'in', label: `O${idx}`, sublabel: 'IN', direction: 'in', role: 'in' }],
      outputs: [],
    };
  }
  if (node.kind === 'sevenseg_raw') {
    return {
      inputs: (['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const).map((s) => ({
        id: `SEG_${s}`,
        label: `seg ${s}`,
        sublabel: 'CA',
        direction: 'in' as const,
        role: 'in' as const,
      })),
      outputs: [],
    };
  }
  if (node.kind === 'sevenseg_bcd') {
    return {
      inputs: (['D', 'C', 'B', 'A'] as const).map((b) => ({
        id: `BCD_${b}`,
        label: `BCD ${b}`,
        sublabel: b === 'D' ? '8' : b === 'C' ? '4' : b === 'B' ? '2' : '1',
        direction: 'in' as const,
        role: 'in' as const,
      })),
      outputs: [],
    };
  }
  if (node.kind === 'ic' && node.icType) {
    const def = IC_DEFS[node.icType];
    if (!def) return { inputs: [], outputs: [] };
    const inputs: FlowPort[] = [];
    const outputs: FlowPort[] = [];
    for (let p = 1; p <= def.pins; p++) {
      const meta = def.pinInfo[p];
      if (!meta || meta.role === 'pwr' || meta.role === 'gnd' || meta.role === 'nc') continue;
      if (meta.role === 'out') {
        outputs.push({
          id: `p${p}`,
          label: meta.name,
          sublabel: `P${p}`,
          direction: 'out',
          pinNumber: p,
          role: meta.role,
        });
      } else {
        inputs.push({
          id: `p${p}`,
          label: meta.name,
          sublabel: `P${p}`,
          direction: 'in',
          pinNumber: p,
          role: meta.role,
        });
      }
    }
    return { inputs, outputs };
  }
  return { inputs: [], outputs: [] };
}

export interface CompiledCircuit {
  ics: MountedIc[];
  wires: PatchWire[];
  inStates: number[];
  /** Maps flow node id -> mounted IC id */
  nodeToIcId: Record<string, number>;
  /** Maps `${nodeId}:${portId}` -> physical trainer socket id */
  portToSocket: Record<string, string>;
}

/**
 * Compiles a DaVinci Fusion-style Flow Diagram into a physical B.Tech Trainer Kit circuit:
 * - Mounts all IC nodes onto ZIF sockets & auto-wires their exact VCC & GND pins
 * - Assigns switch nodes to S0..S15 and LED nodes to O0..O15
 * - Uses TP1..TP8 tie-point bus strips cleanly whenever a single source fans out to 3+ destinations
 */
export function compileFlowToTrainer(nodes: FlowNode[], edges: FlowEdge[]): CompiledCircuit {
  const ics: MountedIc[] = [];
  const wires: PatchWire[] = [];
  const inStates = Array(N_IN).fill(0);
  const nodeToIcId: Record<string, number> = {};
  const portToSocket: Record<string, string> = {};

  let nextIcId = 1;
  let nextWireIdx = 1;
  let colorIdx = 0;

  // Track used switch & LED indices so unassigned ones get clean slots
  const usedSw = new Set<number>();
  const usedLed = new Set<number>();
  nodes.forEach((n) => {
    if (n.kind === 'switch' && n.switchIndex != null) usedSw.add(n.switchIndex);
    if (n.kind === 'led' && n.ledIndex != null) usedLed.add(n.ledIndex);
  });

  const allocSlot = (used: Set<number>, max: number) => {
    for (let i = 0; i < max; i++) {
      if (!used.has(i)) {
        used.add(i);
        return i;
      }
    }
    return 0;
  };

  let vccIdx = 1;
  let gndIdx = 1;

  for (const node of nodes) {
    if (node.kind === 'ic' && node.icType && IC_DEFS[node.icType]) {
      const id = nextIcId++;
      const def = IC_DEFS[node.icType];
      ics.push({ id, type: node.icType });
      nodeToIcId[node.id] = id;

      // Auto-wire physical VCC & GND rails unless the user explicitly wired them in the flow diagram
      const vccPort = `p${def.vcc}`;
      const gndPort = `p${def.gnd}`;
      const hasExplicitVcc = edges.some(
        (ed) =>
          (ed.toNodeId === node.id && ed.toPortId === vccPort) ||
          (ed.fromNodeId === node.id && ed.fromPortId === vccPort)
      );
      const hasExplicitGnd = edges.some(
        (ed) =>
          (ed.toNodeId === node.id && ed.toPortId === gndPort) ||
          (ed.fromNodeId === node.id && ed.fromPortId === gndPort)
      );
      if (!hasExplicitVcc) {
        wires.push({
          id: `cw_${nextWireIdx++}`,
          from: icPinId(id, def.vcc),
          to: 'VCC_0',
          color: '#ef4444',
        });
      }
      if (!hasExplicitGnd) {
        wires.push({
          id: `cw_${nextWireIdx++}`,
          from: icPinId(id, def.gnd),
          to: 'GND_0',
          color: '#94a3b8',
        });
      }

      for (let p = 1; p <= def.pins; p++) {
        portToSocket[`${node.id}:p${p}`] = icPinId(id, p);
      }
    } else if (node.kind === 'switch') {
      const idx = node.switchIndex ?? allocSlot(usedSw, N_IN);
      inStates[idx] = node.value ? 1 : 0;
      portToSocket[`${node.id}:out`] = `IN_${idx}`;
    } else if (node.kind === 'led') {
      const idx = node.ledIndex ?? allocSlot(usedLed, N_OUT);
      portToSocket[`${node.id}:in`] = `OUT_${idx}`;
    } else if (node.kind === 'clock') {
      portToSocket[`${node.id}:CLK_0`] = 'CLK_0';
      portToSocket[`${node.id}:CLK_1`] = 'CLK_1';
      portToSocket[`${node.id}:CLK_2`] = 'CLK_2';
      portToSocket[`${node.id}:CLK_3`] = 'CLK_3';
      portToSocket[`${node.id}:MONO_P`] = 'MONO_P';
      portToSocket[`${node.id}:MONO_N`] = 'MONO_N';
    } else if (node.kind === 'power') {
      portToSocket[`${node.id}:VCC`] = `VCC_${vccIdx++ % 6}`;
      portToSocket[`${node.id}:GND`] = `GND_${gndIdx++ % 6}`;
    } else if (node.kind === 'sevenseg_raw') {
      (['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const).forEach((s) => {
        portToSocket[`${node.id}:SEG_${s}`] = `SEG_${s}`;
      });
    } else if (node.kind === 'sevenseg_bcd') {
      (['D', 'C', 'B', 'A'] as const).forEach((b) => {
        portToSocket[`${node.id}:BCD_${b}`] = `BCD_${b}`;
      });
    }
  }

  // Group edges by source socket to intelligently route multi-pin fan-outs via TP1–TP8 tie points
  const bySource = new Map<string, { targetSocket: string; color: string }[]>();
  for (const e of edges) {
    const srcSock = portToSocket[`${e.fromNodeId}:${e.fromPortId}`];
    const dstSock = portToSocket[`${e.toNodeId}:${e.toPortId}`];
    if (!srcSock || !dstSock || srcSock === dstSock) continue;
    const list = bySource.get(srcSock) ?? [];
    if (!list.some((x) => x.targetSocket === dstSock)) {
      list.push({ targetSocket: dstSock, color: e.color });
    }
    bySource.set(srcSock, list);
  }

  let nextTp = 0;

  bySource.forEach((targets, srcSock) => {
    const col = targets[0]?.color || WIRE_COLORS[colorIdx++ % WIRE_COLORS.length];
    const isRail = srcSock.startsWith('VCC_') || srcSock.startsWith('GND_');

    // Use a Tie-Point bus row (TP1..TP8) for clean multi-pin fan-out when >= 2 targets and space allows
    if (!isRail && targets.length >= 2 && targets.length <= TP_HOLES - 1 && nextTp < N_TP) {
      const tp = nextTp++;
      wires.push({
        id: `cw_${nextWireIdx++}`,
        from: srcSock,
        to: `TP_${tp}_0`,
        color: col,
      });
      targets.forEach((t, idx) => {
        wires.push({
          id: `cw_${nextWireIdx++}`,
          from: `TP_${tp}_${idx + 1}`,
          to: t.targetSocket,
          color: t.color || col,
        });
      });
    } else {
      targets.forEach((t) => {
        wires.push({
          id: `cw_${nextWireIdx++}`,
          from: srcSock,
          to: t.targetSocket,
          color: t.color || col,
        });
      });
    }
  });

  return { ics, wires, inStates, nodeToIcId, portToSocket };
}

// ── Pre-arranged Fusion-style System Flow Presets ────────────────────────────
function mkEdge(
  id: string,
  fromNodeId: string,
  fromPortId: string,
  toNodeId: string,
  toPortId: string,
  color: string
): FlowEdge {
  return { id, fromNodeId, fromPortId, toNodeId, toPortId, color };
}

export const FLOW_PRESETS: FlowPreset[] = [
  {
    id: 'full_adder',
    label: 'Exp 2: Full Adder Flow (7486 + 7408 + 7432)',
    description: 'Two-stage XOR sum path and AND-OR carry path with live A, B, Cin switches.',
    nodes: [
      { id: 'sw0', kind: 'switch', x: 30, y: 60, title: 'Input A', switchIndex: 0, value: 1 },
      { id: 'sw1', kind: 'switch', x: 30, y: 190, title: 'Input B', switchIndex: 1, value: 1 },
      { id: 'sw2', kind: 'switch', x: 30, y: 320, title: 'Carry In', switchIndex: 2, value: 0 },
      { id: 'ic_xor', kind: 'ic', x: 290, y: 30, title: '7486 XOR', icType: '7486' },
      { id: 'ic_and', kind: 'ic', x: 290, y: 390, title: '7408 AND', icType: '7408' },
      { id: 'ic_or', kind: 'ic', x: 740, y: 350, title: '7432 OR', icType: '7432' },
      { id: 'led0', kind: 'led', x: 1180, y: 110, title: 'Sum (O0)', ledIndex: 0 },
      { id: 'led1', kind: 'led', x: 1180, y: 410, title: 'Carry (O1)', ledIndex: 1 },
    ],
    edges: [
      mkEdge('fe1', 'sw0', 'out', 'ic_xor', 'p1', '#facc15'),
      mkEdge('fe2', 'sw0', 'out', 'ic_and', 'p1', '#facc15'),
      mkEdge('fe3', 'sw1', 'out', 'ic_xor', 'p2', '#38bdf8'),
      mkEdge('fe4', 'sw1', 'out', 'ic_and', 'p2', '#38bdf8'),
      mkEdge('fe5', 'ic_xor', 'p3', 'ic_xor', 'p4', '#4ade80'),
      mkEdge('fe6', 'ic_xor', 'p3', 'ic_and', 'p4', '#4ade80'),
      mkEdge('fe7', 'sw2', 'out', 'ic_xor', 'p5', '#f472b6'),
      mkEdge('fe8', 'sw2', 'out', 'ic_and', 'p5', '#f472b6'),
      mkEdge('fe9', 'ic_xor', 'p6', 'led0', 'in', '#fb923c'),
      mkEdge('fe10', 'ic_and', 'p3', 'ic_or', 'p1', '#a78bfa'),
      mkEdge('fe11', 'ic_and', 'p6', 'ic_or', 'p2', '#2dd4bf'),
      mkEdge('fe12', 'ic_or', 'p3', 'led1', 'in', '#f87171'),
    ],
  },
  {
    id: 'decade_7490',
    label: 'Exp 4: MOD-10 Counter + 7-Seg (7490 → 7447)',
    description: 'Clock drives 7490 Decade Counter → 7447 BCD Decoder → live 7-Segment & LEDs.',
    autoStartClock: true,
    nodes: [
      { id: 'clk', kind: 'clock', x: 30, y: 60, title: 'Clock Gen' },
      { id: 'pwr', kind: 'power', x: 30, y: 330, title: 'Power Rail' },
      { id: 'ic_cnt', kind: 'ic', x: 290, y: 50, title: '7490 Counter', icType: '7490' },
      { id: 'ic_dec', kind: 'ic', x: 740, y: 40, title: '7447 Decoder', icType: '7447' },
      { id: 'seg1', kind: 'sevenseg_raw', x: 1180, y: 30, title: 'DIS-1 (7-Seg)' },
      { id: 'led0', kind: 'led', x: 1180, y: 330, title: 'QA (O0)', ledIndex: 0 },
      { id: 'led1', kind: 'led', x: 1180, y: 430, title: 'QB (O1)', ledIndex: 1 },
    ],
    edges: [
      mkEdge('de1', 'clk', 'CLK_0', 'ic_cnt', 'p14', '#4ade80'),
      mkEdge('de2', 'ic_cnt', 'p12', 'ic_cnt', 'p1', '#facc15'),
      mkEdge('de3', 'ic_cnt', 'p12', 'ic_dec', 'p7', '#facc15'),
      mkEdge('de4', 'ic_cnt', 'p12', 'led0', 'in', '#facc15'),
      mkEdge('de5', 'ic_cnt', 'p9', 'ic_dec', 'p1', '#38bdf8'),
      mkEdge('de6', 'ic_cnt', 'p9', 'led1', 'in', '#38bdf8'),
      mkEdge('de7', 'ic_cnt', 'p8', 'ic_dec', 'p2', '#f472b6'),
      mkEdge('de8', 'ic_cnt', 'p11', 'ic_dec', 'p6', '#fb923c'),
      mkEdge('de9', 'pwr', 'GND', 'ic_cnt', 'p2', '#94a3b8'),
      mkEdge('de10', 'pwr', 'GND', 'ic_cnt', 'p3', '#94a3b8'),
      mkEdge('de11', 'pwr', 'GND', 'ic_cnt', 'p6', '#94a3b8'),
      mkEdge('de12', 'pwr', 'GND', 'ic_cnt', 'p7', '#94a3b8'),
      mkEdge('de13', 'ic_dec', 'p13', 'seg1', 'SEG_a', '#f87171'),
      mkEdge('de14', 'ic_dec', 'p12', 'seg1', 'SEG_b', '#fb923c'),
      mkEdge('de15', 'ic_dec', 'p11', 'seg1', 'SEG_c', '#facc15'),
      mkEdge('de16', 'ic_dec', 'p10', 'seg1', 'SEG_d', '#4ade80'),
      mkEdge('de17', 'ic_dec', 'p9', 'seg1', 'SEG_e', '#2dd4bf'),
      mkEdge('de18', 'ic_dec', 'p15', 'seg1', 'SEG_f', '#38bdf8'),
      mkEdge('de19', 'ic_dec', 'p14', 'seg1', 'SEG_g', '#a78bfa'),
    ],
  },
  {
    id: 'adder_7483',
    label: 'Exp 3: 4-Bit Binary Adder Flow (7483 → BCD)',
    description: '4-bit parallel adder feeding both live BCD Hex display and Carry output.',
    nodes: [
      { id: 'sw0', kind: 'switch', x: 30, y: 40, title: 'A1 (LSB)', switchIndex: 0, value: 1 },
      { id: 'sw1', kind: 'switch', x: 30, y: 145, title: 'A2', switchIndex: 1, value: 1 },
      { id: 'sw4', kind: 'switch', x: 30, y: 260, title: 'B1 (LSB)', switchIndex: 4, value: 0 },
      { id: 'sw5', kind: 'switch', x: 30, y: 365, title: 'B2', switchIndex: 5, value: 1 },
      { id: 'ic_add', kind: 'ic', x: 310, y: 50, title: '7483 4-Bit Adder', icType: '7483' },
      { id: 'bcd', kind: 'sevenseg_bcd', x: 790, y: 60, title: 'Sum (DIS-2 BCD)' },
      { id: 'led4', kind: 'led', x: 790, y: 320, title: 'Carry C4 (O4)', ledIndex: 4 },
    ],
    edges: [
      mkEdge('ae1', 'sw0', 'out', 'ic_add', 'p10', '#facc15'),
      mkEdge('ae2', 'sw1', 'out', 'ic_add', 'p8', '#38bdf8'),
      mkEdge('ae3', 'sw4', 'out', 'ic_add', 'p11', '#4ade80'),
      mkEdge('ae4', 'sw5', 'out', 'ic_add', 'p7', '#f472b6'),
      mkEdge('ae5', 'ic_add', 'p9', 'bcd', 'BCD_A', '#facc15'),
      mkEdge('ae6', 'ic_add', 'p6', 'bcd', 'BCD_B', '#38bdf8'),
      mkEdge('ae7', 'ic_add', 'p2', 'bcd', 'BCD_C', '#4ade80'),
      mkEdge('ae8', 'ic_add', 'p15', 'bcd', 'BCD_D', '#fb923c'),
      mkEdge('ae9', 'ic_add', 'p14', 'led4', 'in', '#f87171'),
    ],
  },
  {
    id: 'decoder_74138',
    label: 'Exp 5: 3-to-8 Line Decoder Flow (74138)',
    description: '3-bit address switches selecting active-LOW decoded output lines.',
    nodes: [
      { id: 'sw0', kind: 'switch', x: 30, y: 40, title: 'Addr A0', switchIndex: 0, value: 0 },
      { id: 'sw1', kind: 'switch', x: 30, y: 150, title: 'Addr A1', switchIndex: 1, value: 1 },
      { id: 'sw2', kind: 'switch', x: 30, y: 260, title: 'Addr A2', switchIndex: 2, value: 0 },
      { id: 'pwr', kind: 'power', x: 30, y: 370, title: 'Power Rail' },
      { id: 'ic_dec', kind: 'ic', x: 310, y: 60, title: '74138 Decoder', icType: '74138' },
      { id: 'led0', kind: 'led', x: 780, y: 40, title: '/Y0 (O0)', ledIndex: 0 },
      { id: 'led1', kind: 'led', x: 780, y: 145, title: '/Y1 (O1)', ledIndex: 1 },
      { id: 'led2', kind: 'led', x: 780, y: 250, title: '/Y2 (O2)', ledIndex: 2 },
      { id: 'led3', kind: 'led', x: 780, y: 355, title: '/Y3 (O3)', ledIndex: 3 },
    ],
    edges: [
      mkEdge('dce1', 'sw0', 'out', 'ic_dec', 'p1', '#facc15'),
      mkEdge('dce2', 'sw1', 'out', 'ic_dec', 'p2', '#38bdf8'),
      mkEdge('dce3', 'sw2', 'out', 'ic_dec', 'p3', '#4ade80'),
      mkEdge('dce4', 'pwr', 'GND', 'ic_dec', 'p4', '#94a3b8'),
      mkEdge('dce5', 'pwr', 'GND', 'ic_dec', 'p5', '#94a3b8'),
      mkEdge('dce6', 'pwr', 'VCC', 'ic_dec', 'p6', '#ef4444'),
      mkEdge('dce7', 'ic_dec', 'p15', 'led0', 'in', '#f472b6'),
      mkEdge('dce8', 'ic_dec', 'p14', 'led1', 'in', '#fb923c'),
      mkEdge('dce9', 'ic_dec', 'p13', 'led2', 'in', '#a78bfa'),
      mkEdge('dce10', 'ic_dec', 'p12', 'led3', 'in', '#2dd4bf'),
    ],
  },
  {
    id: 'jk_mod4',
    label: 'Exp 7: MOD-4 Ripple Counter Flow (7476)',
    description: 'Cascaded Dual JK flip-flop counter driving BCD display and LEDs.',
    autoStartClock: true,
    nodes: [
      { id: 'clk', kind: 'clock', x: 30, y: 50, title: 'Clock Gen' },
      { id: 'pwr', kind: 'power', x: 30, y: 320, title: 'Power Rail' },
      { id: 'ic_jk', kind: 'ic', x: 310, y: 40, title: '7476 Dual JK-FF', icType: '7476' },
      { id: 'bcd', kind: 'sevenseg_bcd', x: 790, y: 50, title: 'Count (BCD)' },
      { id: 'led0', kind: 'led', x: 790, y: 300, title: 'Q0 (O0)', ledIndex: 0 },
      { id: 'led1', kind: 'led', x: 790, y: 405, title: 'Q1 (O1)', ledIndex: 1 },
    ],
    edges: [
      mkEdge('jk1', 'clk', 'CLK_0', 'ic_jk', 'p1', '#4ade80'),
      mkEdge('jk2', 'pwr', 'VCC', 'ic_jk', 'p4', '#ef4444'),
      mkEdge('jk3', 'pwr', 'VCC', 'ic_jk', 'p16', '#ef4444'),
      mkEdge('jk4', 'pwr', 'VCC', 'ic_jk', 'p9', '#ef4444'),
      mkEdge('jk5', 'pwr', 'VCC', 'ic_jk', 'p12', '#ef4444'),
      mkEdge('jk6', 'ic_jk', 'p15', 'ic_jk', 'p6', '#facc15'),
      mkEdge('jk7', 'ic_jk', 'p15', 'led0', 'in', '#facc15'),
      mkEdge('jk8', 'ic_jk', 'p15', 'bcd', 'BCD_A', '#facc15'),
      mkEdge('jk9', 'ic_jk', 'p11', 'led1', 'in', '#38bdf8'),
      mkEdge('jk10', 'ic_jk', 'p11', 'bcd', 'BCD_B', '#38bdf8'),
    ],
  },
];
