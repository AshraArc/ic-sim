import React from 'react';

export interface SocketHandlers {
  onPinMouseDown: (pid: string, e: React.MouseEvent<HTMLDivElement>) => void;
  onPinMouseUp: (pid: string, e: React.MouseEvent<HTMLDivElement>) => void;
  onPinEnter: (pid: string, e: React.MouseEvent<HTMLDivElement>) => void;
  onPinMove: (pid: string, e: React.MouseEvent<HTMLDivElement>) => void;
  onPinLeave: () => void;
}

interface PatchSocketProps {
  pid: string;
  variant?: 'default' | 'vcc' | 'gnd' | 'clk';
  wireCount: number;
  isDragSource?: boolean;
  isHigh?: boolean;
  isDiagramHighlighted?: boolean;
  handlers: SocketHandlers;
}

export const PatchSocket: React.FC<PatchSocketProps> = ({
  pid,
  variant = 'default',
  wireCount,
  isDragSource = false,
  isHigh = false,
  isDiagramHighlighted = false,
  handlers,
}) => {
  const bgStyle: React.CSSProperties =
    wireCount > 0
      ? { background: 'radial-gradient(circle at center, #fef08a 30%, #eab308 50%, #854d0e 100%)' }
      : variant === 'vcc'
        ? { background: 'radial-gradient(circle at center, #450a0a 35%, #ef4444 48%, #991b1b 100%)' }
        : variant === 'gnd'
          ? { background: 'radial-gradient(circle at center, #030712 35%, #64748b 48%, #334155 100%)' }
          : variant === 'clk'
            ? { background: 'radial-gradient(circle at center, #052e16 35%, #22c55e 48%, #15803d 100%)' }
            : { background: 'radial-gradient(circle at center, #0f172a 35%, #d4af37 46%, #8f6d10 100%)' };

  const ringClass = isDragSource
    ? 'scale-140 ring-2 ring-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.85)]'
    : isDiagramHighlighted
      ? 'scale-145 ring-2 ring-pink-400 shadow-[0_0_14px_rgba(244,114,182,0.9)]'
      : isHigh
        ? 'ring-2 ring-red-500 shadow-[0_0_8px_rgba(239,68,68,0.8)]'
        : 'hover:scale-135 hover:ring-2 hover:ring-yellow-300';

  return (
    <div
      data-pid={pid}
      style={bgStyle}
      onMouseDown={(e) => handlers.onPinMouseDown(pid, e)}
      onMouseUp={(e) => handlers.onPinMouseUp(pid, e)}
      onMouseEnter={(e) => handlers.onPinEnter(pid, e)}
      onMouseMove={(e) => handlers.onPinMove(pid, e)}
      onMouseLeave={handlers.onPinLeave}
      className={`relative z-30 h-[14px] w-[14px] shrink-0 cursor-crosshair rounded-full border border-slate-950 transition-transform duration-100 ${ringClass}`}
    >
      {wireCount > 1 && (
        <span className="pointer-events-none absolute -top-1.5 -right-1.5 rounded bg-sky-600 px-1 font-mono text-[8px] font-bold leading-[11px] text-white border border-slate-950">
          {wireCount}
        </span>
      )}
    </div>
  );
};
