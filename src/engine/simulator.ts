import { IC_DEFS, IcDefinition } from '../data/icLibrary';

export const N_IN = 16;
export const N_OUT = 16;
export const N_TP = 8;
export const TP_HOLES = 4;
export const N_CLK = 4;
export const RAIL_SOCKETS = 6;

export interface MountedIc {
  id: number;
  type: string;
}

export interface PatchWire {
  id: string;
  from: string;
  to: string;
  color: string;
}

export interface SeqEntry {
  q?: number;
  qn?: number;
  prevClk?: number;
  qa?: number;
  qb?: number;
  qc?: number;
  qd?: number;
  prevClkA?: number;
  prevClkB?: number;
}

export interface SimInput {
  powered: boolean;
  strictPower: boolean;
  ics: MountedIc[];
  wires: PatchWire[];
  inStates: number[];
  clkStates: number[];
  monoPosState: number;
  monoNegState: number;
}

export interface SimResult {
  outStates: number[];
  segRawStates: Record<'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g', number>;
  bcdMonStates: Record<'A' | 'B' | 'C' | 'D', number>;
  icPinStates: Record<number, Record<number, number>>;
  icPoweredOk: Record<number, boolean>;
}

const SEG7447: Record<number, number[]> = {
  0: [0, 0, 0, 0, 0, 0, 1],
  1: [1, 0, 0, 1, 1, 1, 1],
  2: [0, 0, 1, 0, 0, 1, 0],
  3: [0, 0, 0, 0, 1, 1, 0],
  4: [1, 0, 0, 1, 1, 0, 0],
  5: [0, 1, 0, 0, 1, 0, 0],
  6: [1, 1, 0, 0, 0, 0, 0],
  7: [0, 0, 0, 1, 1, 1, 1],
  8: [0, 0, 0, 0, 0, 0, 0],
  9: [0, 0, 0, 1, 1, 0, 0],
  10: [1, 1, 1, 0, 0, 1, 0],
  11: [1, 1, 0, 0, 1, 1, 0],
  12: [1, 0, 1, 1, 1, 0, 0],
  13: [0, 1, 1, 0, 1, 0, 0],
  14: [1, 1, 1, 0, 0, 0, 0],
  15: [1, 1, 1, 1, 1, 1, 1],
};

export function icPinId(icId: number, pin: number): string {
  return `IC_${icId}_${pin}`;
}

export function parseIcPinId(pid: string): { icId: number; pin: number } | null {
  if (!pid.startsWith('IC_')) return null;
  const parts = pid.split('_');
  if (parts.length !== 3) return null;
  const icId = parseInt(parts[1], 10);
  const pin = parseInt(parts[2], 10);
  if (Number.isNaN(icId) || Number.isNaN(pin)) return null;
  return { icId, pin };
}

export function describeSocket(pid: string, ics: MountedIc[]): string {
  if (pid.startsWith('VCC_')) return '+5V VCC';
  if (pid.startsWith('GND_')) return '0V GND';
  if (pid.startsWith('IN_')) return `SW S${pid.split('_')[1]}`;
  if (pid.startsWith('OUT_')) return `LED O${pid.split('_')[1]}`;
  if (pid.startsWith('CLK_')) {
    const idx = parseInt(pid.split('_')[1], 10);
    return ['CLK', 'CLK ÷2', 'CLK ÷4', 'CLK ÷8'][idx] ?? `CLK ${idx}`;
  }
  if (pid === 'MONO_P') return 'MONO PULSE +';
  if (pid === 'MONO_N') return 'MONO PULSE −';
  if (pid.startsWith('TP_')) return `BUS TP${parseInt(pid.split('_')[1], 10) + 1}`;
  if (pid.startsWith('SEG_')) return `DIS-1 Seg ${pid.split('_')[1]}`;
  if (pid.startsWith('BCD_')) return `DIS-2 BCD ${pid.split('_')[1]}`;
  const parsed = parseIcPinId(pid);
  if (parsed) {
    const ic = ics.find((x) => x.id === parsed.icId);
    if (ic) {
      const def = IC_DEFS[ic.type];
      const p = def?.pinInfo[parsed.pin];
      return `IC#${ic.id} (${ic.type}) Pin ${parsed.pin}${p ? ` [${p.name}]` : ''}`;
    }
  }
  return pid;
}

function getPinRoleCategory(def: IcDefinition, pin: number): 'power' | 'output' | 'input' | 'nc' {
  const p = def.pinInfo[pin];
  if (!p) return 'nc';
  if (p.role === 'pwr' || p.role === 'gnd') return 'power';
  if (p.role === 'out') return 'output';
  if (p.role === 'nc') return 'nc';
  return 'input';
}

