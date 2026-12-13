import { IC_DEFS, IcDefinition } from '../data/icLibrary';
import { IC_REFERENCE_TABLES } from '../data/icReferenceTables';
import { compileFlowToTrainer } from '../engine/flowCompiler';
import {
  MountedIc,
  N_CLK,
  N_IN,
  PatchWire,
  SeqEntry,
  describeSocket,
  runSimulation,
} from '../engine/simulator';
import { FlowEdge, FlowNode } from '../types/flow';
import {
  renderFlowBlockDiagramSvg,
  renderIcPinoutSvg,
  renderTrainerBlockDiagramSvg,
} from './labSheetSvg';

export interface DownloadLabSheetParams {
  workspaceMode: 'flow' | 'trainer';
  flowNodes: FlowNode[];
  flowEdges: FlowEdge[];
  ics: MountedIc[];
  wires: PatchWire[];
  powered: boolean;
  strictPower: boolean;
  inStates: number[];
  outStates: number[];
  experimentTitle: string;
  experimentDescription?: string;
}

const SEQUENTIAL_IC_CODES = new Set(['7474', '7473', '7476', '7490', '7493']);

const SEG_PATTERN_TO_DIGIT: Record<string, string> = {
  '0000001': '0',
  '1001111': '1',
  '0010010': '2',
  '0000110': '3',
  '1001100': '4',
  '0100100': '5',
  '1100000': '6',
  '0001111': '7',
  '0000000': '8',
  '0001100': '9',
};

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function classifySignal(from: string, to: string): { label: string; cls: string } {
  const pair = `${from} ${to}`;
  if (pair.includes('VCC_')) return { label: '+5V Power', cls: 'sig-pwr' };
  if (pair.includes('GND_')) return { label: '0V Ground', cls: 'sig-gnd' };
  if (pair.includes('CLK_') || pair.includes('MONO_')) return { label: 'Clock / Pulse', cls: 'sig-clk' };
  if (pair.includes('IN_')) return { label: 'Logic Input', cls: 'sig-in' };
  if (pair.includes('OUT_') || pair.includes('SEG_') || pair.includes('BCD_')) {
    return { label: 'Logic Output', cls: 'sig-out' };
  }
  return { label: 'Inter-IC Signal', cls: 'sig-net' };
}

function decodeSevenSegCA(seg: Record<'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g', number>): string {
  const key = `${seg.a}${seg.b}${seg.c}${seg.d}${seg.e}${seg.f}${seg.g}`;
  return SEG_PATTERN_TO_DIGIT[key] ?? '—';
}

function formatFlowEndpoint(nodeId: string, portId: string, nodes: FlowNode[]): string {
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) return `${nodeId}:${portId}`;
  if (node.kind === 'ic' && node.icType && portId.startsWith('p')) {
    const pin = parseInt(portId.slice(1), 10);
    const def = IC_DEFS[node.icType];
    const meta = def?.pinInfo[pin];
    return `${node.title} — Pin ${pin}${meta ? ` [${meta.name}]` : ''}`;
  }
  if (node.kind === 'switch') return `${node.title} (S${node.switchIndex ?? 0})`;
  if (node.kind === 'led') return `${node.title} (O${node.ledIndex ?? 0})`;
  return `${node.title} [${portId}]`;
}

