import { IC_DEFS, IcDefinition, PinRole } from '../data/icLibrary';
import { getIcDipRows, getNodePorts } from '../engine/flowCompiler';
import { MountedIc, PatchWire, parseIcPinId } from '../engine/simulator';
import { FlowEdge, FlowNode } from '../types/flow';

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function roleColor(role?: PinRole): string {
  switch (role) {
    case 'pwr':
      return '#dc2626';
    case 'gnd':
      return '#475569';
    case 'out':
      return '#059669';
    case 'clk':
      return '#d97706';
    case 'ctrl':
      return '#7c3aed';
    case 'nc':
      return '#94a3b8';
    default:
      return '#0284c7';
  }
}

function roleFill(role?: PinRole): string {
  switch (role) {
    case 'pwr':
      return '#fee2e2';
    case 'gnd':
      return '#e2e8f0';
    case 'out':
      return '#d1fae5';
    case 'clk':
      return '#fef3c7';
    case 'ctrl':
      return '#ede9fe';
    case 'nc':
      return '#f1f5f9';
    default:
      return '#e0f2fe';
  }
}

interface NodeGeom {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  ports: Record<string, { x: number; y: number; side: 'left' | 'right' }>;
}

const IC_W = 248;
const STD_W = 148;
const HEADER_H = 28;
const ROW_H = 22;

function computeFlowNodeGeom(node: FlowNode): NodeGeom {
  const ports: Record<string, { x: number; y: number; side: 'left' | 'right' }> = {};
  if (node.kind === 'ic' && node.icType && IC_DEFS[node.icType]) {
    const rows = getIcDipRows(node.icType);
    const h = HEADER_H + 16 + rows.length * ROW_H + 10;
    rows.forEach((row, idx) => {
      const py = node.y + HEADER_H + 16 + idx * ROW_H + ROW_H / 2;
      ports[row.left.id] = { x: node.x, y: py, side: 'left' };
      ports[row.right.id] = { x: node.x + IC_W, y: py, side: 'right' };
    });
    return { id: node.id, x: node.x, y: node.y, w: IC_W, h, ports };
  }

  const { inputs, outputs } = getNodePorts(node);
  const count = Math.max(inputs.length, outputs.length, 1);
  const h = HEADER_H + 10 + count * ROW_H + 8;
  inputs.forEach((p, idx) => {
    const py = node.y + HEADER_H + 10 + idx * ROW_H + ROW_H / 2;
    ports[p.id] = { x: node.x, y: py, side: 'left' };
  });
  outputs.forEach((p, idx) => {
    const py = node.y + HEADER_H + 10 + idx * ROW_H + ROW_H / 2;
    ports[p.id] = { x: node.x + STD_W, y: py, side: 'right' };
  });
  return { id: node.id, x: node.x, y: node.y, w: STD_W, h, ports };
}

