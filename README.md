# IC-SIM

**IC-SIM** is an interactive browser-based digital logic and 74xx IC trainer kit simulator for B.Tech electronics and digital logic laboratories.

It combines a node-based circuit flow designer with a visual trainer kit: mount ICs, connect patch wires, toggle logic inputs, drive clocks, and observe LEDs and 7-segment displays in real time.

## Using IC-SIM

IC-SIM is designed to be used as a web app in a modern browser. Once the app is hosted, users can open its URL and use the simulator directly—no local installation or account is required. Circuit simulation runs in the browser; this repository contains the source code and instructions for running a development copy.

## Features

- Flow-diagram designer with switches, clocks, LEDs, 7-segment displays, power, ground, and 74xx IC nodes
- Quick implementation that compiles a flow diagram into trainer-kit IC placements and patch wires
- Interactive DIP-14 and DIP-16 pin diagrams
- 18 supported 74xx IC models across logic gates, combinational circuits, flip-flops, and counters
- 16 logic input switches, 16 output LEDs, tie-point holes, and colored patch wiring
- Adjustable clock output, monostable pulser controls, and sequential circuit simulation
- Seven ready-to-run B.Tech laboratory experiments
- Downloadable HTML laboratory observation sheets
- Pan, zoom, undo, power control, strict-power checks, and circuit trimming tools

## Supported Experiments

1. Basic logic gates
2. Full adder
3. 4-bit binary adder
4. MOD-10 counter with 7-segment display
5. 3-to-8 line decoder
6. 8-to-1 multiplexer
7. MOD-4 JK flip-flop ripple counter

## Supported IC Categories

- **Basic and universal gates:** AND, OR, NOT, NAND, NOR, XOR
- **Combinational/MSI:** adder, decoder, multiplexer, and BCD-to-7-segment decoder
- **Flip-flops and counters:** D flip-flop, JK flip-flop, MOD-10 counter, and MOD-12 counter

The complete IC definitions and pin mappings are maintained in `src/data/icLibrary.ts`.

## Getting Started

### Prerequisites

- Node.js 20 or later
- npm

### Installation

```bash
npm install
```

### Run a Development Copy Locally

```bash
npm run dev
```

Vite starts the app on `http://localhost:3000`.

### Production Build

```bash
npm run build
npm run preview
```

The production bundle is generated in `dist/`.

## Available Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server on port 3000 |
| `npm run build` | Create a production build |
| `npm run preview` | Preview the production build |
| `npm run lint` | Run TypeScript type checking |
| `npm run clean` | Remove generated build and server output |

## Project Structure

```text
src/
  components/       React UI panels and trainer-kit components
  data/             IC library and laboratory experiment definitions
  engine/           Circuit simulation and flow-to-trainer compilation
  types/            Shared flow designer types
  utils/            Lab observation sheet export
  App.tsx           Main application state and interactions
  main.tsx          React entry point
```

## Development Notes

- The app is built with React, TypeScript, Vite, and Tailwind CSS.
- Circuit logic and wiring are evaluated in the browser; no backend server is required for normal use.
- Experiment configurations live in `src/data/experiments.ts`.
- The simulator uses the trainer's modeled 5 V power rail, 16 input switches, 16 output LEDs, clock sources, and tie-point connections.

## License

No license has been declared for this repository.
