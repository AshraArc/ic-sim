import React from 'react';
import { PatchSocket, SocketHandlers } from './PatchSocket';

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
const BCD_KEYS: ('D' | 'C' | 'B' | 'A')[] = ['D', 'C', 'B', 'A'];

const SegSvg: React.FC<{ litMap: Record<string, boolean> }> = ({ litMap }) => {
  const segClass = (k: string) =>
    litMap[k]
      ? 'fill-[#ff2e2e] [filter:drop-shadow(0_0_5px_rgba(255,46,46,0.85))]'
      : 'fill-[#23191b]';

  return (
    <svg className="block h-[62px] w-[40px]" viewBox="0 0 50 80" aria-hidden="true">
      <polygon className={`transition-colors duration-75 ${segClass('a')}`} points="10,4 40,4 36,10 14,10" />
      <polygon className={`transition-colors duration-75 ${segClass('b')}`} points="42,6 46,10 44,36 39,39 36,34 38,12" />
      <polygon className={`transition-colors duration-75 ${segClass('c')}`} points="40,42 44,45 42,70 38,74 34,68 36,46" />
      <polygon className={`transition-colors duration-75 ${segClass('d')}`} points="12,70 34,70 38,76 8,76" />
      <polygon className={`transition-colors duration-75 ${segClass('e')}`} points="8,42 13,46 11,68 6,73 4,69 6,45" />
      <polygon className={`transition-colors duration-75 ${segClass('f')}`} points="10,6 15,12 13,34 8,39 5,36 7,10" />
      <polygon className={`transition-colors duration-75 ${segClass('g')}`} points="11,37 37,37 40,40 37,43 11,43 8,40" />
    </svg>
  );
};

interface SevenSegmentPanelProps {
  powered: boolean;
  segRawStates: Record<'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g', number>;
  segCommonAnode: boolean;
  onToggleSegMode: () => void;
  bcdMonStates: Record<'A' | 'B' | 'C' | 'D', number>;
  wireCountMap: Record<string, number>;
  dragSourcePid: string | null;
  handlers: SocketHandlers;
}

export const SevenSegmentPanel: React.FC<SevenSegmentPanelProps> = ({
  powered,
  segRawStates,
  segCommonAnode,
  onToggleSegMode,
  bcdMonStates,
  wireCountMap,
  dragSourcePid,
  handlers,
}) => {
  const seg1Lit: Record<string, boolean> = {};
  for (const s of SEG_KEYS) {
    const conn = (wireCountMap[`SEG_${s}`] || 0) > 0;
    const val = segRawStates[s];
    seg1Lit[s] = powered && conn && (segCommonAnode ? val === 0 : val === 1);
  }

  const bcdVal =
    (bcdMonStates.A || 0) +
    ((bcdMonStates.B || 0) << 1) +
    ((bcdMonStates.C || 0) << 2) +
    ((bcdMonStates.D || 0) << 3);
  const bcdAnyConn = BCD_KEYS.some((k) => (wireCountMap[`BCD_${k}`] || 0) > 0);
  const hexPattern = BCD_HEX_SEGS[bcdVal] ?? BCD_HEX_SEGS[0];
  const seg2Lit: Record<string, boolean> = {};
  SEG_KEYS.forEach((s, i) => {
    seg2Lit[s] = powered && bcdAnyConn && hexPattern[i] === 1;
  });

  const bcdHexChar = powered && bcdAnyConn ? bcdVal.toString(16).toUpperCase() : '—';

  return (
    <div className="flex items-stretch gap-2.5">
      {/* DIS-1 Raw a..g (for 7447 BCD-to-7-Seg lab) */}
      <div className="flex flex-1 flex-col items-center gap-1.5 rounded border border-emerald-400/15 bg-[#082217] p-2">
        <div className="flex w-full items-center justify-between font-mono text-[10px]">
          <span className="font-semibold text-slate-200">DIS-1 (a–g)</span>
          <button
            type="button"
            onClick={onToggleSegMode}
            title={
              segCommonAnode
                ? 'Common Anode (Active LOW — for IC 7447)'
                : 'Common Cathode (Active HIGH)'
            }
            className="cursor-pointer rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold text-amber-300 transition-colors hover:bg-slate-700"
          >
            {segCommonAnode ? 'CA' : 'CC'}
          </button>
        </div>
        <div className="rounded border border-slate-700 bg-[#09090b] px-2.5 py-1.5 shadow-inner">
          <SegSvg litMap={seg1Lit} />
        </div>
        <div className="flex flex-wrap justify-center gap-1.5">
          {SEG_KEYS.map((s) => {
            const pid = `SEG_${s}`;
            return (
              <div key={s} className="flex flex-col items-center gap-0.5">
                <span className="font-mono text-[9px] font-semibold text-slate-300">{s}</span>
                <PatchSocket
                  pid={pid}
                  wireCount={wireCountMap[pid] || 0}
                  isDragSource={dragSourcePid === pid}
                  isHigh={powered && (wireCountMap[pid] || 0) > 0 && segRawStates[s] === 1}
                  handlers={handlers}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* DIS-2 BCD Hex Monitor */}
      <div className="flex flex-1 flex-col items-center gap-1.5 rounded border border-emerald-400/15 bg-[#082217] p-2">
        <div className="flex w-full items-center justify-between font-mono text-[10px]">
          <span className="font-semibold text-slate-200">DIS-2 BCD</span>
          <span className="font-semibold text-emerald-400">HEX: {bcdHexChar}</span>
        </div>
        <div className="rounded border border-slate-700 bg-[#09090b] px-2.5 py-1.5 shadow-inner">
          <SegSvg litMap={seg2Lit} />
        </div>
        <div className="flex justify-center gap-2 pt-1">
          {BCD_KEYS.map((b) => {
            const pid = `BCD_${b}`;
            return (
              <div key={b} className="flex flex-col items-center gap-0.5">
                <span className="font-mono text-[9px] font-semibold text-slate-300">{b}</span>
                <PatchSocket
                  pid={pid}
                  wireCount={wireCountMap[pid] || 0}
                  isDragSource={dragSourcePid === pid}
                  isHigh={powered && (wireCountMap[pid] || 0) > 0 && bcdMonStates[b] === 1}
                  handlers={handlers}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