function drawFlowNodeSvg(node: FlowNode, geom: NodeGeom): string {
  const { x, y, w, h } = geom;
  const parts: string[] = [];

  if (node.kind === 'ic' && node.icType && IC_DEFS[node.icType]) {
    const def = IC_DEFS[node.icType];
    const rows = getIcDipRows(node.icType);
    // Outer card
    parts.push(
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="#ffffff" stroke="#1e293b" stroke-width="1.6" />`
    );
    // Header band
    parts.push(
      `<path d="M ${x + 7} ${y} H ${x + w - 7} Q ${x + w} ${y} ${x + w} ${y + 7} V ${y + HEADER_H} H ${x} V ${y + 7} Q ${x} ${y} ${x + 7} ${y} Z" fill="#0f172a" />`
    );
    parts.push(
      `<text x="${x + 10}" y="${y + 18}" fill="#f8fafc" font-size="11" font-weight="700" font-family="ui-monospace, Consolas, monospace">${escXml(node.title)}</text>`
    );
    parts.push(
      `<text x="${x + w - 10}" y="${y + 18}" text-anchor="end" fill="#38bdf8" font-size="9.5" font-weight="700" font-family="ui-monospace, Consolas, monospace">DIP-${def.pins}</text>`
    );

    // Center IC notch & spine
    const midX = x + w / 2;
    const bodyTop = y + HEADER_H + 8;
    const bodyH = h - HEADER_H - 14;
    parts.push(
      `<rect x="${midX - 24}" y="${bodyTop}" width="48" height="${bodyH}" rx="4" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="1" />`
    );
    parts.push(
      `<path d="M ${midX - 8} ${bodyTop} A 8 8 0 0 0 ${midX + 8} ${bodyTop}" fill="#ffffff" stroke="#64748b" stroke-width="1.2" />`
    );
    parts.push(
      `<text x="${midX}" y="${bodyTop + bodyH / 2 + 4}" text-anchor="middle" fill="#334155" font-size="10" font-weight="800" font-family="ui-monospace, Consolas, monospace" transform="rotate(-90 ${midX} ${bodyTop + bodyH / 2})">${escXml(def.code)}</text>`
    );

    // Physical DIP rows
    rows.forEach((row, idx) => {
      const py = y + HEADER_H + 16 + idx * ROW_H + ROW_H / 2;
      const lc = roleColor(row.left.role);
      const rc = roleColor(row.right.role);

      // Left pin
      parts.push(
        `<circle cx="${x}" cy="${py}" r="4" fill="${row.left.role === 'nc' ? '#e2e8f0' : lc}" stroke="#ffffff" stroke-width="1.2" />`
      );
      parts.push(
        `<text x="${x + 10}" y="${py + 3.5}" fill="#64748b" font-size="8.5" font-weight="700" font-family="ui-monospace, Consolas, monospace">${row.left.pinNumber}</text>`
      );
      parts.push(
        `<text x="${x + 25}" y="${py + 3.5}" fill="${lc}" font-size="9.5" font-weight="700" font-family="ui-monospace, Consolas, monospace">${escXml(row.left.name)}</text>`
      );

      // Right pin
      parts.push(
        `<circle cx="${x + w}" cy="${py}" r="4" fill="${row.right.role === 'nc' ? '#e2e8f0' : rc}" stroke="#ffffff" stroke-width="1.2" />`
      );
      parts.push(
        `<text x="${x + w - 10}" y="${py + 3.5}" text-anchor="end" fill="#64748b" font-size="8.5" font-weight="700" font-family="ui-monospace, Consolas, monospace">${row.right.pinNumber}</text>`
      );
      parts.push(
        `<text x="${x + w - 28}" y="${py + 3.5}" text-anchor="end" fill="${rc}" font-size="9.5" font-weight="700" font-family="ui-monospace, Consolas, monospace">${escXml(row.right.name)}</text>`
      );
    });

    return parts.join('\n');
  }

  // Non-IC block (Switch, Clock, Power, LED, 7-Segment)
  const palette: Record<string, { header: string; accent: string; badge: string }> = {
    switch: { header: '#0369a1', accent: '#0284c7', badge: 'IN' },
    clock: { header: '#b45309', accent: '#d97706', badge: 'CLK' },
    power: { header: '#b91c1c', accent: '#dc2626', badge: 'PWR' },
    led: { header: '#047857', accent: '#059669', badge: 'OUT' },
    sevenseg_raw: { header: '#9f1239', accent: '#e11d48', badge: '7-SEG' },
    sevenseg_bcd: { header: '#6d28d9', accent: '#7c3aed', badge: 'BCD' },
  };
  const pal = palette[node.kind] ?? { header: '#334155', accent: '#475569', badge: 'BLK' };

  parts.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="#ffffff" stroke="${pal.header}" stroke-width="1.5" />`
  );
  parts.push(
    `<path d="M ${x + 7} ${y} H ${x + w - 7} Q ${x + w} ${y} ${x + w} ${y + 7} V ${y + HEADER_H} H ${x} V ${y + 7} Q ${x} ${y} ${x + 7} ${y} Z" fill="${pal.header}" />`
  );
  parts.push(
    `<text x="${x + 9}" y="${y + 18}" fill="#ffffff" font-size="10.5" font-weight="700" font-family="ui-monospace, Consolas, monospace">${escXml(node.title)}</text>`
  );
  parts.push(
    `<text x="${x + w - 8}" y="${y + 18}" text-anchor="end" fill="#e2e8f0" font-size="8.5" font-weight="700" font-family="ui-monospace, Consolas, monospace">${pal.badge}</text>`
  );

  const { inputs, outputs } = getNodePorts(node);
  inputs.forEach((p, idx) => {
    const py = y + HEADER_H + 10 + idx * ROW_H + ROW_H / 2;
    const c = roleColor(p.role);
    parts.push(`<circle cx="${x}" cy="${py}" r="4" fill="${c}" stroke="#ffffff" stroke-width="1.2" />`);
    parts.push(
      `<text x="${x + 10}" y="${py + 3.5}" fill="#1e293b" font-size="9.5" font-weight="600" font-family="ui-monospace, Consolas, monospace">${escXml(p.label)}</text>`
    );
  });
  outputs.forEach((p, idx) => {
    const py = y + HEADER_H + 10 + idx * ROW_H + ROW_H / 2;
    const c = roleColor(p.role);
    parts.push(`<circle cx="${x + w}" cy="${py}" r="4" fill="${c}" stroke="#ffffff" stroke-width="1.2" />`);
    parts.push(
      `<text x="${x + w - 10}" y="${py + 3.5}" text-anchor="end" fill="#1e293b" font-size="9.5" font-weight="600" font-family="ui-monospace, Consolas, monospace">${escXml(p.label)}</text>`
    );
  });

  return parts.join('\n');
}

function drawBezierEdge(
  a: { x: number; y: number; side: 'left' | 'right' },
  b: { x: number; y: number; side: 'left' | 'right' },
  color: string
): string {
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  const offset = Math.max(46, Math.min(140, dx * 0.45 + dy * 0.14));
  const c1x = a.side === 'left' ? a.x - offset : a.x + offset;
  const c2x = b.side === 'left' ? b.x - offset : b.x + offset;
  const stroke = color || '#0284c7';
  return `<path d="M ${a.x} ${a.y} C ${c1x} ${a.y}, ${c2x} ${b.y}, ${b.x} ${b.y}" fill="none" stroke="${escXml(stroke)}" stroke-width="2.1" stroke-linecap="round" opacity="0.92" />`;
}

/**
 * Renders the Flow Designer circuit as a clean, scalable vector SVG block diagram.
 */
export function renderFlowBlockDiagramSvg(
  nodes: FlowNode[],
  edges: FlowEdge[],
  title: string
): string {
  if (nodes.length === 0) {
    return `<div class="empty-box">No blocks placed in the circuit design canvas.</div>`;
  }

  const geoms = new Map<string, NodeGeom>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    const g = computeFlowNodeGeom(n);
    geoms.set(n.id, g);
    minX = Math.min(minX, g.x);
    minY = Math.min(minY, g.y);
    maxX = Math.max(maxX, g.x + g.w);
    maxY = Math.max(maxY, g.y + g.h);
  }

  const padX = 56;
  const padY = 42;
  const vbX = Math.floor(minX - padX);
  const vbY = Math.floor(minY - padY);
  const vbW = Math.max(640, Math.ceil(maxX - minX + padX * 2));
  const vbH = Math.max(260, Math.ceil(maxY - minY + padY * 2 + 26));

  const edgeSvgs: string[] = [];
  for (const ed of edges) {
    const gFrom = geoms.get(ed.fromNodeId);
    const gTo = geoms.get(ed.toNodeId);
    const pFrom = gFrom?.ports[ed.fromPortId];
    const pTo = gTo?.ports[ed.toPortId];
    if (pFrom && pTo) {
      edgeSvgs.push(drawBezierEdge(pFrom, pTo, ed.color));
    }
  }

  const nodeSvgs = nodes.map((n) => drawFlowNodeSvg(n, geoms.get(n.id)!));

  const tbW = 240;
  const tbH = 24;
  const tbX = vbX + vbW - tbW - 12;
  const tbY = vbY + vbH - tbH - 8;

  return `<svg class="diagram-svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Circuit Design Block Diagram">
    <defs>
      <pattern id="eng-grid" width="24" height="24" patternUnits="userSpaceOnUse">
        <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#e2e8f0" stroke-width="0.7" />
      </pattern>
    </defs>
    <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="#f8fafc" />
    <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="url(#eng-grid)" />
    <rect x="${vbX + 4}" y="${vbY + 4}" width="${vbW - 8}" height="${vbH - 8}" fill="none" stroke="#cbd5e1" stroke-width="1" />
    <g class="edges">${edgeSvgs.join('\n')}</g>
    <g class="nodes">${nodeSvgs.join('\n')}</g>
    <g>
      <rect x="${tbX}" y="${tbY}" width="${tbW}" height="${tbH}" rx="3" fill="#ffffff" stroke="#94a3b8" stroke-width="1" />
      <text x="${tbX + 8}" y="${tbY + 15}" fill="#334155" font-size="9" font-weight="700" font-family="ui-monospace, Consolas, monospace">IC-SIM BLOCK SCHEMATIC &middot; ${escXml(title.slice(0, 26))}</text>
    </g>
  </svg>`;
}

