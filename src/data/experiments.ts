import { IC_DEFS } from './icLibrary';
import { MountedIc, PatchWire, N_IN } from '../engine/simulator';

export const WIRE_COLORS = [
  '#facc15',
  '#38bdf8',
  '#f472b6',
  '#4ade80',
  '#fb923c',
  '#a78bfa',
  '#f87171',
  '#2dd4bf',
];

export interface LabExperiment {
  id: string;
  label: string;
  instruction: string;
  autoStartClock?: boolean;
  build: () => {
    ics: MountedIc[];
    wires: PatchWire[];
    inStates: number[];
    segCommonAnode: boolean;
  };
}

function makeWireHelper() {
  let colorIdx = 0;
  let wId = 1;
  const wires: PatchWire[] = [];
  const pw = (from: string, to: string, color?: string) => {
    const col = color ?? WIRE_COLORS[colorIdx++ % WIRE_COLORS.length];
    wires.push({ id: `exp_w_${wId++}`, from, to, color: col });
  };
  const wirePower = (ic: MountedIc) => {
    const def = IC_DEFS[ic.type];
    pw(`IC_${ic.id}_${def.vcc}`, 'VCC_0', '#ef4444');
    pw(`IC_${ic.id}_${def.gnd}`, 'GND_0', '#94a3b8');
  };
  return { wires, pw, wirePower };
}

