import React from 'react';
import { X, Zap } from 'lucide-react';
import { IC_DEFS } from '../data/icLibrary';
import { MountedIc, icPinId } from '../engine/simulator';
import { PatchSocket, SocketHandlers } from './PatchSocket';

interface IcSocketCardProps {
  ic: MountedIc;
  selected: boolean;
  powered: boolean;
  poweredOk: boolean;
  pinStates: Record<number, number>;
  highlightedPin: number | null;
  wireCountMap: Record<string, number>;
  dragSourcePid: string | null;
  onSelect: (id: number) => void;
  onRemove: (id: number) => void;
  onAutoWirePower: (id: number) => void;
  handlers: SocketHandlers;
}

export const IcSocketCard: React.FC<IcSocketCardProps> = ({
  ic,
  selected,
  powered,
  poweredOk,
  pinStates,
  highlightedPin,
  wireCountMap,
  dragSourcePid,
  onSelect,
  onRemove,
  onAutoWirePower,
  handlers,
}) => {
  const def = IC_DEFS[ic.type];
  if (!def) return null;
  const half = def.pins / 2;
  const rows = Array.from({ length: half }, (_, i) => ({
    pL: i + 1,
    pR: def.pins - i,
  }));

  return (
    <div
      onClick={(e) => {
        if ((e.target as HTMLElement).dataset.pid) return;
        onSelect(ic.id);
      }}
      className={`inline-flex cursor-pointer flex-col items-center rounded-lg border-2 bg-[#16202a] px-2.5 pt-2 pb-2.5 shadow-lg transition-colors duration-150 ${
        selected
          ? 'border-sky-400 shadow-[0_0_0_2px_rgba(56,189,248,0.28)]'
          : 'border-slate-600 hover:border-slate-400'
      }`}
    >
      {/* ZIF Socket Header Bar */}
      <div className="mb-1.5 flex w-full items-center justify-between gap-1.5">
        <span className="font-mono text-[10px] font-bold text-sky-300">IC#{ic.id}</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onAutoWirePower(ic.id);
          }}
          title={`Auto-wire Pin ${def.vcc} (+5V VCC) & Pin ${def.gnd} (0V GND)`}
          className={`flex cursor-pointer items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold transition-colors ${
            !powered
              ? 'border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700'
              : poweredOk
                ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-300 hover:bg-emerald-900'
                : 'border-red-400/70 bg-red-950 text-red-200 hover:bg-red-900'
          }`}
        >
          <Zap className="h-2.5 w-2.5" />
          {!powered ? '+5V/0V' : poweredOk ? 'PWR OK' : 'NO VCC/GND'}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(ic.id);
          }}
          title="Unmount IC from ZIF socket"
          className="flex h-4 w-4 cursor-pointer items-center justify-center rounded bg-red-700/80 text-white transition-colors hover:bg-red-600"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      {/* DIP Package + Pin Rows */}
      <div className="flex items-stretch gap-1">
        {/* Left Pin Column */}
        <div className="flex flex-col gap-[3px]">
          {rows.map(({ pL }) => {
            const info = def.pinInfo[pL];
            const pid = icPinId(ic.id, pL);
            const variant =
              info.role === 'pwr' ? 'vcc' : info.role === 'gnd' ? 'gnd' : info.role === 'clk' ? 'clk' : 'default';
            const isHi = powered && poweredOk && pinStates[pL] === 1;
            return (
              <div key={pL} className="flex h-[19px] items-center gap-1">
                <span
                  className={`min-w-[30px] text-right font-mono text-[9px] leading-none ${
                    info.role === 'pwr'
                      ? 'font-bold text-red-400'
                      : info.role === 'gnd'
                        ? 'font-bold text-slate-400'
                        : 'text-slate-200'
                  }`}
                >
                  {info.name}
                </span>
                <PatchSocket
                  pid={pid}
                  variant={variant}
                  wireCount={wireCountMap[pid] || 0}
                  isDragSource={dragSourcePid === pid}
                  isHigh={isHi}
                  isDiagramHighlighted={selected && highlightedPin === pL}
                  handlers={handlers}
                />
                <span className="w-[14px] text-right font-mono text-[9px] font-bold text-slate-400">
                  {pL}
                </span>
              </div>
            );
          })}
        </div>

        {/* ZIF Core & Plastic DIP IC Body */}
        <div className="flex items-stretch rounded border border-slate-600 bg-[#25303d] p-[2px]">
          <div className="relative flex min-w-[56px] flex-col items-center justify-center rounded-[3px] border border-slate-700 bg-gradient-to-b from-[#1a1d23] to-[#0c0e12] px-1.5 py-2">
            {/* Orientation Notch */}
            <div className="absolute -top-[1px] h-[7px] w-[16px] rounded-b-full border border-t-0 border-slate-500 bg-[#2a3340]" />
            {/* Pin 1 Marker Dot */}
            <div className="absolute top-2 left-1.5 h-[5px] w-[5px] rounded-full bg-slate-500" />
            <span className="font-mono text-[12px] font-bold tracking-widest text-slate-100 [writing-mode:vertical-rl] rotate-180">
              {def.code}
            </span>
            <span className="mt-1 font-mono text-[8px] font-medium tracking-wider text-sky-400 [writing-mode:vertical-rl] rotate-180">
              {def.shortLabel}
            </span>
          </div>
        </div>

        {/* Right Pin Column */}
        <div className="flex flex-col gap-[3px]">
          {rows.map(({ pR }) => {
            const info = def.pinInfo[pR];
            const pid = icPinId(ic.id, pR);
            const variant =
              info.role === 'pwr' ? 'vcc' : info.role === 'gnd' ? 'gnd' : info.role === 'clk' ? 'clk' : 'default';
            const isHi = powered && poweredOk && pinStates[pR] === 1;
            return (
              <div key={pR} className="flex h-[19px] flex-row-reverse items-center gap-1">
                <span
                  className={`min-w-[30px] text-left font-mono text-[9px] leading-none ${
                    info.role === 'pwr'
                      ? 'font-bold text-red-400'
                      : info.role === 'gnd'
                        ? 'font-bold text-slate-400'
                        : 'text-slate-200'
                  }`}
                >
                  {info.name}
                </span>
                <PatchSocket
                  pid={pid}
                  variant={variant}
                  wireCount={wireCountMap[pid] || 0}
                  isDragSource={dragSourcePid === pid}
                  isHigh={isHi}
                  isDiagramHighlighted={selected && highlightedPin === pR}
                  handlers={handlers}
                />
                <span className="w-[14px] text-left font-mono text-[9px] font-bold text-slate-400">
                  {pR}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
