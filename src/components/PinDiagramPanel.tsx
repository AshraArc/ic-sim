import React, { useEffect, useState } from 'react';
import { ArrowRight, Cable, X, Zap } from 'lucide-react';
import { IC_DEFS, PinRole } from '../data/icLibrary';
import { MountedIc } from '../engine/simulator';

export interface HoveredEndpointInfo {
  label: string;
  sublabel?: string;
  icType?: string;
  icId?: number;
  pinNumber?: number;
}

export interface HoveredConnectionInfo {
  color: string;
  from: HoveredEndpointInfo;
  to: HoveredEndpointInfo;
  signal: number | null;
  isSelected?: boolean;
  onClearSelection?: () => void;
}

interface PinDiagramPanelProps {
  open: boolean;
  onClose: () => void;
  selectedIc: MountedIc | null;
  previewType: string;
  focusedPin: number | null;
  onFocusPin: (pin: number | null) => void;
  powered: boolean;
  poweredOk: boolean;
  pinStates: Record<number, number>;
  onAutoWirePower?: (icId: number) => void;
  hoveredConnection?: HoveredConnectionInfo | null;
}

const ROLE_COLOR: Record<PinRole, string> = {
  in: '#0284c7',
  out: '#d97706',
  pwr: '#dc2626',
  gnd: '#475569',
  clk: '#16a34a',
  ctrl: '#7c3aed',
  nc: '#334155',
};

const ROLE_TEXT_CLASS: Record<PinRole, string> = {
  in: 'text-sky-300',
  out: 'text-amber-300',
  pwr: 'text-red-400',
  gnd: 'text-slate-400',
  clk: 'text-emerald-300',
  ctrl: 'text-violet-300',
  nc: 'text-slate-500',
};