/**
 * Auto-synthesizes a clean 3-tier Block Diagram SVG directly from Trainer Kit mounted ICs and patch wires.
 */
export function renderTrainerBlockDiagramSvg(
  ics: MountedIc[],
  wires: PatchWire[],
  title: string
): string {
  if (ics.length === 0 && wires.length === 0) {
    return `<div class="empty-box">No ICs mounted or patch wires connected on the Trainer Kit.</div>`;
  }

  // Build net connected components so TP tie-points collapse cleanly into direct logical edges
  const adj = new Map<string, Set<string>>();
  const addEdge = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  for (let g = 0; g < 8; g++) {
    for (let h = 1; h < 4; h++) addEdge(`TP_${g}_0`, `TP_${g}_${h}`);
  }
  const wireColorByPair = new Map<string, string>();
  for (const w of wires) {
    addEdge(w.from, w.to);
    wireColorByPair.set(`${w.from}|${w.to}`, w.color);
    wireColorByPair.set(`${w.to}|${w.from}`, w.color);
  }

  // Discover active peripheral sources & sinks referenced by wires
  const usedSwitches = new Set<number>();
  const usedLeds = new Set<number>();
  let usesClock = false;
  let usesPower = false;
  let usesSegRaw = false;
  let usesSegBcd = false;

  const inspectSock = (s: string) => {
    if (s.startsWith('IN_')) usedSwitches.add(parseInt(s.split('_')[1], 10));
    else if (s.startsWith('OUT_')) usedLeds.add(parseInt(s.split('_')[1], 10));
    else if (s.startsWith('CLK_') || s === 'MONO_P' || s === 'MONO_N') usesClock = true;
    else if (s.startsWith('VCC_') || s.startsWith('GND_')) usesPower = true;
    else if (s.startsWith('SEG_')) usesSegRaw = true;
    else if (s.startsWith('BCD_')) usesSegBcd = true;
  };
  wires.forEach((w) => {
    inspectSock(w.from);
    inspectSock(w.to);
  });

  // Synthesize FlowNodes & FlowEdges so we reuse the exact DIP-14/16 renderer!
  const synNodes: FlowNode[] = [];
  const synEdges: FlowEdge[] = [];
  const sockToPort = new Map<string, { nodeId: string; portId: string }>();

  // Column 1: Inputs (x = 40)
  let leftY = 40;
  Array.from(usedSwitches)
    .sort((a, b) => a - b)
    .forEach((sw) => {
      const nid = `syn_sw_${sw}`;
      synNodes.push({ id: nid, kind: 'switch', x: 40, y: leftY, title: `Switch S${sw}`, switchIndex: sw });
      sockToPort.set(`IN_${sw}`, { nodeId: nid, portId: 'out' });
      leftY += 76;
    });
  if (usesClock) {
    synNodes.push({ id: 'syn_clk', kind: 'clock', x: 40, y: leftY, title: 'Clock / Pulser' });
    sockToPort.set('CLK_0', { nodeId: 'syn_clk', portId: 'CLK_0' });
    sockToPort.set('CLK_1', { nodeId: 'syn_clk', portId: 'CLK_1' });
    sockToPort.set('CLK_2', { nodeId: 'syn_clk', portId: 'CLK_2' });
    sockToPort.set('MONO_P', { nodeId: 'syn_clk', portId: 'MONO_P' });
    sockToPort.set('MONO_N', { nodeId: 'syn_clk', portId: 'MONO_N' });
    leftY += 168;
  }
  if (usesPower) {
    synNodes.push({ id: 'syn_pwr', kind: 'power', x: 40, y: leftY, title: '+5V / GND Rail' });
    for (let i = 0; i < 6; i++) {
      sockToPort.set(`VCC_${i}`, { nodeId: 'syn_pwr', portId: 'VCC' });
      sockToPort.set(`GND_${i}`, { nodeId: 'syn_pwr', portId: 'GND' });
    }
    leftY += 104;
  }

  // Column 2: Mounted ICs (grid of up to 2 columns if >2 ICs)
  const icCols = ics.length > 2 ? 2 : 1;
  const colY = Array(icCols).fill(40);
  ics.forEach((ic, idx) => {
    const col = idx % icCols;
    const x = 280 + col * 330;
    const y = colY[col];
    const def = IC_DEFS[ic.type];
    const nid = `syn_ic_${ic.id}`;
    synNodes.push({
      id: nid,
      kind: 'ic',
      x,
      y,
      title: `IC #${ic.id}: ${def ? def.name : ic.type}`,
      icType: ic.type,
    });
    if (def) {
      for (let p = 1; p <= def.pins; p++) {
        sockToPort.set(`IC_${ic.id}_${p}`, { nodeId: nid, portId: `p${p}` });
      }
    }
    colY[col] += (def?.pins === 16 ? 255 : 230);
  });

  // Column 3: Outputs
  const rightX = 280 + icCols * 330 + 20;
  let rightY = 40;
  Array.from(usedLeds)
    .sort((a, b) => a - b)
    .forEach((led) => {
      const nid = `syn_led_${led}`;
      synNodes.push({ id: nid, kind: 'led', x: rightX, y: rightY, title: `LED O${led}`, ledIndex: led });
      sockToPort.set(`OUT_${led}`, { nodeId: nid, portId: 'in' });
      rightY += 76;
    });
  if (usesSegRaw) {
    synNodes.push({ id: 'syn_seg', kind: 'sevenseg_raw', x: rightX, y: rightY, title: 'DIS-1 7-Seg (CA)' });
    (['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const).forEach((s) =>
      sockToPort.set(`SEG_${s}`, { nodeId: 'syn_seg', portId: `SEG_${s}` })
    );
    rightY += 210;
  }
  if (usesSegBcd) {
    synNodes.push({ id: 'syn_bcd', kind: 'sevenseg_bcd', x: rightX, y: rightY, title: 'DIS-2 BCD Hex' });
    (['D', 'C', 'B', 'A'] as const).forEach((b) =>
      sockToPort.set(`BCD_${b}`, { nodeId: 'syn_bcd', portId: `BCD_${b}` })
    );
  }

  // Convert connected nets (skipping pure TP hubs) into clean edges
  const visited = new Set<string>();
  let edgeSeq = 1;
  const addedEdgeKeys = new Set<string>();

  const isDriverSock = (s: string): boolean => {
    if (s.startsWith('IN_') || s.startsWith('CLK_') || s === 'MONO_P' || s === 'MONO_N') return true;
    if (s.startsWith('VCC_') || s.startsWith('GND_')) return true;
    const parsed = parseIcPinId(s);
    if (parsed) {
      const ic = ics.find((x) => x.id === parsed.icId);
      const role = ic ? IC_DEFS[ic.type]?.pinInfo[parsed.pin]?.role : undefined;
      return role === 'out';
    }
    return false;
  };

  adj.forEach((_, start) => {
    if (visited.has(start)) return;
    const stack = [start];
    const comp: string[] = [];
    visited.add(start);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      comp.push(cur);
      adj.get(cur)!.forEach((nxt) => {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      });
    }

    const endpoints = comp.filter((s) => sockToPort.has(s));
    if (endpoints.length < 2) return;

    // Pick net color from first wire touching this component
    let netColor = '#0284c7';
    for (const w of wires) {
      if (comp.includes(w.from) || comp.includes(w.to)) {
        netColor = w.color;
        break;
      }
    }

    const drivers = endpoints.filter(isDriverSock);
    const source = drivers[0] ?? endpoints[0];
    const srcPort = sockToPort.get(source)!;

    for (const target of endpoints) {
      if (target === source) continue;
      const dstPort = sockToPort.get(target)!;
      if (srcPort.nodeId === dstPort.nodeId && srcPort.portId === dstPort.portId) continue;
      const key = `${srcPort.nodeId}:${srcPort.portId}->${dstPort.nodeId}:${dstPort.portId}`;
      if (addedEdgeKeys.has(key)) continue;
      addedEdgeKeys.add(key);
      synEdges.push({
        id: `se_${edgeSeq++}`,
        fromNodeId: srcPort.nodeId,
        fromPortId: srcPort.portId,
        toNodeId: dstPort.nodeId,
        toPortId: dstPort.portId,
        color: netColor,
      });
    }
  });

  return renderFlowBlockDiagramSvg(synNodes, synEdges, title);
}