function createDefaultPins(type: string, def: IcDefinition): Record<number, number> {
  const ps: Record<number, number> = {};
  for (let p = 1; p <= def.pins; p++) ps[p] = 0;
  // Standard TTL active-LOW control defaults when left unconnected
  if (type === '7474') {
    ps[1] = 1;
    ps[4] = 1;
    ps[10] = 1;
    ps[13] = 1;
  } else if (type === '7473') {
    ps[2] = 1;
    ps[6] = 1;
  } else if (type === '7476') {
    ps[2] = 1;
    ps[3] = 1;
    ps[7] = 1;
    ps[8] = 1;
  } else if (type === '7447') {
    ps[3] = 1;
    ps[4] = 1;
    ps[5] = 1;
  } else if (type === '74138') {
    ps[6] = 1; // E3 active-high default enabled when unconnected
  }
  return ps;
}

function buildNetMap(wires: PatchWire[]) {
  const graph = new Map<string, Set<string>>();
  const ensure = (id: string) => {
    let s = graph.get(id);
    if (!s) {
      s = new Set<string>();
      graph.set(id, s);
    }
    return s;
  };
  const link = (a: string, b: string) => {
    ensure(a).add(b);
    ensure(b).add(a);
  };

  // Internal tie-point strips shorted horizontally
  for (let g = 0; g < N_TP; g++) {
    for (let h = 1; h < TP_HOLES; h++) {
      link(`TP_${g}_0`, `TP_${g}_${h}`);
    }
  }
  // Internal +5V VCC & 0V GND rails shorted together
  for (let i = 1; i < RAIL_SOCKETS; i++) {
    link('VCC_0', `VCC_${i}`);
    link('GND_0', `GND_${i}`);
  }

  for (const w of wires) {
    link(w.from, w.to);
  }

  const nodeToComp = new Map<string, number>();
  const comps: string[][] = [];
  graph.forEach((_, start) => {
    if (nodeToComp.has(start)) return;
    const stack = [start];
    const nodes: string[] = [];
    const cid = comps.length;
    nodeToComp.set(start, cid);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      nodes.push(cur);
      graph.get(cur)!.forEach((nxt) => {
        if (!nodeToComp.has(nxt)) {
          nodeToComp.set(nxt, cid);
          stack.push(nxt);
        }
      });
    }
    comps.push(nodes);
  });

  return { nodeToComp, comps };
}

