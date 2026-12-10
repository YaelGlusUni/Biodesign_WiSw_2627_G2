/* Colour palettes for the result plots, after matplotlib's colour maps.
 *
 * Sequential maps (viridis, plasma, …) are stored as 10 evenly spaced stops and
 * interpolated; n colours are taken evenly from a part of the map that reads
 * well on white (the palest end is left out). Qualitative maps (tab10, Set1, …)
 * are used colour by colour.
 *
 *   FC.palettes.LIST                 -> [{ key, label, kind, group }]
 *   FC.palettes.colors(key, n)       -> n colours (#rrggbb)
 *   FC.palettes.segments(key)        -> colours offered as clickable segments
 *   FC.palettes.gradient(key)        -> CSS linear-gradient for a preview strip
 */
(function (FC) {
  'use strict';

  const SEQ = {
    viridis: { stops: '440154 482878 3e4989 31688e 26828e 1f9e89 35b779 6ece58 b5de2b fde725', from: 0, to: 0.88, label: 'viridis', group: 'perceptually uniform (colour-blind safe)' },
    plasma: { stops: '0d0887 46039f 7201a8 9c179e bd3786 d8576b ed7953 fb9f3a fdca26 f0f921', from: 0, to: 0.85, label: 'plasma', group: 'perceptually uniform (colour-blind safe)' },
    inferno: { stops: '000004 1b0c41 4a0c6b 781c6d a52c60 cf4446 ed6925 fb9b06 f7d13d fcffa4', from: 0.1, to: 0.85, label: 'inferno', group: 'perceptually uniform (colour-blind safe)' },
    magma: { stops: '000004 180f3d 440f76 721f81 9e2f7f cd4071 f1605d fd9668 feca8d fcfdbf', from: 0.1, to: 0.85, label: 'magma', group: 'perceptually uniform (colour-blind safe)' },
    cividis: { stops: '00224e 123570 3b496c 575d6d 707173 8a8779 a69d75 c4b56c e4cf5b fee838', from: 0, to: 0.9, label: 'cividis', group: 'perceptually uniform (colour-blind safe)' },
    Greens: { stops: 'f7fcf5 e5f5e0 c7e9c0 a1d99b 74c476 41ab5d 238b45 006d2c 00441b 00441b', from: 0.35, to: 1, label: 'Greens', group: 'one hue' },
    Reds: { stops: 'fff5f0 fee0d2 fcbba1 fc9272 fb6a4a ef3b2c cb181d a50f15 67000d 67000d', from: 0.35, to: 1, label: 'Reds', group: 'one hue' },
    RdPu: { stops: 'fff7f3 fde0dd fcc5c0 fa9fb5 f768a1 dd3497 ae017e 7a0177 49006a 49006a', from: 0.35, to: 1, label: 'RdPu (magenta)', group: 'one hue' },
    Blues: { stops: 'f7fbff deebf7 c6dbef 9ecae1 6baed6 4292c6 2171b5 08519c 08306b 08306b', from: 0.35, to: 1, label: 'Blues', group: 'one hue' },
    Greys: { stops: 'ffffff f0f0f0 d9d9d9 bdbdbd 969696 737373 525252 252525 000000 000000', from: 0.4, to: 1, label: 'Greys (print)', group: 'one hue' },
  };
  const QUAL = {
    tab10: { colors: '1f77b4 ff7f0e 2ca02c d62728 9467bd 8c564b e377c2 7f7f7f bcbd22 17becf', label: 'tab10' },
    Set1: { colors: 'e41a1c 377eb8 4daf4a 984ea3 ff7f00 a65628 f781bf 999999 ffff33', label: 'Set1' },
    Set2: { colors: '66c2a5 fc8d62 8da0cb e78ac3 a6d854 ffd92f e5c494 b3b3b3', label: 'Set2' },
    Dark2: { colors: '1b9e77 d95f02 7570b3 e7298a 66a61e e6ab02 a6761d 666666', label: 'Dark2' },
  };
  const parse = (s) => s.split(' ').map((x) => '#' + x);
  for (const k in SEQ) SEQ[k].hex = parse(SEQ[k].stops);
  for (const k in QUAL) QUAL[k].hex = parse(QUAL[k].colors);

  const LIST = Object.keys(SEQ).map((key) => ({ key, label: SEQ[key].label, kind: 'seq', group: SEQ[key].group }))
    .concat(Object.keys(QUAL).map((key) => ({ key, label: QUAL[key].label, kind: 'qual', group: 'distinct colours (categories)' })));

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const toHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

  /** Colour of a sequential map at t in [0, 1]. */
  function at(key, t) {
    const hex = (SEQ[key] || SEQ.viridis).hex;
    const x = Math.max(0, Math.min(1, t)) * (hex.length - 1);
    const i = Math.min(hex.length - 2, Math.floor(x));
    const f = x - i;
    const a = rgb(hex[i]), b = rgb(hex[i + 1]);
    return toHex(a.map((v, k) => v + f * (b[k] - v)));
  }

  function colors(key, n) {
    n = Math.max(1, n | 0);
    if (QUAL[key]) return Array.from({ length: n }, (_, i) => QUAL[key].hex[i % QUAL[key].hex.length]);
    const m = SEQ[key] || SEQ.viridis;
    if (n === 1) return [at(key, m.from + 0.4 * (m.to - m.from))];
    return Array.from({ length: n }, (_, i) => at(key, m.from + ((m.to - m.from) * i) / (n - 1)));
  }

  function segments(key) {
    if (QUAL[key]) return QUAL[key].hex.slice();
    return Array.from({ length: 10 }, (_, i) => at(key, i / 9));
  }

  function gradient(key) {
    if (QUAL[key]) {
      const c = QUAL[key].hex, w = 100 / c.length;
      return 'linear-gradient(to right, ' + c.map((x, i) => x + ' ' + (i * w).toFixed(1) + '% ' + ((i + 1) * w).toFixed(1) + '%').join(', ') + ')';
    }
    return 'linear-gradient(to right, ' + segments(key).join(', ') + ')';
  }

  const has = (key) => !!(SEQ[key] || QUAL[key]);

  FC.palettes = { LIST, colors, segments, gradient, at, has };
})(self.FC);