/**
 * Renders an authentic top-view DIP-14 or DIP-16 IC Pinout Diagram SVG for reference.
 */
export function renderIcPinoutSvg(def: IcDefinition): string {
  const half = def.pins / 2;
  const rowH = 22;
  const bodyW = 94;
  const bodyH = half * rowH + 22;
  const svgW = 316;
  const svgH = bodyH + 24;
  const bodyX = (svgW - bodyW) / 2;
  const bodyY = 12;

  const lines: string[] = [];
  // IC plastic DIP package
  lines.push(
    `<rect x="${bodyX}" y="${bodyY}" width="${bodyW}" height="${bodyH}" rx="6" fill="#1e293b" stroke="#0f172a" stroke-width="1.6" />`
  );
  // Orientation notch
  lines.push(
    `<path d="M ${bodyX + bodyW / 2 - 11} ${bodyY} A 11 11 0 0 0 ${bodyX + bodyW / 2 + 11} ${bodyY}" fill="#f8fafc" stroke="#0f172a" stroke-width="1.4" />`
  );
  // Pin 1 index dot
  lines.push(
    `<circle cx="${bodyX + 12}" cy="${bodyY + 14}" r="3.2" fill="#38bdf8" />`
  );
  // IC Marking
  lines.push(
    `<text x="${svgW / 2}" y="${bodyY + bodyH / 2 - 4}" text-anchor="middle" fill="#f8fafc" font-size="13" font-weight="800" font-family="ui-monospace, Consolas, monospace">74LS${escXml(def.code.replace(/^74/, ''))}</text>`
  );
  lines.push(
    `<text x="${svgW / 2}" y="${bodyY + bodyH / 2 + 12}" text-anchor="middle" fill="#94a3b8" font-size="8.5" font-weight="600" font-family="ui-monospace, Consolas, monospace">${escXml(def.shortLabel)}</text>`
  );
  lines.push(
    `<text x="${svgW / 2}" y="${bodyY + bodyH / 2 + 24}" text-anchor="middle" fill="#64748b" font-size="7.5" font-family="ui-monospace, Consolas, monospace">DIP-${def.pins}</text>`
  );

  for (let i = 0; i < half; i++) {
    const leftPin = i + 1;
    const rightPin = def.pins - i;
    const py = bodyY + 20 + i * rowH;

    const lm = def.pinInfo[leftPin];
    const rm = def.pinInfo[rightPin];
    const lc = roleColor(lm?.role);
    const lf = roleFill(lm?.role);
    const rc = roleColor(rm?.role);
    const rf = roleFill(rm?.role);

    // Left metallic lead & pin number
    lines.push(
      `<rect x="${bodyX - 14}" y="${py - 4}" width="14" height="8" rx="1.5" fill="#cbd5e1" stroke="#475569" stroke-width="0.8" />`
    );
    lines.push(
      `<text x="${bodyX + 10}" y="${py + 3.5}" fill="#e2e8f0" font-size="9" font-weight="700" font-family="ui-monospace, Consolas, monospace">${leftPin}</text>`
    );
    // Left badge & label
    lines.push(
      `<rect x="${bodyX - 96}" y="${py - 8.5}" width="76" height="17" rx="3" fill="${lf}" stroke="${lc}" stroke-width="0.9" />`
    );
    lines.push(
      `<text x="${bodyX - 24}" y="${py + 3.5}" text-anchor="end" fill="${lc}" font-size="9.5" font-weight="700" font-family="ui-monospace, Consolas, monospace">${escXml(lm?.name ?? `P${leftPin}`)}</text>`
    );

    // Right metallic lead & pin number
    lines.push(
      `<rect x="${bodyX + bodyW}" y="${py - 4}" width="14" height="8" rx="1.5" fill="#cbd5e1" stroke="#475569" stroke-width="0.8" />`
    );
    lines.push(
      `<text x="${bodyX + bodyW - 10}" y="${py + 3.5}" text-anchor="end" fill="#e2e8f0" font-size="9" font-weight="700" font-family="ui-monospace, Consolas, monospace">${rightPin}</text>`
    );
    // Right badge & label
    lines.push(
      `<rect x="${bodyX + bodyW + 20}" y="${py - 8.5}" width="76" height="17" rx="3" fill="${rf}" stroke="${rc}" stroke-width="0.9" />`
    );
    lines.push(
      `<text x="${bodyX + bodyW + 24}" y="${py + 3.5}" fill="${rc}" font-size="9.5" font-weight="700" font-family="ui-monospace, Consolas, monospace">${escXml(rm?.name ?? `P${rightPin}`)}</text>`
    );
  }

  return `<svg class="pinout-svg" viewBox="0 0 ${svgW} ${svgH}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escXml(def.full)} Pinout Diagram">
    ${lines.join('\n')}
  </svg>`;
}