function buildSimulatedVerificationHtml(params: {
  ics: MountedIc[];
  wires: PatchWire[];
  inStates: number[];
  switchLabels: Record<number, string>;
  ledLabels: Record<number, string>;
}): string {
  const { ics, wires, inStates, switchLabels, ledLabels } = params;
  if (ics.length === 0 || wires.length === 0) {
    return `<div class="empty-box">Mount at least one IC and connect inputs/outputs to auto-generate a verified circuit truth table.</div>`;
  }

  const usedSwitches = new Set<number>();
  const usedLeds = new Set<number>();
  const usedClocks = new Set<string>();
  let usesSegRaw = false;
  let usesSegBcd = false;

  const scan = (s: string) => {
    if (s.startsWith('IN_')) usedSwitches.add(parseInt(s.split('_')[1], 10));
    else if (s.startsWith('OUT_')) usedLeds.add(parseInt(s.split('_')[1], 10));
    else if (s.startsWith('CLK_') || s === 'MONO_P' || s === 'MONO_N') usedClocks.add(s);
    else if (s.startsWith('SEG_')) usesSegRaw = true;
    else if (s.startsWith('BCD_')) usesSegBcd = true;
  };
  wires.forEach((w) => {
    scan(w.from);
    scan(w.to);
  });

  const swList = Array.from(usedSwitches).sort((a, b) => a - b);
  const ledList = Array.from(usedLeds).sort((a, b) => a - b);
  const hasSeqIc = ics.some((ic) => SEQUENTIAL_IC_CODES.has(ic.type));
  const isClockedSeq = hasSeqIc && usedClocks.size > 0;

  // Case A: Clocked Sequential Circuit -> Generate Clocked State Transition Table (16 pulses)
  if (isClockedSeq && (ledList.length > 0 || usesSegBcd || usesSegRaw)) {
    const seqState: Record<string, SeqEntry> = {};
    const rows: string[] = [];
    const baseClk = Array(N_CLK).fill(0);

    const runStep = (clkHigh: boolean) => {
      const clkStates = baseClk.map((_, i) => (usedClocks.has(`CLK_${i}`) ? (clkHigh ? 1 : 0) : 0));
      const monoPosState = usedClocks.has('MONO_P') ? (clkHigh ? 1 : 0) : 0;
      const monoNegState = usedClocks.has('MONO_N') ? (clkHigh ? 0 : 1) : 1;
      return runSimulation(
        {
          powered: true,
          strictPower: false,
          ics,
          wires,
          inStates: [...inStates],
          clkStates,
          monoPosState,
          monoNegState,
        },
        seqState
      );
    };

    // Initial state before first pulse
    let res = runStep(false);
    const totalPulses = 16;
    for (let pulse = 0; pulse <= totalPulses; pulse++) {
      if (pulse > 0) {
        // Rising edge then falling edge (triggers both +edge 7474 and -edge 7473/7476/7490/7493!)
        runStep(true);
        res = runStep(false);
      }

      const ledCells = ledList
        .map((idx) => `<td class="num ${res.outStates[idx] ? 'cell-hi' : ''}">${res.outStates[idx]}</td>`)
        .join('');

      let extraCells = '';
      if (usesSegBcd) {
        const bcdVal =
          (res.bcdMonStates.D << 3) |
          (res.bcdMonStates.C << 2) |
          (res.bcdMonStates.B << 1) |
          res.bcdMonStates.A;
        extraCells += `<td class="num">${res.bcdMonStates.D}${res.bcdMonStates.C}${res.bcdMonStates.B}${res.bcdMonStates.A} (${bcdVal.toString(16).toUpperCase()})</td>`;
      }
      if (usesSegRaw) {
        extraCells += `<td class="num cell-accent">${decodeSevenSegCA(res.segRawStates)}</td>`;
      }

      // Compute binary/decimal value from LEDs (MSB = highest LED or ordered)
      let decStr = '—';
      if (ledList.length > 0 && ledList.length <= 8) {
        let dec = 0;
        ledList.forEach((idx, bitPos) => {
          if (res.outStates[idx]) dec += 1 << bitPos;
        });
        decStr = String(dec);
      }

      rows.push(
        `<tr>
          <td class="num"><strong>${pulse === 0 ? 'Init (0)' : `Pulse ${pulse}`}</strong></td>
          ${ledCells}
          ${extraCells}
          ${ledList.length > 0 ? `<td class="num">${decStr}</td>` : ''}
        </tr>`
      );
    }

    return `
      <p class="sub-note">Simulated clocked state transition sequence over 16 clock cycles (rising &amp; falling edges applied to ${esc(Array.from(usedClocks).join(', '))} with current switch settings).</p>
      <table class="data-table compact">
        <thead>
          <tr>
            <th>Clock Cycle</th>
            ${ledList.map((i) => `<th>${esc(ledLabels[i] || `O${i}`)}</th>`).join('')}
            ${usesSegBcd ? '<th>DIS-2 BCD</th>' : ''}
            ${usesSegRaw ? '<th>DIS-1 Digit</th>' : ''}
            ${ledList.length > 0 ? '<th>Binary Weight</th>' : ''}
          </tr>
        </thead>
        <tbody>${rows.join('')}</tbody>
      </table>
    `;
  }

  // Case B: Combinational Circuit -> Exhaustive (<=4 inputs) or Representative Test Vectors (>4 inputs)
  if (swList.length > 0 && (ledList.length > 0 || usesSegBcd || usesSegRaw)) {
    const vectors: { bits: number[]; isLive: boolean }[] = [];
    const currentBits = swList.map((idx) => (inStates[idx] ? 1 : 0));

    if (swList.length <= 4) {
      const total = 1 << swList.length;
      for (let mask = 0; mask < total; mask++) {
        const bits = swList.map((_, bitIdx) => (mask >> (swList.length - 1 - bitIdx)) & 1);
        const isLive = bits.every((b, idx) => b === currentBits[idx]);
        vectors.push({ bits, isLive });
      }
    } else {
      // Representative vectors + current live state
      const seen = new Set<string>();
      const pushVec = (bits: number[], isLive = false) => {
        const k = bits.join('');
        if (seen.has(k)) return;
        seen.add(k);
        vectors.push({ bits, isLive });
      };
      pushVec(currentBits, true);
      pushVec(Array(swList.length).fill(0));
      for (let i = 0; i < Math.min(swList.length, 6); i++) {
        const v = Array(swList.length).fill(0);
        v[swList.length - 1 - i] = 1;
        pushVec(v);
      }
      pushVec(swList.map((_, i) => (i % 2 === 0 ? 1 : 0)));
      pushVec(Array(swList.length).fill(1));
    }

    const rowsHtml = vectors
      .map((vec, rIdx) => {
        const simInputs = Array(N_IN).fill(0);
        swList.forEach((swIdx, pos) => {
          simInputs[swIdx] = vec.bits[pos];
        });
        const res = runSimulation(
          {
            powered: true,
            strictPower: false,
            ics,
            wires,
            inStates: simInputs,
            clkStates: Array(N_CLK).fill(0),
            monoPosState: 0,
            monoNegState: 1,
          },
          {}
        );

        const inCells = vec.bits
          .map((b) => `<td class="num ${b ? 'cell-in-hi' : ''}">${b}</td>`)
          .join('');
        const outCells = ledList
          .map((ledIdx) => `<td class="num ${res.outStates[ledIdx] ? 'cell-hi' : ''}">${res.outStates[ledIdx]}</td>`)
          .join('');
        let extra = '';
        if (usesSegBcd) {
          const bcdVal =
            (res.bcdMonStates.D << 3) |
            (res.bcdMonStates.C << 2) |
            (res.bcdMonStates.B << 1) |
            res.bcdMonStates.A;
          extra += `<td class="num">${res.bcdMonStates.D}${res.bcdMonStates.C}${res.bcdMonStates.B}${res.bcdMonStates.A} (${bcdVal.toString(16).toUpperCase()})</td>`;
        }
        if (usesSegRaw) {
          extra += `<td class="num cell-accent">${decodeSevenSegCA(res.segRawStates)}</td>`;
        }

        return `<tr class="${vec.isLive ? 'row-live' : ''}">
          <td class="num">${rIdx + 1}${vec.isLive ? ' <span class="badge-live">LIVE</span>' : ''}</td>
          ${inCells}
          ${outCells}
          ${extra}
        </tr>`;
      })
      .join('');

    const note =
      swList.length <= 4
        ? `Complete ${1 << swList.length}-row verified truth table generated directly by the IC-SIM logic engine across all ${swList.length} connected input switches.`
        : `Representative test vectors (including your active LIVE switch combination) simulated across ${swList.length} connected inputs.`;

    return `
      <p class="sub-note">${note}</p>
      <table class="data-table compact">
        <thead>
          <tr>
            <th>#</th>
            ${swList.map((i) => `<th class="th-in">${esc(switchLabels[i] || `S${i}`)}</th>`).join('')}
            ${ledList.map((i) => `<th class="th-out">${esc(ledLabels[i] || `O${i}`)}</th>`).join('')}
            ${usesSegBcd ? '<th class="th-out">DIS-2 BCD</th>' : ''}
            ${usesSegRaw ? '<th class="th-out">DIS-1 7-Seg</th>' : ''}
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  return `<div class="empty-box">Wire at least one Input Switch (or Clock) and Output LED / 7-Segment Display to auto-generate the live circuit verification table.</div>`;
}

function buildIcReferenceCardsHtml(uniqueIcs: { def: IcDefinition; count: number; instances: number[] }[]): string {
  if (uniqueIcs.length === 0) {
    return `<div class="empty-box">No 74xx ICs are currently present in the circuit.</div>`;
  }

  return uniqueIcs
    .map(({ def, count, instances }) => {
      const ref = IC_REFERENCE_TABLES[def.code];
      const nonStdPower =
        (def.pins === 14 && (def.vcc !== 14 || def.gnd !== 7)) ||
        (def.pins === 16 && (def.vcc !== 16 || def.gnd !== 8));

      const truthHeaders = ref?.truthHeaders ?? def.truthHeaders;
      const truthRows = ref?.truthRows ?? def.truthRows;

      const truthTableHtml = `
        <div class="sub-table-block">
          <div class="sub-table-title">${esc(ref?.truthTitle ?? 'Truth / Function Table')}</div>
          <table class="data-table compact">
            <thead>
              <tr>${truthHeaders.map((h) => `<th>${h}</th>`).join('')}</tr>
            </thead>
            <tbody>
              ${truthRows
                .map(
                  (row) =>
                    `<tr>${row.map((cell) => `<td class="num">${cell}</td>`).join('')}</tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;

      const excitationTableHtml = ref
        ? `
        <div class="sub-table-block">
          <div class="sub-table-title">${esc(ref.excitationTitle)}</div>
          <table class="data-table compact">
            <thead>
              <tr>${ref.excitationHeaders.map((h) => `<th>${h}</th>`).join('')}</tr>
            </thead>
            <tbody>
              ${ref.excitationRows
                .map(
                  (row) =>
                    `<tr>${row.map((cell) => `<td class="num">${cell}</td>`).join('')}</tr>`
                )
                .join('')}
            </tbody>
          </table>
          ${ref.excitationNote ? `<p class="micro-note">${esc(ref.excitationNote)}</p>` : ''}
        </div>
      `
        : '';

      return `
        <article class="ic-ref-card">
          <div class="ic-ref-header">
            <div>
              <div class="ic-ref-title">
                <span class="ic-code-pill">IC ${esc(def.code)}</span>
                <span>${esc(def.full)}</span>
              </div>
              <div class="ic-ref-meta">
                <span><strong>Package:</strong> DIP-${def.pins}</span>
                <span><strong>Qty Used:</strong> ${count} (${instances.map((id) => `IC #${id}`).join(', ')})</span>
                <span class="${nonStdPower ? 'pwr-warn' : ''}"><strong>Power:</strong> VCC = Pin ${def.vcc}, GND = Pin ${def.gnd}${nonStdPower ? ' (Non-Standard!)' : ''}</span>
              </div>
            </div>
            <span class="type-tag">${esc(ref?.icTypeBadge ?? def.category)}</span>
          </div>

          ${
            ref?.booleanExprHtml
              ? `<div class="eq-strip"><span class="eq-label">Characteristic / Boolean Equation:</span> <span class="eq-math">${ref.booleanExprHtml}</span></div>`
              : ''
          }

          <div class="ic-ref-grid">
            <div class="ic-pinout-col">
              <div class="sub-table-title">Top-View Physical Pinout (DIP-${def.pins})</div>
              ${renderIcPinoutSvg(def)}
              <p class="micro-note">${esc(def.desc)}</p>
            </div>
            <div class="ic-tables-col">
              ${truthTableHtml}
              ${excitationTableHtml}
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

export function downloadLabSheet(params: DownloadLabSheetParams) {
  const {
    workspaceMode,
    flowNodes,
    flowEdges,
    ics,
    wires,
    powered,
    strictPower,
    inStates,
    outStates,
    experimentTitle,
    experimentDescription,
  } = params;

  // Determine effective circuit data (supports downloading cleanly from either Flow Designer or Trainer Kit)
  const useFlowCircuit = workspaceMode === 'flow' || (ics.length === 0 && flowNodes.length > 0);
  const compiled = useFlowCircuit ? compileFlowToTrainer(flowNodes, flowEdges) : null;

  const effectiveIcs: MountedIc[] = compiled ? compiled.ics : ics;
  const effectiveWires: PatchWire[] = compiled ? compiled.wires : wires;
  const effectiveInStates: number[] = compiled ? compiled.inStates : inStates;

  const effectiveOutStates: number[] = compiled
    ? runSimulation(
        {
          powered: true,
          strictPower: false,
          ics: compiled.ics,
          wires: compiled.wires,
          inStates: compiled.inStates,
          clkStates: Array(N_CLK).fill(0),
          monoPosState: 0,
          monoNegState: 1,
        },
        {}
      ).outStates
    : outStates;

  const effectivePowered = compiled ? true : powered;
  const cleanTitle = experimentTitle?.trim() || 'Custom Digital Logic Circuit';

  // Friendly labels from Flow nodes if available
  const switchLabels: Record<number, string> = {};
  const ledLabels: Record<number, string> = {};
  flowNodes.forEach((n) => {
    if (n.kind === 'switch' && n.switchIndex != null) {
      switchLabels[n.switchIndex] =
        n.title && n.title !== `SW S${n.switchIndex}` ? `${n.title} (S${n.switchIndex})` : `S${n.switchIndex}`;
    }
    if (n.kind === 'led' && n.ledIndex != null) {
      ledLabels[n.ledIndex] =
        n.title && n.title !== `LED O${n.ledIndex}` ? `${n.title} (O${n.ledIndex})` : `O${n.ledIndex}`;
    }
  });

  // Group unique ICs used
  const icGroupMap = new Map<string, { def: IcDefinition; count: number; instances: number[] }>();
  for (const ic of effectiveIcs) {
    const def = IC_DEFS[ic.type];
    if (!def) continue;
    const existing = icGroupMap.get(ic.type);
    if (existing) {
      existing.count += 1;
      existing.instances.push(ic.id);
    } else {
      icGroupMap.set(ic.type, { def, count: 1, instances: [ic.id] });
    }
  }
  const uniqueIcs = Array.from(icGroupMap.values());

  // Choose best Circuit Design Block Diagram SVG
  const flowMatchesTrainerIcs =
    flowNodes.length > 0 &&
    flowNodes.filter((n) => n.kind === 'ic').length === effectiveIcs.length;
  const diagramSvgHtml =
    useFlowCircuit || flowMatchesTrainerIcs
      ? renderFlowBlockDiagramSvg(flowNodes, flowEdges, cleanTitle)
      : renderTrainerBlockDiagramSvg(effectiveIcs, effectiveWires, cleanTitle);

  // Apparatus / ICs Used BOM Table
  const icBomRowsHtml = uniqueIcs.length
    ? uniqueIcs
        .map(({ def, count, instances }, idx) => {
          const nonStd =
            (def.pins === 14 && (def.vcc !== 14 || def.gnd !== 7)) ||
            (def.pins === 16 && (def.vcc !== 16 || def.gnd !== 8));
          return `<tr>
            <td class="num">${idx + 1}</td>
            <td><strong>74LS${esc(def.code.replace(/^74/, ''))}</strong></td>
            <td>${esc(def.full.replace(/^74LS\d+\s*[—-]\s*/, ''))}</td>
            <td>${esc(def.category)}</td>
            <td class="num">DIP-${def.pins}</td>
            <td class="num"><strong>${count}</strong> <span class="muted">(${instances.map((id) => `#${id}`).join(', ')})</span></td>
            <td class="num ${nonStd ? 'pwr-warn' : ''}">VCC: P${def.vcc}, GND: P${def.gnd}</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="7" class="muted">No 74xx ICs mounted yet.</td></tr>`;

  // Connection Schedule Rows
  const connectionRowsHtml =
    useFlowCircuit && flowEdges.length > 0
      ? flowEdges
          .map((ed, idx) => {
            const fromLabel = formatFlowEndpoint(ed.fromNodeId, ed.fromPortId, flowNodes);
            const toLabel = formatFlowEndpoint(ed.toNodeId, ed.toPortId, flowNodes);
            const sig = classifySignal(
              compiled?.portToSocket[`${ed.fromNodeId}:${ed.fromPortId}`] ?? '',
              compiled?.portToSocket[`${ed.toNodeId}:${ed.toPortId}`] ?? ''
            );
            return `<tr>
              <td class="num">${idx + 1}</td>
              <td><span class="wire-swatch" style="background:${esc(ed.color)}"></span></td>
              <td>${esc(fromLabel)}</td>
              <td>${esc(toLabel)}</td>
              <td><span class="sig-pill ${sig.cls}">${sig.label}</span></td>
            </tr>`;
          })
          .join('')
      : effectiveWires.length > 0
        ? effectiveWires
            .map((w, idx) => {
              const sig = classifySignal(w.from, w.to);
              return `<tr>
                <td class="num">${idx + 1}</td>
                <td><span class="wire-swatch" style="background:${esc(w.color)}"></span></td>
                <td>${esc(describeSocket(w.from, effectiveIcs))}</td>
                <td>${esc(describeSocket(w.to, effectiveIcs))}</td>
                <td><span class="sig-pill ${sig.cls}">${sig.label}</span></td>
              </tr>`;
            })
            .join('')
        : `<tr><td colspan="5" class="muted">No connections wired yet.</td></tr>`;

  // Live Circuit Verification Table (Truth Table or Clocked Sequence)
  const circuitVerificationHtml = buildSimulatedVerificationHtml({
    ics: effectiveIcs,
    wires: effectiveWires,
    inStates: effectiveInStates,
    switchLabels,
    ledLabels,
  });

  // Per-IC Truth Tables, Characteristic Equations, Pinouts & Excitation Tables
  const icRefCardsHtml = buildIcReferenceCardsHtml(uniqueIcs);

  // Active switches & LEDs summary for Section 4B
  const connectedSwSet = new Set<number>();
  const connectedLedSet = new Set<number>();
  effectiveWires.forEach((w) => {
    if (w.from.startsWith('IN_')) connectedSwSet.add(parseInt(w.from.split('_')[1], 10));
    if (w.to.startsWith('IN_')) connectedSwSet.add(parseInt(w.to.split('_')[1], 10));
    if (w.from.startsWith('OUT_')) connectedLedSet.add(parseInt(w.from.split('_')[1], 10));
    if (w.to.startsWith('OUT_')) connectedLedSet.add(parseInt(w.to.split('_')[1], 10));
  });

  const activeSwIndices = connectedSwSet.size > 0
    ? Array.from(connectedSwSet).sort((a, b) => a - b)
    : Array.from({ length: 8 }, (_, i) => i);
  const activeLedIndices = connectedLedSet.size > 0
    ? Array.from(connectedLedSet).sort((a, b) => a - b)
    : Array.from({ length: 8 }, (_, i) => i);

  const hasSeqIc = effectiveIcs.some((ic) => SEQUENTIAL_IC_CODES.has(ic.type));
  const circuitTypeLabel =
    effectiveIcs.length === 0
      ? 'Empty Workbench'
      : hasSeqIc
        ? 'Sequential Logic Circuit'
        : 'Combinational Logic Circuit';

  const autoAim =
    experimentDescription?.trim() ||
    `To design, wire, and verify the operation of "${cleanTitle}" using ${
      uniqueIcs.length > 0
        ? uniqueIcs.map(({ def }) => `IC ${def.code} (${def.shortLabel})`).join(', ')
        : 'TTL 74xx Series ICs'
    } on the IC-SIM Digital Logic Trainer Kit (+5V TTL) and verify its truth / excitation tables.`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>IC-SIM Lab Record — ${esc(cleanTitle)}</title>
<style>
  :root {
    --ink: #0f172a;
    --ink-muted: #475569;
    --border: #cbd5e1;
    --border-strong: #94a3b8;
    --surface: #f8fafc;
    --accent: #0284c7;
    --accent-dark: #0369a1;
    --emerald: #059669;
    --rose: #dc2626;
    --amber: #b45309;
  }
  * { box-sizing: border-box; }
  body {
    font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif;
    color: var(--ink);
    background: #eef2f6;
    margin: 0;
    padding: 24px 16px 48px;
    line-height: 1.5;
    font-size: 13px;
  }
  .action-bar {
    max-width: 960px;
    margin: 0 auto 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: #0f172a;
    color: #f8fafc;
    padding: 10px 16px;
    border-radius: 8px;
    box-shadow: 0 4px 14px rgba(15, 23, 42, 0.16);
  }
  .action-bar .brand {
    font-family: ui-monospace, Consolas, monospace;
    font-weight: 800;
    letter-spacing: 0.04em;
    font-size: 13px;
  }
  .action-bar .brand span { color: #38bdf8; }
  .btn-print {
    background: #0284c7;
    color: #ffffff;
    border: none;
    padding: 7px 14px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-print:hover { background: #0369a1; }

  .sheet {
    max-width: 960px;
    margin: 0 auto;
    background: #ffffff;
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 28px 34px 36px;
    box-shadow: 0 6px 24px rgba(15, 23, 42, 0.07);
  }

  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    border-bottom: 2.5px solid var(--ink);
    padding-bottom: 12px;
    margin-bottom: 14px;
  }
  .header-kicker {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--accent-dark);
    margin-bottom: 3px;
  }
  .header h1 {
    margin: 0;
    font-size: 21px;
    line-height: 1.2;
    letter-spacing: -0.01em;
  }
  .header-sub {
    margin: 4px 0 0;
    font-size: 12.5px;
    color: var(--ink-muted);
  }
  .header-badges {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    flex-shrink: 0;
  }
  .badge {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 11px;
    font-weight: 700;
    padding: 3px 9px;
    border-radius: 4px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
  }
  .badge-on { background: #ecfdf5; border-color: #6ee7b7; color: #047857; }

  .student-meta {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 10px 12px;
    margin-bottom: 16px;
    font-size: 12px;
  }
  .meta-item label {
    display: block;
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-muted);
    margin-bottom: 2px;
  }
  .meta-item .val {
    font-weight: 600;
    color: var(--ink);
  }
  .meta-line {
    border-bottom: 1px dashed var(--border-strong);
    min-height: 17px;
  }

  .aim-box {
    background: #f0f9ff;
    border-left: 3.5px solid var(--accent);
    padding: 10px 14px;
    border-radius: 0 6px 6px 0;
    margin-bottom: 18px;
    font-size: 12.8px;
  }

  h2 {
    font-size: 14.5px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink);
    border-bottom: 1.5px solid var(--border);
    padding-bottom: 5px;
    margin: 24px 0 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 .sec-count {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-muted);
    text-transform: none;
    letter-spacing: 0;
  }

  .sub-note {
    font-size: 12px;
    color: var(--ink-muted);
    margin: 0 0 8px;
  }
  .micro-note {
    font-size: 11px;
    color: var(--ink-muted);
    margin: 6px 0 0;
  }

  .diagram-frame {
    border: 1px solid var(--border-strong);
    border-radius: 7px;
    overflow: hidden;
    background: #f8fafc;
    margin: 8px 0 14px;
    page-break-inside: avoid;
  }
  .diagram-svg {
    display: block;
    width: 100%;
    height: auto;
    max-height: 520px;
  }

  .data-table {
    border-collapse: collapse;
    width: 100%;
    margin: 8px 0 14px;
    font-size: 12px;
  }
  .data-table th, .data-table td {
    border: 1px solid var(--border);
    padding: 6px 9px;
    text-align: left;
    vertical-align: middle;
  }
  .data-table th {
    background: #f1f5f9;
    font-weight: 700;
    color: var(--ink);
    font-size: 11.5px;
  }
  .data-table.compact {
    font-family: ui-monospace, Consolas, 'Courier New', monospace;
    font-size: 11.5px;
  }
  .data-table.compact th, .data-table.compact td {
    padding: 4px 7px;
  }
  .num { text-align: center !important; font-family: ui-monospace, Consolas, monospace; }
  .th-in { background: #e0f2fe !important; color: #075985 !important; text-align: center !important; }
  .th-out { background: #d1fae5 !important; color: #065f46 !important; text-align: center !important; }
  .cell-in-hi { background: #f0f9ff; color: #0369a1; font-weight: 700; }
  .cell-hi { background: #fee2e2; color: #991b1b; font-weight: 700; }
  .cell-accent { background: #fef3c7; color: #92400e; font-weight: 700; }
  .row-live td { background: #fefce8 !important; border-color: #eab308; }
  .badge-live {
    display: inline-block;
    font-size: 9px;
    font-weight: 800;
    background: #ca8a04;
    color: #fff;
    padding: 1px 4px;
    border-radius: 3px;
    vertical-align: middle;
  }
  .muted { color: var(--ink-muted); }
  .pwr-warn { color: #b45309; font-weight: 700; }

  .bar { text-decoration: overline; }

  .ic-ref-card {
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    padding: 14px 16px;
    margin-bottom: 16px;
    background: #ffffff;
    page-break-inside: avoid;
  }
  .ic-ref-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    margin-bottom: 8px;
  }
  .ic-ref-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 700;
  }
  .ic-code-pill {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 12px;
    background: #0f172a;
    color: #38bdf8;
    padding: 2px 8px;
    border-radius: 4px;
  }
  .ic-ref-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    font-size: 11.5px;
    color: var(--ink-muted);
    margin-top: 4px;
  }
  .type-tag {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 10.5px;
    font-weight: 700;
    padding: 3px 8px;
    border-radius: 4px;
    background: #e0f2fe;
    color: #075985;
    white-space: nowrap;
  }
  .eq-strip {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 6px 10px;
    margin-bottom: 12px;
    font-size: 12px;
  }
  .eq-label { font-weight: 700; color: var(--ink-muted); margin-right: 6px; }
  .eq-math { font-family: ui-monospace, Consolas, monospace; font-weight: 700; color: var(--ink); }

  .ic-ref-grid {
    display: grid;
    grid-template-columns: 270px 1fr;
    gap: 16px;
    align-items: start;
  }
  .pinout-svg {
    display: block;
    width: 100%;
    max-width: 270px;
    height: auto;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: #f8fafc;
    padding: 4px;
  }
  .sub-table-block { margin-bottom: 10px; }
  .sub-table-block:last-child { margin-bottom: 0; }
  .sub-table-title {
    font-size: 11.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--accent-dark);
    margin-bottom: 4px;
  }

  .state-panels {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
    margin: 10px 0 14px;
  }
  .state-box {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 10px 12px;
    background: var(--surface);
  }
  .state-box-title {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--ink-muted);
    margin-bottom: 7px;
  }
  .state-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 5px;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 11.5px;
  }
  .state-cell {
    border: 1px solid var(--border);
    padding: 4px 5px;
    text-align: center;
    border-radius: 4px;
    background: #ffffff;
  }
  .state-cell.hi {
    background: #fee2e2;
    border-color: #f87171;
    color: #991b1b;
    font-weight: 700;
  }

  .wire-swatch {
    display: inline-block;
    width: 14px;
    height: 14px;
    border-radius: 3px;
    border: 1px solid rgba(15, 23, 42, 0.25);
    vertical-align: middle;
  }
  .sig-pill {
    display: inline-block;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 10.5px;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 3px;
  }
  .sig-pwr { background: #fee2e2; color: #991b1b; }
  .sig-gnd { background: #e2e8f0; color: #334155; }
  .sig-clk { background: #fef3c7; color: #92400e; }
  .sig-in  { background: #e0f2fe; color: #075985; }
  .sig-out { background: #d1fae5; color: #065f46; }
  .sig-net { background: #f1f5f9; color: #334155; }

  .empty-box {
    border: 1px dashed var(--border-strong);
    border-radius: 6px;
    padding: 14px;
    text-align: center;
    color: var(--ink-muted);
    background: var(--surface);
    font-size: 12px;
  }

  .signoff {
    margin-top: 24px;
    border-top: 1.5px solid var(--border);
    padding-top: 14px;
    page-break-inside: avoid;
  }
  .result-box {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 10px 14px;
    background: var(--surface);
    margin-bottom: 18px;
    font-size: 12.5px;
  }
  .sig-row {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 24px;
    margin-top: 28px;
    font-size: 11.5px;
    color: var(--ink-muted);
  }
  .sig-slot {
    border-top: 1px solid var(--ink);
    padding-top: 5px;
    text-align: center;
    font-weight: 600;
  }

  @media (max-width: 760px) {
    .sheet { padding: 18px 16px; }
    .student-meta { grid-template-columns: repeat(2, 1fr); }
    .ic-ref-grid { grid-template-columns: 1fr; }
    .state-panels { grid-template-columns: 1fr; }
  }

  @media print {
    body { background: #ffffff; padding: 0; font-size: 11.5px; }
    .action-bar { display: none !important; }
    .sheet { border: none; border-radius: 0; box-shadow: none; padding: 8mm 10mm; max-width: 100%; }
    h2 { margin-top: 16px; }
    .ic-ref-card, .diagram-frame, .signoff { page-break-inside: avoid; }
    @page { size: A4 portrait; margin: 10mm; }
  }
</style>
</head>
<body>
  <div class="action-bar">
    <div class="brand"><span>IC-SIM</span> &middot; Digital Logic Laboratory Observation Sheet</div>
    <button class="btn-print" onclick="window.print()">Print / Save as PDF</button>
  </div>

  <main class="sheet">
    <header class="header">
      <div>
        <div class="header-kicker">IC-SIM &middot; B.Tech Digital Electronics &amp; Logic Design Laboratory</div>
        <h1>${esc(cleanTitle)}</h1>
        <p class="header-sub">Circuit Design Record, IC Datasheets, Truth &amp; Excitation Tables, and Live Observation Sheet</p>
      </div>
      <div class="header-badges">
        <span class="badge">${esc(circuitTypeLabel)}</span>
        <span class="badge ${effectivePowered ? 'badge-on' : ''}">Trainer +5V: ${effectivePowered ? 'ON' : 'OFF'}${strictPower ? ' (Strict)' : ''}</span>
      </div>
    </header>

    <section class="student-meta">
      <div class="meta-item"><label>Student Name</label><div class="meta-line"></div></div>
      <div class="meta-item"><label>Roll / USN No.</label><div class="meta-line"></div></div>
      <div class="meta-item"><label>Date &amp; Time</label><div class="val">${esc(new Date().toLocaleString())}</div></div>
      <div class="meta-item"><label>Kit &amp; Source</label><div class="val">BTECH-DL101 (${useFlowCircuit ? 'Flow Designer' : 'Trainer Kit'})</div></div>
    </section>

    <section class="aim-box">
      <strong>Aim:</strong> ${esc(autoAim)}
    </section>

    <h2>1. Apparatus &amp; Integrated Circuits (ICs) Used <span class="sec-count">${effectiveIcs.length} IC instance(s) &middot; ${uniqueIcs.length} unique type(s)</span></h2>
    <table class="data-table">
      <thead>
        <tr>
          <th class="num">#</th>
          <th>IC Number</th>
          <th>Description</th>
          <th>Category</th>
          <th class="num">Package</th>
          <th class="num">Qty (IDs)</th>
          <th class="num">Power Pins</th>
        </tr>
      </thead>
      <tbody>${icBomRowsHtml}</tbody>
    </table>
    <p class="micro-note"><strong>Trainer Kit Peripherals:</strong> +5V Regulated DC Supply, 16 Logic Input Switches (S0–S15), 16 Logic Output LEDs (O0–O15), Clock / Monostable Pulser, Dual 7-Segment Displays, and Patch Cords.</p>

    <h2>2. Circuit Design Block Diagram <span class="sec-count">${useFlowCircuit ? `${flowNodes.length} blocks · ${flowEdges.length} connections` : `${effectiveIcs.length} ICs · ${effectiveWires.length} patch cords`}</span></h2>
    <div class="diagram-frame">
      ${diagramSvgHtml}
    </div>

    <h2>3. Simulated Circuit Verification Table &amp; Live I/O Snapshot <span class="sec-count">${hasSeqIc ? 'State Transition / Sequence' : 'Circuit Truth Table'}</span></h2>
    ${circuitVerificationHtml}

    <div class="state-panels">
      <div class="state-box">
        <div class="state-box-title">Current Input Switch States</div>
        <div class="state-grid">
          ${activeSwIndices
            .map(
              (i) =>
                `<div class="state-cell ${effectiveInStates[i] ? 'hi' : ''}">${esc(switchLabels[i] || `S${i}`)} = ${effectiveInStates[i] ?? 0}</div>`
            )
            .join('')}
        </div>
      </div>
      <div class="state-box">
        <div class="state-box-title">Current Output LED States</div>
        <div class="state-grid">
          ${activeLedIndices
            .map(
              (i) =>
                `<div class="state-cell ${effectiveOutStates[i] && effectivePowered ? 'hi' : ''}">${esc(ledLabels[i] || `O${i}`)} = ${effectivePowered ? (effectiveOutStates[i] ?? 0) : 'OFF'}</div>`
            )
            .join('')}
        </div>
      </div>
    </div>

    <h2>4. IC Pinout Diagrams, Truth Tables &amp; Excitation Tables <span class="sec-count">${uniqueIcs.length} IC reference datasheet(s)</span></h2>
    ${icRefCardsHtml}

    <h2>5. Detailed Circuit Wiring / Patch Cord Schedule <span class="sec-count">${useFlowCircuit && flowEdges.length > 0 ? flowEdges.length : effectiveWires.length} connection(s)</span></h2>
    <table class="data-table compact">
      <thead>
        <tr>
          <th class="num">#</th>
          <th class="num">Color</th>
          <th>Source Terminal</th>
          <th>Target Terminal</th>
          <th>Signal Type</th>
        </tr>
      </thead>
      <tbody>${connectionRowsHtml}</tbody>
    </table>

    <section class="signoff">
      <div class="result-box">
        <strong>Result / Conclusion:</strong> The circuit <em>${esc(cleanTitle)}</em> was designed and implemented using ${
          uniqueIcs.length > 0
            ? uniqueIcs.map(({ def }) => `IC ${def.code}`).join(', ')
            : 'the digital logic trainer kit'
        }. All pin connections, truth tables${hasSeqIc ? ', flip-flop/counter excitation tables, and clocked state transitions' : ', and logic outputs'} were verified successfully on IC-SIM.
      </div>
      <div class="sig-row">
        <div class="sig-slot">Student Signature</div>
        <div class="sig-slot">Lab Instructor / Faculty Signature</div>
        <div class="sig-slot">Marks / Grade Awarded</div>
      </div>
    </section>
  </main>
</body>
</html>`;

  const slug = cleanTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40);

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ic_sim_${slug || 'lab_sheet'}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