export const LAB_EXPERIMENTS: LabExperiment[] = [
  {
    id: 'basic_gates',
    label: 'Exp 1: Basic Logic Gates (7408 + 7432 + 7404)',
    instruction:
      'Toggle S0 & S1 (AND → O0), S2 & S3 (OR → O1), and S4 (NOT → O2) to verify basic TTL gate truth tables.',
    build: () => {
      const { wires, pw, wirePower } = makeWireHelper();
      const ics: MountedIc[] = [
        { id: 1, type: '7408' },
        { id: 2, type: '7432' },
        { id: 3, type: '7404' },
      ];
      ics.forEach(wirePower);
      pw('IN_0', 'IC_1_1');
      pw('IN_1', 'IC_1_2');
      pw('IC_1_3', 'OUT_0');
      pw('IN_2', 'IC_2_1');
      pw('IN_3', 'IC_2_2');
      pw('IC_2_3', 'OUT_1');
      pw('IN_4', 'IC_3_1');
      pw('IC_3_2', 'OUT_2');
      const inStates = Array(N_IN).fill(0);
      inStates[0] = 1;
      inStates[1] = 1;
      inStates[2] = 1;
      return { ics, wires, inStates, segCommonAnode: true };
    },
  },
  {
    id: 'full_adder',
    label: 'Exp 2: Full Adder (7486 + 7408 + 7432)',
    instruction:
      'Toggle S0 (A), S1 (B), and S2 (Cin) — observe Sum on O0 and Carry-out on O1.',
    build: () => {
      const { wires, pw, wirePower } = makeWireHelper();
      const ics: MountedIc[] = [
        { id: 1, type: '7486' },
        { id: 2, type: '7408' },
        { id: 3, type: '7432' },
      ];
      ics.forEach(wirePower);
      pw('IN_0', 'TP_0_0');
      pw('TP_0_1', 'IC_1_1');
      pw('TP_0_2', 'IC_2_1');

      pw('IN_1', 'TP_1_0');
      pw('TP_1_1', 'IC_1_2');
      pw('TP_1_2', 'IC_2_2');

      pw('IC_1_3', 'TP_2_0');
      pw('TP_2_1', 'IC_1_4');
      pw('TP_2_2', 'IC_2_4');

      pw('IN_2', 'TP_3_0');
      pw('TP_3_1', 'IC_1_5');
      pw('TP_3_2', 'IC_2_5');

      pw('IC_1_6', 'OUT_0');
      pw('IC_2_3', 'IC_3_1');
      pw('IC_2_6', 'IC_3_2');
      pw('IC_3_3', 'OUT_1');

      const inStates = Array(N_IN).fill(0);
      inStates[0] = 1;
      inStates[1] = 1;
      return { ics, wires, inStates, segCommonAnode: true };
    },
  },
  {
    id: 'adder_7483',
    label: 'Exp 3: 4-Bit Binary Adder (7483 + BCD 7-Seg)',
    instruction:
      'Set A = S3..S0, B = S7..S4, Cin = S8 — observe 4-bit Sum on O3..O0 & DIS-2 BCD Hex display, Carry on O4.',
    build: () => {
      const { wires, pw, wirePower } = makeWireHelper();
      const ics: MountedIc[] = [{ id: 1, type: '7483' }];
      wirePower(ics[0]);
      pw('IN_0', 'IC_1_10');
      pw('IN_1', 'IC_1_8');
      pw('IN_2', 'IC_1_3');
      pw('IN_3', 'IC_1_1');
      pw('IN_4', 'IC_1_11');
      pw('IN_5', 'IC_1_7');
      pw('IN_6', 'IC_1_4');
      pw('IN_7', 'IC_1_16');
      pw('IN_8', 'IC_1_13');

      pw('IC_1_9', 'TP_0_0');
      pw('TP_0_1', 'OUT_0');
      pw('TP_0_2', 'BCD_A');
      pw('IC_1_6', 'TP_1_0');
      pw('TP_1_1', 'OUT_1');
      pw('TP_1_2', 'BCD_B');
      pw('IC_1_2', 'TP_2_0');
      pw('TP_2_1', 'OUT_2');
      pw('TP_2_2', 'BCD_C');
      pw('IC_1_15', 'TP_3_0');
      pw('TP_3_1', 'OUT_3');
      pw('TP_3_2', 'BCD_D');
      pw('IC_1_14', 'OUT_4');

      const inStates = Array(N_IN).fill(0);
      // Demo: A = 0011 (3) + B = 0010 (2) = 5
      inStates[0] = 1;
      inStates[1] = 1;
      inStates[5] = 1;
      return { ics, wires, inStates, segCommonAnode: true };
    },
  },
  {
    id: 'decade_7490',
    label: 'Exp 4: MOD-10 Counter + 7-Seg (7490 + 7447)',
    instruction:
      'Press Start Clock (or patch CLK to MONO−) to watch 7490 count 0–9 on O3..O0 and drive 7447 → DIS-1 7-Segment display.',
    autoStartClock: true,
    build: () => {
      const { wires, pw, wirePower } = makeWireHelper();
      const ics: MountedIc[] = [
        { id: 1, type: '7490' },
        { id: 2, type: '7447' },
      ];
      ics.forEach(wirePower);

      pw('CLK_0', 'IC_1_14');
      pw('IC_1_12', 'TP_0_0');
      pw('TP_0_1', 'IC_1_1');
      pw('TP_0_2', 'IC_2_7');
      pw('TP_0_3', 'OUT_0');

      pw('IC_1_9', 'TP_1_0');
      pw('TP_1_1', 'IC_2_1');
      pw('TP_1_2', 'OUT_1');

      pw('IC_1_8', 'TP_2_0');
      pw('TP_2_1', 'IC_2_2');
      pw('TP_2_2', 'OUT_2');

      pw('IC_1_11', 'TP_3_0');
      pw('TP_3_1', 'IC_2_6');
      pw('TP_3_2', 'OUT_3');

      pw('GND_1', 'TP_4_0');
      pw('TP_4_1', 'IC_1_2');
      pw('TP_4_2', 'IC_1_3');
      pw('TP_4_3', 'IC_1_6');
      pw('IC_1_7', 'GND_2');

      pw('IC_2_13', 'SEG_a');
      pw('IC_2_12', 'SEG_b');
      pw('IC_2_11', 'SEG_c');
      pw('IC_2_10', 'SEG_d');
      pw('IC_2_9', 'SEG_e');
      pw('IC_2_15', 'SEG_f');
      pw('IC_2_14', 'SEG_g');

      return { ics, wires, inStates: Array(N_IN).fill(0), segCommonAnode: true };
    },
  },
  {
    id: 'decoder_74138',
    label: 'Exp 5: 3-to-8 Line Decoder (74138)',
    instruction:
      'Toggle address switches S2, S1, S0 to select the corresponding active-LOW output on O0–O7.',
    build: () => {
      const { wires, pw, wirePower } = makeWireHelper();
      const ics: MountedIc[] = [{ id: 1, type: '74138' }];
      wirePower(ics[0]);
      pw('IN_0', 'IC_1_1');
      pw('IN_1', 'IC_1_2');
      pw('IN_2', 'IC_1_3');
      pw('IC_1_4', 'GND_1');
      pw('IC_1_5', 'GND_2');
      pw('IC_1_6', 'VCC_1');
      [15, 14, 13, 12, 11, 10, 9, 7].forEach((p, idx) => pw(`IC_1_${p}`, `OUT_${idx}`));
      const inStates = Array(N_IN).fill(0);
      inStates[1] = 1; // Select /Y2 = 0
      return { ics, wires, inStates, segCommonAnode: true };
    },
  },
  {
    id: 'mux_74151',
    label: 'Exp 6: 8-to-1 Multiplexer (74151)',
    instruction:
      'Select lines S10, S9, S8 choose data input S0–S7; observe Y on O0 and /Y on O1.',
    build: () => {
      const { wires, pw, wirePower } = makeWireHelper();
      const ics: MountedIc[] = [{ id: 1, type: '74151' }];
      wirePower(ics[0]);
      [4, 3, 2, 1, 15, 14, 13, 12].forEach((p, idx) => pw(`IN_${idx}`, `IC_1_${p}`));
      pw('IN_8', 'IC_1_11');
      pw('IN_9', 'IC_1_10');
      pw('IN_10', 'IC_1_9');
      pw('IC_1_7', 'GND_1');
      pw('IC_1_5', 'OUT_0');
      pw('IC_1_6', 'OUT_1');
      const inStates = Array(N_IN).fill(0);
      inStates[3] = 1;
      inStates[8] = 1;
      inStates[9] = 1;
      return { ics, wires, inStates, segCommonAnode: true };
    },
  },
  {
    id: 'jk_mod4',
    label: 'Exp 7: MOD-4 Ripple Counter (7476 JK-FF)',
    instruction:
      'Press Start Clock to observe 2-bit binary count (0→1→2→3) on O1, O0 and DIS-2 BCD display.',
    autoStartClock: true,
    build: () => {
      const { wires, pw, wirePower } = makeWireHelper();
      const ics: MountedIc[] = [{ id: 1, type: '7476' }];
      wirePower(ics[0]);
      pw('CLK_0', 'IC_1_1');
      pw('VCC_1', 'TP_0_0');
      pw('TP_0_1', 'IC_1_4');
      pw('TP_0_2', 'IC_1_16');
      pw('TP_0_3', 'IC_1_9');
      pw('IC_1_12', 'VCC_2');

      pw('IC_1_15', 'TP_1_0');
      pw('TP_1_1', 'IC_1_6');
      pw('TP_1_2', 'OUT_0');
      pw('TP_1_3', 'BCD_A');

      pw('IC_1_11', 'TP_2_0');
      pw('TP_2_1', 'OUT_1');
      pw('TP_2_2', 'BCD_B');

      return { ics, wires, inStates: Array(N_IN).fill(0), segCommonAnode: true };
    },
  },
];
