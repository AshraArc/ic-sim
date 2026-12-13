import { IC_DEFS } from '../data/icLibrary';
import { MountedIc, PatchWire, describeSocket } from '../engine/simulator';

export function downloadLabSheet(params: {
  ics: MountedIc[];
  wires: PatchWire[];
  powered: boolean;
  inStates: number[];
  outStates: number[];
  experimentTitle: string;
}) {
  const { ics, wires, powered, inStates, outStates, experimentTitle } = params;

  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const icListHtml = ics.length
    ? ics
        .map((ic) => {
          const def = IC_DEFS[ic.type];
          return `<li><strong>IC #${ic.id}</strong> — ${esc(def ? def.full : ic.type)} (VCC: Pin ${def?.vcc ?? '—'}, GND: Pin ${def?.gnd ?? '—'})</li>`;
        })
        .join('')
    : '<li>No ICs mounted</li>';

  const wireRowsHtml = wires.length
    ? wires
        .map(
          (w, idx) =>
            `<tr><td>${idx + 1}</td><td>${esc(describeSocket(w.from, ics))}</td><td>${esc(describeSocket(w.to, ics))}</td></tr>`
        )
        .join('')
    : '<tr><td colspan="3">No patch cords connected</td></tr>';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>B.Tech Digital Logic Lab Observation Sheet</title>
<style>
  body { font-family: 'Segoe UI', system-ui, sans-serif; max-width: 860px; margin: 28px auto; color: #0f172a; line-height: 1.55; padding: 0 18px; }
  h1 { font-size: 22px; border-bottom: 2px solid #0284c7; padding-bottom: 8px; margin-bottom: 6px; }
  .meta { font-size: 13px; color: #475569; margin-bottom: 20px; }
  h2 { font-size: 15px; margin-top: 22px; margin-bottom: 8px; color: #0f172a; }
  table { border-collapse: collapse; width: 100%; margin: 10px 0 18px; font-family: 'Consolas', 'Courier New', monospace; font-size: 12.5px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 10px; text-align: left; }
  th { background: #f1f5f9; }
  .state-grid { display: grid; grid-template-columns: repeat(8, 1fr); gap: 6px; font-family: monospace; font-size: 12px; }
  .state-cell { border: 1px solid #cbd5e1; padding: 5px; text-align: center; border-radius: 4px; background: #f8fafc; }
  .hi { background: #fee2e2; border-color: #f87171; color: #991b1b; font-weight: bold; }
</style>
</head>
<body>
  <h1>Digital Logic Laboratory — Observation Sheet</h1>
  <div class="meta">
    <strong>Trainer Kit:</strong> BTECH-DL101 TTL +5V &nbsp;|&nbsp;
    <strong>Experiment:</strong> ${esc(experimentTitle || 'Custom Circuit')} &nbsp;|&nbsp;
    <strong>Date:</strong> ${esc(new Date().toLocaleString())} &nbsp;|&nbsp;
    <strong>Power:</strong> ${powered ? 'ON (+5V DC)' : 'OFF'}
  </div>

  <h2>1. Mounted Integrated Circuits (${ics.length})</h2>
  <ul>${icListHtml}</ul>

  <h2>2. Patch Cord Connections (${wires.length})</h2>
  <table>
    <thead><tr><th>#</th><th>Source Socket</th><th>Target Socket</th></tr></thead>
    <tbody>${wireRowsHtml}</tbody>
  </table>

  <h2>3. Logic Input Switch States (S0 – S15)</h2>
  <div class="state-grid">
    ${inStates.map((v, i) => `<div class="state-cell ${v ? 'hi' : ''}">S${i} = ${v}</div>`).join('')}
  </div>

  <h2>4. Logic Output LED States (O0 – O15)</h2>
  <div class="state-grid">
    ${outStates.map((v, i) => `<div class="state-cell ${v && powered ? 'hi' : ''}">O${i} = ${powered ? v : 'OFF'}</div>`).join('')}
  </div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'digital_lab_observation_sheet.html';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