export function runSimulation(input: SimInput, seqState: Record<string, SeqEntry>): SimResult {
  const outStates = Array(N_OUT).fill(0);
  const segRawStates: Record<'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g', number> = {
    a: 0,
    b: 0,
    c: 0,
    d: 0,
    e: 0,
    f: 0,
    g: 0,
  };
  const bcdMonStates: Record<'A' | 'B' | 'C' | 'D', number> = { A: 0, B: 0, C: 0, D: 0 };
  const icPinStates: Record<number, Record<number, number>> = {};
  const icPoweredOk: Record<number, boolean> = {};

  if (!input.powered) {
    for (const ic of input.ics) {
      icPinStates[ic.id] = {};
      icPoweredOk[ic.id] = false;
    }
    return { outStates, segRawStates, bcdMonStates, icPinStates, icPoweredOk };
  }

  const nets = buildNetMap(input.wires);
  const icById = new Map<number, { ic: MountedIc; def: IcDefinition }>();

  for (const ic of input.ics) {
    const def = IC_DEFS[ic.type];
    if (!def) continue;
    icById.set(ic.id, { ic, def });

    let pwrOk = true;
    if (input.strictPower) {
      const vc = nets.nodeToComp.get(icPinId(ic.id, def.vcc));
      const gc = nets.nodeToComp.get(icPinId(ic.id, def.gnd));
      if (vc == null || gc == null) {
        pwrOk = false;
      } else {
        const hasVcc = nets.comps[vc].some((n) => n.startsWith('VCC_'));
        const hasGnd = nets.comps[gc].some((n) => n.startsWith('GND_'));
        pwrOk = hasVcc && hasGnd;
      }
    }
    icPoweredOk[ic.id] = pwrOk;
    icPinStates[ic.id] = createDefaultPins(ic.type, def);
  }

  // Snapshot previous clock edges for sequential elements
  const prevSnap: Record<string, { prevClk?: number; prevClkA?: number; prevClkB?: number }> = {};
  for (const ic of input.ics) {
    const def = IC_DEFS[ic.type];
    if (!def) continue;
    def.gates.forEach((g, gi) => {
      const key = `${ic.id}_${gi}`;
      if (g.t === 'DFF' || g.t === 'JKFF') {
        if (!seqState[key]) seqState[key] = { q: 0, qn: 1, prevClk: g.t === 'JKFF' ? 1 : 0 };
        prevSnap[key] = { prevClk: seqState[key].prevClk };
      } else if (g.t === 'CNT90' || g.t === 'CNT93') {
        if (!seqState[key]) {
          seqState[key] = { qa: 0, qb: 0, qc: 0, qd: 0, prevClkA: 1, prevClkB: 1 };
        }
        prevSnap[key] = { prevClkA: seqState[key].prevClkA, prevClkB: seqState[key].prevClkB };
      }
    });
  }

  const fixedVal = (id: string): number | null => {
    if (id.startsWith('VCC_')) return 1;
    if (id.startsWith('GND_')) return 0;
    if (id.startsWith('IN_')) return input.inStates[parseInt(id.split('_')[1], 10)] ?? 0;
    if (id.startsWith('CLK_')) return input.clkStates[parseInt(id.split('_')[1], 10)] ?? 0;
    if (id === 'MONO_P') return input.monoPosState;
    if (id === 'MONO_N') return input.monoNegState;
    return null;
  };

  const buildNetVals = (driven: Map<string, number>) => {
    const m = new Map<number, number>();
    nets.comps.forEach((nodes, cid) => {
      let hi = false;
      let lo = false;
      for (const id of nodes) {
        const v = fixedVal(id);
        if (v === 1) hi = true;
        else if (v === 0) lo = true;
        if (driven.has(id)) {
          if (driven.get(id)) hi = true;
          else lo = true;
        }
      }
      if (hi || lo) m.set(cid, hi ? 1 : 0);
    });
    return m;
  };

  const applyNets = (m: Map<number, number>) => {
    for (const ic of input.ics) {
      const def = IC_DEFS[ic.type];
      if (def) icPinStates[ic.id] = createDefaultPins(ic.type, def);
    }
    outStates.fill(0);
    segRawStates.a = 0;
    segRawStates.b = 0;
    segRawStates.c = 0;
    segRawStates.d = 0;
    segRawStates.e = 0;
    segRawStates.f = 0;
    segRawStates.g = 0;
    bcdMonStates.A = 0;
    bcdMonStates.B = 0;
    bcdMonStates.C = 0;
    bcdMonStates.D = 0;

    m.forEach((val, cid) => {
      for (const id of nets.comps[cid]) {
        if (id.startsWith('OUT_')) {
          outStates[parseInt(id.split('_')[1], 10)] = val;
        } else if (id.startsWith('SEG_')) {
          const segKey = id.split('_')[1] as keyof typeof segRawStates;
          segRawStates[segKey] = val;
        } else if (id.startsWith('BCD_')) {
          const bcdKey = id.split('_')[1] as keyof typeof bcdMonStates;
          bcdMonStates[bcdKey] = val;
        } else {
          const parsed = parseIcPinId(id);
          if (parsed) {
            const entry = icById.get(parsed.icId);
            if (entry && getPinRoleCategory(entry.def, parsed.pin) !== 'power') {
              icPinStates[parsed.icId][parsed.pin] = val;
            }
          }
        }
      }
    });
  };

  const driven = new Map<string, number>();

  // Seed current sequential outputs
  for (const ic of input.ics) {
    if (!icPoweredOk[ic.id]) continue;
    const def = IC_DEFS[ic.type];
    if (!def) continue;
    def.gates.forEach((g, gi) => {
      const st = seqState[`${ic.id}_${gi}`];
      if (!st) return;
      if (g.t === 'DFF' || g.t === 'JKFF') {
        const q = st.q ?? 0;
        const qn = st.qn !== undefined ? st.qn : q ? 0 : 1;
        driven.set(icPinId(ic.id, g.q), q);
        driven.set(icPinId(ic.id, g.qn), qn);
      } else if (g.t === 'CNT90' || g.t === 'CNT93') {
        driven.set(icPinId(ic.id, g.qa), st.qa ?? 0);
        driven.set(icPinId(ic.id, g.qb), st.qb ?? 0);
        driven.set(icPinId(ic.id, g.qc), st.qc ?? 0);
        driven.set(icPinId(ic.id, g.qd), st.qd ?? 0);
      }
    });
  }

  const settleCombinational = () => {
    for (let iter = 0; iter < 16; iter++) {
      applyNets(buildNetVals(driven));
      const next = new Map(driven);
      let changed = false;

      for (const ic of input.ics) {
        if (!icPoweredOk[ic.id]) continue;
        const def = IC_DEFS[ic.type];
        if (!def) continue;
        const ps = icPinStates[ic.id];

        for (const g of def.gates) {
          if (g.t === 'DFF' || g.t === 'JKFF' || g.t === 'CNT90' || g.t === 'CNT93') continue;

          if (g.t === 'ADDER') {
            const A = (ps[10] || 0) + ((ps[8] || 0) << 1) + ((ps[3] || 0) << 2) + ((ps[1] || 0) << 3);
            const B = (ps[11] || 0) + ((ps[7] || 0) << 1) + ((ps[4] || 0) << 2) + ((ps[16] || 0) << 3);
            const sum = A + B + (ps[13] || 0);
            [9, 6, 2, 15, 14].forEach((pin, idx) => {
              const bit = (sum >> idx) & 1;
              const pid = icPinId(ic.id, pin);
              if (next.get(pid) !== bit) {
                next.set(pid, bit);
                changed = true;
              }
            });
          } else if (g.t === 'DEC138') {
            const en = ps[6] === 1 && ps[4] === 0 && ps[5] === 0;
            const addr = (ps[1] || 0) + ((ps[2] || 0) << 1) + ((ps[3] || 0) << 2);
            g.o.forEach((pin, idx) => {
              const o = en && idx === addr ? 0 : 1;
              const pid = icPinId(ic.id, pin);
              if (next.get(pid) !== o) {
                next.set(pid, o);
                changed = true;
              }
            });
          } else if (g.t === 'MUX151') {
            const en = ps[7] === 0;
            const sel = (ps[11] || 0) + ((ps[10] || 0) << 1) + ((ps[9] || 0) << 2);
            const dPins = [4, 3, 2, 1, 15, 14, 13, 12];
            const y = en ? ps[dPins[sel]] || 0 : 0;
            const yn = y ? 0 : 1;
            const pY = icPinId(ic.id, 5);
            const pYn = icPinId(ic.id, 6);
            if (next.get(pY) !== y) {
              next.set(pY, y);
              changed = true;
            }
            if (next.get(pYn) !== yn) {
              next.set(pYn, yn);
              changed = true;
            }
          } else if (g.t === 'BCD47') {
            const val = (ps[7] || 0) + ((ps[1] || 0) << 1) + ((ps[2] || 0) << 2) + ((ps[6] || 0) << 3);
            const lt = ps[3];
            const bi = ps[4];
            const rbi = ps[5];
            let segs: number[];
            if (bi === 0) segs = [1, 1, 1, 1, 1, 1, 1];
            else if (lt === 0) segs = [0, 0, 0, 0, 0, 0, 0];
            else if (val === 0 && rbi === 0) segs = [1, 1, 1, 1, 1, 1, 1];
            else segs = SEG7447[val] ?? [1, 1, 1, 1, 1, 1, 1];
            g.o.forEach((pin, idx) => {
              const pid = icPinId(ic.id, pin);
              if (next.get(pid) !== segs[idx]) {
                next.set(pid, segs[idx]);
                changed = true;
              }
            });
          } else {
            const ins = g.i.map((p) => ps[p] || 0);
            let o = 0;
            if (g.t === 'AND') o = ins.every((v) => v) ? 1 : 0;
            else if (g.t === 'OR') o = ins.some((v) => v) ? 1 : 0;
            else if (g.t === 'NAND') o = ins.every((v) => v) ? 0 : 1;
            else if (g.t === 'NOR') o = ins.some((v) => v) ? 0 : 1;
            else if (g.t === 'XOR') o = ins.reduce((a, b) => a ^ b, 0);
            else if (g.t === 'NOT') o = ins[0] ? 0 : 1;
            const pid = icPinId(ic.id, g.o);
            if (next.get(pid) !== o) {
              next.set(pid, o);
              changed = true;
            }
          }
        }
      }

      next.forEach((v, k) => driven.set(k, v));
      if (!changed) break;
    }
  };

  settleCombinational();
  applyNets(buildNetVals(driven));

  // Sequential evaluation with up to 3 ripple passes (e.g., QA -> CLKB, Q1 -> CLK2)
  for (let pass = 0; pass < 3; pass++) {
    let seqChanged = false;

    for (const ic of input.ics) {
      if (!icPoweredOk[ic.id]) continue;
      const def = IC_DEFS[ic.type];
      if (!def) continue;
      const ps = icPinStates[ic.id];

      def.gates.forEach((g, gi) => {
        const key = `${ic.id}_${gi}`;
        const st = seqState[key];
        const snap = prevSnap[key];
        if (!st || !snap) return;

        if (g.t === 'DFF') {
          const clk = ps[g.clk] || 0;
          const pre = ps[g.pre_n];
          const clr = ps[g.clr_n];
          let nq = st.q ?? 0;
          let nqn = nq ? 0 : 1;
          const rose = pass === 0 ? clk === 1 && snap.prevClk === 0 : clk === 1 && st.prevClk === 0;

          if (pre === 0 && clr === 0) {
            nq = 1;
            nqn = 1;
          } else if (clr === 0) {
            nq = 0;
            nqn = 1;
          } else if (pre === 0) {
            nq = 1;
            nqn = 0;
          } else if (rose) {
            nq = ps[g.d] || 0;
            nqn = nq ? 0 : 1;
          }

          if (nq !== st.q || nqn !== st.qn) seqChanged = true;
          st.q = nq;
          st.qn = nqn;
          st.prevClk = clk;
          driven.set(icPinId(ic.id, g.q), nq);
          driven.set(icPinId(ic.id, g.qn), nqn);
        } else if (g.t === 'JKFF') {
          const clk = ps[g.clk] || 0;
          const pre = g.pre_n ? ps[g.pre_n] : 1;
          const clr = ps[g.clr_n];
          const J = ps[g.j] || 0;
          const K = ps[g.k] || 0;
          let nq = st.q ?? 0;
          let nqn = nq ? 0 : 1;
          const fell = pass === 0 ? clk === 0 && snap.prevClk === 1 : clk === 0 && st.prevClk === 1;

          if (pre === 0 && clr === 0) {
            nq = 1;
            nqn = 1;
          } else if (clr === 0) {
            nq = 0;
            nqn = 1;
          } else if (pre === 0) {
            nq = 1;
            nqn = 0;
          } else if (fell) {
            if (J && K) nq = nq ? 0 : 1;
            else if (J) nq = 1;
            else if (K) nq = 0;
            nqn = nq ? 0 : 1;
          }

          if (nq !== st.q || nqn !== st.qn) seqChanged = true;
          st.q = nq;
          st.qn = nqn;
          st.prevClk = clk;
          driven.set(icPinId(ic.id, g.q), nq);
          driven.set(icPinId(ic.id, g.qn), nqn);
        } else if (g.t === 'CNT90' || g.t === 'CNT93') {
          const clkA = ps[g.clkA] || 0;
          const clkB = ps[g.clkB] || 0;
          const r0 = ps[g.r01] === 1 && ps[g.r02] === 1;
          const r9 = g.t === 'CNT90' && ps[g.r91] === 1 && ps[g.r92] === 1;
          const fellA = pass === 0 ? clkA === 0 && snap.prevClkA === 1 : clkA === 0 && st.prevClkA === 1;
          const fellB = pass === 0 ? clkB === 0 && snap.prevClkB === 1 : clkB === 0 && st.prevClkB === 1;

          let qa = st.qa ?? 0;
          let qb = st.qb ?? 0;
          let qc = st.qc ?? 0;
          let qd = st.qd ?? 0;

          if (r9) {
            qa = 1;
            qb = 0;
            qc = 0;
            qd = 1;
          } else if (r0) {
            qa = 0;
            qb = 0;
            qc = 0;
            qd = 0;
          } else {
            if (fellA) qa = qa ? 0 : 1;
            if (fellB) {
              let v = (qd << 2) | (qc << 1) | qb;
              v = g.t === 'CNT90' ? (v + 1) % 5 : (v + 1) & 7;
              qb = v & 1;
              qc = (v >> 1) & 1;
              qd = (v >> 2) & 1;
            }
          }

          if (qa !== st.qa || qb !== st.qb || qc !== st.qc || qd !== st.qd) seqChanged = true;
          st.qa = qa;
          st.qb = qb;
          st.qc = qc;
          st.qd = qd;
          st.prevClkA = clkA;
          st.prevClkB = clkB;

          driven.set(icPinId(ic.id, g.qa), qa);
          driven.set(icPinId(ic.id, g.qb), qb);
          driven.set(icPinId(ic.id, g.qc), qc);
          driven.set(icPinId(ic.id, g.qd), qd);
        }
      });
    }

    if (!seqChanged) break;
    settleCombinational();
    applyNets(buildNetVals(driven));
  }

  return { outStates, segRawStates, bcdMonStates, icPinStates, icPoweredOk };
}