export const PinDiagramPanel: React.FC<PinDiagramPanelProps> = ({
  open,
  onClose,
  selectedIc,
  previewType,
  focusedPin,
  onFocusPin,
  powered,
  poweredOk,
  pinStates,
  onAutoWirePower,
  hoveredConnection,
}) => {
  const [preferredEnd, setPreferredEnd] = useState<'from' | 'to' | null>(null);
  const connKey = hoveredConnection
    ? `${hoveredConnection.from.label}|${hoveredConnection.to.label}|${hoveredConnection.isSelected ? 's' : 'h'}`
    : '';
  useEffect(() => {
    setPreferredEnd(null);
  }, [connKey]);

  if (!open) return null;

  // Determine which IC and pin(s) to highlight when hovering or selecting a connection
  const baseIcType = selectedIc ? selectedIc.type : previewType;
  const connEndpoints = hoveredConnection ? [hoveredConnection.from, hoveredConnection.to] : [];

  let activeIcType = baseIcType;
  let activeMountedIcId: number | null = selectedIc ? selectedIc.id : null;
  let connMatchedIc = false;

  if (hoveredConnection) {
    const explicitEp =
      preferredEnd === 'from'
        ? hoveredConnection.from
        : preferredEnd === 'to'
          ? hoveredConnection.to
          : null;
    const matchingCurrent = connEndpoints.find(
      (ep) =>
        ep.icType &&
        ep.icType === baseIcType &&
        (selectedIc == null || ep.icId == null || ep.icId === selectedIc.id)
    );
    const chosenEp =
      (explicitEp?.icType ? explicitEp : null) ??
      matchingCurrent ??
      connEndpoints.find((ep) => !!ep.icType);
    if (chosenEp?.icType && IC_DEFS[chosenEp.icType]) {
      activeIcType = chosenEp.icType;
      activeMountedIcId =
        chosenEp.icId ?? (chosenEp.icType === selectedIc?.type ? selectedIc.id : null);
      connMatchedIc = true;
    }
  }

  const def = IC_DEFS[activeIcType] ?? IC_DEFS['7408'];

  // Collect all pins on the currently displayed IC that belong to the hovered connection
  const connHighlightedPins = new Set<number>();
  if (hoveredConnection && connMatchedIc) {
    for (const ep of connEndpoints) {
      if (
        ep.icType === def.code &&
        ep.pinNumber != null &&
        (activeMountedIcId == null || ep.icId == null || ep.icId === activeMountedIcId)
      ) {
        connHighlightedPins.add(ep.pinNumber);
      }
    }
  }

  const effectiveFocusedPin =
    focusedPin ?? (connHighlightedPins.size > 0 ? Array.from(connHighlightedPins)[0] : null);

  const n = def.pins;
  const half = n / 2;
  const rowH = 25;
  const topPad = 20;
  const bodyW = 96;
  const bodyH = half * rowH + 14;
  const svgW = 304;
  const svgH = bodyH + 34;
  const cx = svgW / 2;
  const bx = cx - bodyW / 2;
  const by = topPad;

  const showingSelectedMountedIc =
    selectedIc != null &&
    selectedIc.type === def.code &&
    (activeMountedIcId == null || activeMountedIcId === selectedIc.id);

  const activePinMeta = effectiveFocusedPin != null ? def.pinInfo[effectiveFocusedPin] : null;
  const activePinVal =
    showingSelectedMountedIc && effectiveFocusedPin != null && powered && poweredOk
      ? pinStates[effectiveFocusedPin]
      : null;

  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-l border-slate-800 bg-[#0d1420] text-slate-100">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800 bg-[#101928] px-4 py-3">
        <div>
          <h2 className="text-sm font-bold tracking-tight text-slate-100">
            IC Pinout &amp; Datasheet
          </h2>
          <p className="text-xs text-slate-400">
            {activeMountedIcId != null
              ? `Mounted IC #${activeMountedIcId}`
              : connMatchedIc
                ? 'Connection Target'
                : 'Library Preview'}{' '}
            · {def.pins}-Pin DIP
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close pin diagram panel"
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded border border-slate-700 bg-slate-800 text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Datasheet Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* Active Connection Readout (Shown live when hovering or selecting any wire/pipe) */}
        {hoveredConnection && (
          <div className="rounded-lg border border-sky-500/50 bg-[#0c1a2e] p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-sky-300">
                <Cable className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {hoveredConnection.isSelected ? 'Selected Connection' : 'Hovered Connection'}
                </span>
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-5 rounded-sm border border-white/20"
                  style={{ backgroundColor: hoveredConnection.color }}
                />
              </div>
              <div className="flex items-center gap-2">
                {hoveredConnection.signal !== null && (
                  <span
                    className={`font-mono text-[11px] font-bold tabular-nums ${
                      hoveredConnection.signal ? 'text-red-400' : 'text-sky-400'
                    }`}
                  >
                    {hoveredConnection.signal ? 'HIGH (1)' : 'LOW (0)'}
                  </span>
                )}
                {hoveredConnection.isSelected && hoveredConnection.onClearSelection && (
                  <button
                    type="button"
                    onClick={hoveredConnection.onClearSelection}
                    title="Deselect connection"
                    aria-label="Deselect connection"
                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded border border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5 font-mono text-[11px]">
              <button
                type="button"
                disabled={!hoveredConnection.from.icType}
                onClick={() => hoveredConnection.from.icType && setPreferredEnd('from')}
                className={`block w-full rounded border px-2.5 py-1.5 text-left transition-colors ${
                  hoveredConnection.from.icType
                    ? activeIcType === hoveredConnection.from.icType &&
                      (activeMountedIcId == null ||
                        hoveredConnection.from.icId == null ||
                        activeMountedIcId === hoveredConnection.from.icId)
                      ? 'cursor-pointer border-sky-500/70 bg-[#0d1f36]'
                      : 'cursor-pointer border-slate-800 bg-[#091220] hover:border-slate-600'
                    : 'cursor-default border-slate-800 bg-[#091220]'
                }`}
              >
                <div className="flex items-center justify-between text-[9px] font-semibold text-slate-400">
                  <span>FROM</span>
                  {hoveredConnection.from.icType && (
                    <span className="text-sky-400">Inspect IC</span>
                  )}
                </div>
                <div className="font-bold text-slate-100">{hoveredConnection.from.label}</div>
                {hoveredConnection.from.sublabel && (
                  <div className="font-sans text-[10px] text-slate-400">
                    {hoveredConnection.from.sublabel}
                  </div>
                )}
              </button>

              <div className="flex justify-center text-sky-400">
                <ArrowRight className="h-3.5 w-3.5 rotate-90" />
              </div>

              <button
                type="button"
                disabled={!hoveredConnection.to.icType}
                onClick={() => hoveredConnection.to.icType && setPreferredEnd('to')}
                className={`block w-full rounded border px-2.5 py-1.5 text-left transition-colors ${
                  hoveredConnection.to.icType
                    ? activeIcType === hoveredConnection.to.icType &&
                      (activeMountedIcId == null ||
                        hoveredConnection.to.icId == null ||
                        activeMountedIcId === hoveredConnection.to.icId)
                      ? 'cursor-pointer border-sky-500/70 bg-[#0d1f36]'
                      : 'cursor-pointer border-slate-800 bg-[#091220] hover:border-slate-600'
                    : 'cursor-default border-slate-800 bg-[#091220]'
                }`}
              >
                <div className="flex items-center justify-between text-[9px] font-semibold text-slate-400">
                  <span>TO</span>
                  {hoveredConnection.to.icType && (
                    <span className="text-sky-400">Inspect IC</span>
                  )}
                </div>
                <div className="font-bold text-slate-100">{hoveredConnection.to.label}</div>
                {hoveredConnection.to.sublabel && (
                  <div className="font-sans text-[10px] text-slate-400">
                    {hoveredConnection.to.sublabel}
                  </div>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Summary Block */}
        <div className="space-y-1.5 border-b border-slate-800 pb-3">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-sm font-bold text-white">{def.full}</h3>
          </div>
          <p className="text-xs leading-relaxed text-slate-300">{def.desc}</p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 font-mono text-[11px] text-slate-400">
            <span>VCC: Pin {def.vcc}</span>
            <span aria-hidden="true">·</span>
            <span>GND: Pin {def.gnd}</span>
            <span aria-hidden="true">·</span>
            <span>{def.category}</span>
          </div>
          {showingSelectedMountedIc && selectedIc && onAutoWirePower && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => onAutoWirePower(selectedIc.id)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-950/80 px-2.5 py-1 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-900"
              >
                <Zap className="h-3.5 w-3.5" />
                Auto-Wire Pin {def.vcc} (+5V) &amp; Pin {def.gnd} (GND)
              </button>
            </div>
          )}
        </div>

        {/* Interactive SVG DIP Package Pinout Diagram */}
        <div className="rounded-lg border border-slate-800 bg-[#090f19] p-2.5">
          <div className="flex justify-center">
            <svg
              width={svgW}
              height={svgH}
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="font-mono select-none"
            >
              {/* DIP Body */}
              <rect
                x={bx}
                y={by}
                width={bodyW}
                height={bodyH}
                rx={6}
                fill="#121826"
                stroke="#475569"
                strokeWidth={1.8}
              />
              {/* Top Orientation Notch */}
              <path
                d={`M ${cx - 12} ${by} A 12 10 0 0 0 ${cx + 12} ${by}`}
                fill="#1e293b"
                stroke="#64748b"
                strokeWidth={1.5}
              />
              {/* Pin 1 Dot */}
              <circle cx={bx + 12} cy={by + 14} r={3.5} fill="#94a3b8" />
              {/* Center Markings */}
              <text
                x={cx}
                y={by + bodyH / 2 - 4}
                textAnchor="middle"
                fill="#f8fafc"
                fontSize={14}
                fontWeight={700}
              >
                {def.code}
              </text>
              <text
                x={cx}
                y={by + bodyH / 2 + 12}
                textAnchor="middle"
                fill="#38bdf8"
                fontSize={9}
                fontWeight={600}
              >
                {def.shortLabel}
              </text>

              {Array.from({ length: half }, (_, i) => {
                const pL = i + 1;
                const pR = n - i;
                const py = by + 18 + i * rowH;
                const infoL = def.pinInfo[pL];
                const infoR = def.pinInfo[pR];
                const connL = connHighlightedPins.has(pL);
                const connR = connHighlightedPins.has(pR);
                const focusL = focusedPin === pL || connL;
                const focusR = focusedPin === pR || connR;
                const valL = showingSelectedMountedIc && powered && poweredOk ? pinStates[pL] : null;
                const valR = showingSelectedMountedIc && powered && poweredOk ? pinStates[pR] : null;

                return (
                  <g key={i}>
                    {/* Left Pin */}
                    <g
                      className="cursor-pointer"
                      onMouseEnter={() => onFocusPin(pL)}
                      onMouseLeave={() => onFocusPin(null)}
                      onClick={() => onFocusPin(pL)}
                    >
                      <rect
                        x={bx - 20}
                        y={py - 7}
                        width={20}
                        height={14}
                        rx={2}
                        fill={connL ? '#38bdf8' : focusL ? '#f472b6' : ROLE_COLOR[infoL.role]}
                        stroke={connL ? '#ffffff' : 'none'}
                        strokeWidth={connL ? 1.4 : 0}
                        opacity={focusL ? 1 : 0.92}
                      />
                      <text
                        x={bx - 10}
                        y={py + 3.5}
                        textAnchor="middle"
                        fill={connL ? '#082f49' : '#ffffff'}
                        fontSize={9}
                        fontWeight={700}
                      >
                        {pL}
                      </text>
                      <text
                        x={bx - 26}
                        y={py + 3.5}
                        textAnchor="end"
                        fill={connL ? '#7dd3fc' : focusL ? '#f9a8d4' : '#e2e8f0'}
                        fontSize={10}
                        fontWeight={700}
                      >
                        {infoL.name}
                      </text>
                      {valL !== null && (
                        <text
                          x={bx + 9}
                          y={py + 3.5}
                          textAnchor="start"
                          fill={valL ? '#f87171' : '#38bdf8'}
                          fontSize={9}
                          fontWeight={700}
                        >
                          {valL}
                        </text>
                      )}
                    </g>

                    {/* Right Pin */}
                    <g
                      className="cursor-pointer"
                      onMouseEnter={() => onFocusPin(pR)}
                      onMouseLeave={() => onFocusPin(null)}
                      onClick={() => onFocusPin(pR)}
                    >
                      <rect
                        x={bx + bodyW}
                        y={py - 7}
                        width={20}
                        height={14}
                        rx={2}
                        fill={connR ? '#38bdf8' : focusR ? '#f472b6' : ROLE_COLOR[infoR.role]}
                        stroke={connR ? '#ffffff' : 'none'}
                        strokeWidth={connR ? 1.4 : 0}
                        opacity={focusR ? 1 : 0.92}
                      />
                      <text
                        x={bx + bodyW + 10}
                        y={py + 3.5}
                        textAnchor="middle"
                        fill={connR ? '#082f49' : '#ffffff'}
                        fontSize={9}
                        fontWeight={700}
                      >
                        {pR}
                      </text>
                      <text
                        x={bx + bodyW + 26}
                        y={py + 3.5}
                        textAnchor="start"
                        fill={connR ? '#7dd3fc' : focusR ? '#f9a8d4' : '#e2e8f0'}
                        fontSize={10}
                        fontWeight={700}
                      >
                        {infoR.name}
                      </text>
                      {valR !== null && (
                        <text
                          x={bx + bodyW - 9}
                          y={py + 3.5}
                          textAnchor="end"
                          fill={valR ? '#f87171' : '#38bdf8'}
                          fontSize={9}
                          fontWeight={700}
                        >
                          {valR}
                        </text>
                      )}
                    </g>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Focused Pin Inspection Readout */}
          <div className="mt-2 min-h-[48px] rounded border border-slate-800 bg-[#0d1624] px-3 py-2 font-mono text-xs">
            {activePinMeta && effectiveFocusedPin != null ? (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sky-300">
                    Pin {effectiveFocusedPin} · {activePinMeta.name} ({activePinMeta.role.toUpperCase()})
                  </span>
                  {activePinVal !== null && (
                    <span
                      className={`font-bold ${activePinVal ? 'text-red-400' : 'text-sky-400'}`}
                    >
                      {activePinVal ? 'HIGH (1)' : 'LOW (0)'}
                    </span>
                  )}
                </div>
                <p className="font-sans text-[11px] text-slate-300">{activePinMeta.desc}</p>
              </div>
            ) : (
              <p className="font-sans text-[11px] text-slate-400">
                Hover over any pin or connection wire to highlight its pin position, function, and
                live logic level.
              </p>
            )}
          </div>
        </div>

        {/* Pin Configuration Table */}
        <div>
          <h4 className="mb-2 text-xs font-bold tracking-wide text-slate-300">
            Pin Configuration
          </h4>
          <div className="overflow-hidden rounded-lg border border-slate-800">
            <table className="w-full border-collapse font-mono text-[11px]">
              <thead className="bg-[#121c2c] text-slate-400">
                <tr>
                  <th className="px-2 py-1.5 text-left font-semibold">Pin</th>
                  <th className="px-2 py-1.5 text-left font-semibold">Sym</th>
                  <th className="px-2 py-1.5 text-left font-semibold">Role</th>
                  <th className="px-2 py-1.5 text-left font-semibold">Function</th>
                  <th className="px-2 py-1.5 text-right font-semibold">Val</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 bg-[#0a101b]">
                {Array.from({ length: n }, (_, idx) => {
                  const p = idx + 1;
                  const info = def.pinInfo[p];
                  const isConnPin = connHighlightedPins.has(p);
                  const isFocused = focusedPin === p || isConnPin;
                  const liveText =
                    !showingSelectedMountedIc || !powered
                      ? '—'
                      : !poweredOk
                        ? 'OFF'
                        : pinStates[p]
                          ? '1'
                          : '0';
                  const liveColor =
                    !showingSelectedMountedIc || !powered
                      ? 'text-slate-500'
                      : !poweredOk
                        ? 'text-red-400'
                        : pinStates[p]
                          ? 'text-red-400 font-bold'
                          : 'text-sky-400 font-bold';

                  return (
                    <tr
                      key={p}
                      onMouseEnter={() => onFocusPin(p)}
                      onMouseLeave={() => onFocusPin(null)}
                      onClick={() => onFocusPin(p)}
                      className={`cursor-pointer transition-colors ${
                        isConnPin
                          ? 'bg-sky-900/70'
                          : isFocused
                            ? 'bg-sky-950/80'
                            : 'hover:bg-slate-800/50'
                      }`}
                    >
                      <td className="px-2 py-1 font-bold tabular-nums text-slate-200">{p}</td>
                      <td className="px-2 py-1 font-bold text-white">{info.name}</td>
                      <td className={`px-2 py-1 text-[10px] font-semibold ${ROLE_TEXT_CLASS[info.role]}`}>
                        {info.role.toUpperCase()}
                      </td>
                      <td className="px-2 py-1 font-sans text-[11px] text-slate-300">
                        {info.desc}
                      </td>
                      <td className={`px-2 py-1 text-right tabular-nums ${liveColor}`}>{liveText}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Truth Table / Functional Reference */}
        <div>
          <h4 className="mb-2 text-xs font-bold tracking-wide text-slate-300">
            Truth Table &amp; Operating Modes
          </h4>
          <div className="overflow-hidden rounded-lg border border-slate-800">
            <table className="w-full border-collapse font-mono text-[11px]">
              <thead className="bg-[#121c2c] text-slate-300">
                <tr>
                  {def.truthHeaders.map((h, i) => (
                    <th key={i} className="px-2.5 py-1.5 text-left font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 bg-[#0a101b] text-slate-200">
                {def.truthRows.map((row, ri) => (
                  <tr key={ri}>
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-2.5 py-1.5">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </aside>
  );
};
