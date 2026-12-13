export type FlowNodeKind =
  | 'switch'
  | 'clock'
  | 'power'
  | 'ic'
  | 'led'
  | 'sevenseg_raw'
  | 'sevenseg_bcd';

export interface FlowPort {
  id: string;
  label: string;
  sublabel?: string;
  direction: 'in' | 'out';
  pinNumber?: number;
  role?: 'in' | 'out' | 'pwr' | 'gnd' | 'clk' | 'ctrl' | 'nc';
}

export interface FlowNode {
  id: string;
  kind: FlowNodeKind;
  x: number;
  y: number;
  title: string;
  /** For IC nodes: '7408', '7486', etc. */
  icType?: string;
  /** For switch nodes: assigned switch index S0..S15 */
  switchIndex?: number;
  /** For LED nodes: assigned output index O0..O15 */
  ledIndex?: number;
  /** Local toggle value for switch nodes */
  value?: number;
}

export interface FlowEdge {
  id: string;
  fromNodeId: string;
  fromPortId: string;
  toNodeId: string;
  toPortId: string;
  color: string;
}

export interface FlowPreset {
  id: string;
  label: string;
  description: string;
  autoStartClock?: boolean;
  nodes: FlowNode[];
  edges: FlowEdge[];
}
