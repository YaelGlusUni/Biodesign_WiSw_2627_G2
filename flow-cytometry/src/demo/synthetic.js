/* Synthetic yeast flow cytometry data set for practising.
 *
 * FC.demo.generate({ eventsPerFile = 30000, seed = 42 }) -> {
 *   files: [{ fileName, bytes (FCS 3.0), annotation }],
 *   key:   [[shortName, fullName], ...]      // for practising renaming
 * }
 *
 * Each file mixes three populations, roughly like a BD instrument:
 *  - debris (small, low scatter, dim),
 *  - single cells (log-normal size; fluorescence scales with size),
 *  - doublets/clumps of 2–3 cells (larger pulse width W, about the same height H).
 * Fluorescence = autofluorescence + reporter (log-normal, per promoter), plus
 * additive instrument noise, so dim cells can be negative as in real data.
 * Area/height/width follow BD's convention H = A × 65536 / W.
 *
 * The acquisition names are deliberately short ("G1-2") so students can
 * practise renaming; the full names follow the pattern "pTEF1-GFP_R2".
 */
(function (FC) {
  'use strict';

  const MAX = 262143;

  const PROMOTERS = {
    GFP: [{ name: 'pTEF1', median: 25000 }, { name: 'pADH1', median: 6000 }, { name: 'pCYC1', median: 900 }],
    RFP: [{ name: 'pTEF1', median: 8000 }, { name: 'pADH1', median: 2000 }, { name: 'pCYC1', median: 350 }],
  };
  const AUTOFLUOR = { GFP: 180, RFP: 70 }; // median autofluorescence of an average cell
  const NOISE_SD = { GFP: 45, RFP: 60 };

  const CHANNELS = [
    { name: 'FSC-A' }, { name: 'FSC-H' }, { name: 'FSC-W' },
    { name: 'SSC-A' }, { name: 'SSC-H' }, { name: 'SSC-W' },
    { name: 'FITC-A', label: 'GFP' },
    { name: 'PE-Texas Red-A', label: 'mCherry' },
    { name: 'Time' },
  ];

  function makeRng(seed) {
    let a = seed >>> 0;
    const u = () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let spare = null;
    const normal = () => {
      if (spare !== null) { const s = spare; spare = null; return s; }
      let x, y, r;
      do { x = 2 * u() - 1; y = 2 * u() - 1; r = x * x + y * y; } while (r >= 1 || r === 0);
      const f = Math.sqrt(-2 * Math.log(r) / r);
      spare = y * f;
      return x * f;
    };
    const lognormal = (median, sigma) => median * Math.exp(sigma * normal());
    return { u, normal, lognormal };
  }

  const clip = (v) => (v > MAX ? MAX : v);

  /** One sample's events. spec: { fluor: 'GFP'|'RFP'|'none', median, debris, doublets } */
  function simulate(rng, spec, n) {
    const col = CHANNELS.map(() => new Float32Array(n));
    const [fscA, fscH, fscW, sscA, sscH, sscW, gfp, rfp, time] = col;
    const repFactor = rng.lognormal(1, 0.1); // replicate-to-replicate variation in expression
    const pDebris = spec.debris;
    const pMulti = spec.doublets;

    for (let i = 0; i < n; i++) {
      const r = rng.u();
      let A_f = 0, A_s = 0, W, fl = { GFP: 0, RFP: 0 };
      if (r < pDebris) {
        A_f = rng.lognormal(9000, 0.6);
        A_s = rng.lognormal(6000, 0.8);
        W = rng.lognormal(52000, 0.1);
        fl.GFP = rng.lognormal(AUTOFLUOR.GFP * 0.15, 0.6);
        fl.RFP = rng.lognormal(AUTOFLUOR.RFP * 0.15, 0.6);
      } else {
        const cells = r < pDebris + pMulti ? (rng.u() < 0.2 ? 3 : 2) : 1;
        let sizeSum = 0;
        for (let c = 0; c < cells; c++) {
          const size = rng.lognormal(1, 0.22);
          sizeSum += size;
          A_f += 60000 * size;
          A_s += 65000 * size * rng.lognormal(1, 0.25);
          for (const ch of ['GFP', 'RFP']) {
            let v = AUTOFLUOR[ch] * size * rng.lognormal(1, 0.3);
            if (spec.fluor === ch) v += spec.median * repFactor * size * rng.lognormal(1, 0.45);
            fl[ch] += v;
          }
        }
        W = cells === 1
          ? 68000 * Math.pow(sizeSum, 0.33) * rng.lognormal(1, 0.04)
          : 68000 * (1 + 0.6 * (cells - 1)) * rng.lognormal(1, 0.07);
      }
      const wf = W * rng.lognormal(1, 0.03);
      const ws = W * rng.lognormal(1, 0.03);
      fscA[i] = clip(A_f);
      fscW[i] = clip(wf);
      fscH[i] = clip(A_f * 65536 / wf);
      sscA[i] = clip(A_s);
      sscW[i] = clip(ws);
      sscH[i] = clip(A_s * 65536 / ws);
      gfp[i] = clip(fl.GFP + NOISE_SD.GFP * rng.normal());
      rfp[i] = clip(fl.RFP + NOISE_SD.RFP * rng.normal());
      time[i] = (i / n) * 6000; // 60 s at $TIMESTEP 0.01
    }
    return col;
  }

  function sampleList() {
    const list = [{ short: 'C1', displayName: 'WT-control', fluorophore: 'none', construct: 'WT (no reporter)', replicate: 1, role: 'control', median: 0 }];
    for (const fluor of ['GFP', 'RFP']) {
      PROMOTERS[fluor].forEach((p, i) => {
        for (let rep = 1; rep <= 3; rep++) {
          list.push({
            short: fluor[0] + (i + 1) + '-' + rep,
            displayName: p.name + '-' + fluor + '_R' + rep,
            fluorophore: fluor, construct: p.name, replicate: rep, role: 'sample', median: p.median,
          });
        }
      });
    }
    return list;
  }

  function generate(options) {
    const n = (options && options.eventsPerFile) || 30000;
    const rng = makeRng((options && options.seed) || 42);
    const list = sampleList();
    const files = list.map((s, k) => {
      const spec = {
        fluor: s.fluorophore, median: s.median,
        debris: s.short === 'G2-3' ? 0.35 : 0.06 + 0.06 * rng.u(), // G2-3: a messy sample for the gate overview
        doublets: 0.08 + 0.08 * rng.u(),
      };
      const data = simulate(rng, spec, n);
      const fileName = 'Specimen_001_' + s.short + '_' + String(k + 1).padStart(3, '0') + '.fcs';
      const bytes = FC.fcs.write({
        version: '3.0', datatype: 'F', byteOrder: 'big',
        channels: CHANNELS.map((c) => Object.assign({ range: 262144 }, c)),
        data,
        text: {
          $FIL: fileName, 'TUBE NAME': s.short, $SRC: 'Demo', 'EXPERIMENT NAME': 'Demo data (synthetic)',
          $CYT: 'Synthetic', $TIMESTEP: '0.01', CREATOR: 'Flow cytometry teaching app – demo generator',
        },
      });
      return {
        fileName, bytes,
        annotation: {
          displayName: s.displayName, fluorophore: s.fluorophore, construct: s.construct,
          replicate: s.replicate, role: s.role,
        },
      };
    });
    return { files, key: list.map((s) => [s.short, s.displayName]) };
  }

  FC.demo = { generate, _simulate: simulate, _makeRng: makeRng, PROMOTERS };
})(self.FC);
