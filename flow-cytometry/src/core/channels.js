/* Channel roles and automatic detection from $PnN / $PnS names.
 *
 * Instruments name channels very differently, e.g. for GFP:
 *   "FITC-A" (BD, dye names), "488-B-A" / "Blue B-A" (BD, laser + detector),
 *   "BL1-A" (Attune), "B1-A" (MACSQuant), "FL1-A" (Accuri), "GFP-A".
 * Each channel gets a score per role; the best distinct channels win.
 *
 * FC.channels.detect(channelList, presence?) -> {
 *   mapping:    { fscA: 'FSC-A', ..., gfp: '488-B-A', rfp: null },   // by $PnN
 *   confidence: { fscA: 'high'|'low'|'none', ... },
 *   reason:     { gfp: 'matches "488 nm laser, detector B"', ... }
 * }
 */
(function (FC) {
  'use strict';

  const ROLES = [
    { key: 'fscA', label: 'FSC-A', kind: 'FSC', suffix: 'A', use: 'Gate 1 (cells): x axis' },
    { key: 'sscA', label: 'SSC-A', kind: 'SSC', suffix: 'A', use: 'Gate 1 (cells): y axis; optional singlet gate SSC-A vs SSC-W' },
    { key: 'sscH', label: 'SSC-H', kind: 'SSC', suffix: 'H', use: 'Gate 2 (singlets): SSC-H vs SSC-W' },
    { key: 'sscW', label: 'SSC-W', kind: 'SSC', suffix: 'W', use: 'Gate 2 (singlets): pulse width' },
    { key: 'fscH', label: 'FSC-H', kind: 'FSC', suffix: 'H', use: 'Fallback singlet gate (FSC-A vs FSC-H) for files without SSC-W' },
  ];

  /**
   * The fluorophores the app knows. Each gets a channel role (key = lower case)
   * and its own panel in Results. Samples are annotated with the key ("GFP").
   * GFP and RFP come first: they compete for channels in the detection.
   */
  const FLUORS = [
    { key: 'GFP', name: 'GFP', color: '#009E73', examples: 'GFP, sfGFP, mNeonGreen, Clover' },
    { key: 'RFP', name: 'RFP', color: '#D55E00', examples: 'mCherry, mScarlet, tdTomato, mKate' },
    { key: 'YFP', name: 'YFP', color: '#C9A800', examples: 'YFP, Venus, Citrine, YPet' },
    { key: 'CFP', name: 'CFP', color: '#56B4E9', examples: 'CFP, mCerulean, mTurquoise' },
    { key: 'BFP', name: 'BFP', color: '#0072B2', examples: 'BFP, TagBFP, mTagBFP2, Azurite' },
  ];
  for (const f of FLUORS) {
    ROLES.push({ key: f.key.toLowerCase(), label: f.name + ' channel', kind: f.key, fluor: f.key, suffix: 'A', use: 'Fluorescence of ' + f.name + ' samples' });
  }
  const roleOf = (fluor) => String(fluor).toLowerCase();

  const SUFFIX = { A: 'A', AREA: 'A', INT: 'A', H: 'H', HEIGHT: 'H', PEAK: 'H', W: 'W', WIDTH: 'W', TOF: 'W' };

  /** Split "PE-Texas Red-A" into base "PE-TEXAS RED" and suffix "A". */
  function analyse(ch) {
    let name = String(ch.name || '').toUpperCase().trim();
    const label = String(ch.label || '').toUpperCase().trim();
    name = name.replace(/^COMP[\s\-_:]+/, '');
    let base = name;
    let suffix = null;
    const m = name.match(/^(.+?)[\s\-_]+(AREA|HEIGHT|WIDTH|INT|PEAK|TOF|A|H|W)$/);
    if (m) { base = m[1].trim(); suffix = SUFFIX[m[2]]; }
    return { name: ch.name, base, suffix, label, text: base + ' | ' + label };
  }

  // [regex, score, reason]; tested against "BASE | LABEL" unless noted.
  const GFP_RULES = [
    [/GFP|NEON\s*GREEN|CLOVER/, 100, 'name mentions GFP'],
    [/\|.*\bGREEN\b/, 60, 'label mentions green'], // label only: "Green" is also a laser name
    [/FITC|ALEXA[\s-]*(FLUOR)?[\s-]*488|\bAF[\s-]?488\b/, 85, 'FITC / Alexa 488 detector (used for GFP)'],
    [/(^|\|\s*)(BL1|B1|FL1)\s*(\||$)/, 80, 'standard GFP detector (BL1 / B1 / FL1)'],
    [/\b(530|525|527|510|520)\/\d+/, 80, 'about 530 nm filter (GFP)'],
  ];
  const RFP_RULES = [
    [/CHERRY|SCARLET|RUBY|TOMATO|DS\s*RED|KATE|\bRFP\b|MRFP|MAPPLE|MKO/, 100, 'name mentions an RFP'],
    [/TEXAS[\s-]*RED|CF[\s-]*594|\bECD\b|DAZZLE|ALEXA[\s-]*(FLUOR)?[\s-]*594|\bAF[\s-]?594\b/, 85, 'PE-Texas Red / ECD detector (used for mCherry)'],
    [/(^|\|\s*)(YL2|Y2)\s*(\||$)/, 80, 'standard mCherry detector (YL2 / Y2)'],
    [/\b(610|615|620|605|630)\/\d+/, 80, 'about 610 nm filter (mCherry)'],
    [/\|.*\bRED\b/, 60, 'label mentions red'], // label only: "Red" is also a laser name
    [/(^|\|\s*)PE\s*(\||$)/, 40, 'PE detector (can be used for RFPs; please check)'],
    [/(^|\|\s*)(YL1|Y1)\s*(\||$)|\b(585|582|586|575)\/\d+/, 35, 'PE detector (can be used for RFPs; please check)'],
    [/(^|\|\s*)FL3\s*(\||$)/, 30, 'FL3 (often used for mCherry on single-laser instruments; please check)'],
    [/(^|\|\s*)FL2\s*(\||$)/, 25, 'FL2 (please check)'],
  ];

  const YFP_RULES = [
    [/YFP|VENUS|CITRINE|YPET|TOPAZ/, 100, 'name mentions a YFP'],
    [/\|.*\bYELLOW\b/, 60, 'label mentions yellow'],
    [/\b(540|545|550)\/\d+/, 70, 'about 545 nm filter (YFP; please check)'],
  ];
  const CFP_RULES = [
    [/CFP|CERULEAN|TURQUOISE|AMCYAN|MTFP/, 100, 'name mentions a CFP'],
    [/\|.*\bCYAN\b/, 60, 'label mentions cyan'],
    [/BV[\s-]?510|\bV500\b|HORIZON[\s-]*V500/, 70, 'BV510 / V500 detector (can be used for CFP; please check)'],
    [/\b(470|475|480|485)\/\d+/, 75, 'about 475 nm filter (CFP)'],
  ];
  const BFP_RULES = [
    [/BFP|AZURITE|SIRIUS/, 100, 'name mentions a BFP'],
    [/PACIFIC[\s-]*BLUE|BV[\s-]?421|\bV450\b|DAPI|HOECHST|ALEXA[\s-]*(FLUOR)?[\s-]*405/, 85, 'Pacific Blue / BV421 / DAPI detector (used for BFP)'],
    [/(^|\|\s*)(VL1|V1)\s*(\||$)/, 75, 'standard 450 nm detector on the violet laser (VL1 / V1)'],
    [/\b(440|445|450|455|460)\/\d+/, 80, 'about 450 nm filter (BFP)'],
  ];
  const RULES = { GFP: GFP_RULES, RFP: RFP_RULES, YFP: YFP_RULES, CFP: CFP_RULES, BFP: BFP_RULES };

  // BD "laser-detector" names: "488-B", "Blue B", "561-C", "YG C", "Yel-Grn C".
  // Detector letters run from longest to shortest wavelength, so on the blue
  // laser the last letter is the ~530 nm (FITC/GFP) detector, and on the
  // yellow-green laser "C" is usually 610/20 (PE-Texas Red/mCherry).
  function laserScore(base, role) {
    const m = base.match(/^(488|BLUE|B|561|532|YG|Y-G|YEL[\s-]*GRN|YELLOW[\s-]*GREEN|YELLOW|GREEN)[\s\-_]*([A-H])$/);
    if (!m) return null;
    const laser = m[1].replace(/[\s-]/g, '');
    const letter = m[2];
    const blue = laser === '488' || laser === 'BLUE' || laser === 'B';
    if (role === 'GFP' && blue) {
      return { score: 75 + (letter.charCodeAt(0) - 65), reason: '488 nm laser, detector ' + letter };
    }
    if (role === 'RFP' && !blue) {
      const bonus = { C: 15, D: 5, B: 0, E: 0 }[letter] || 0;
      return { score: 60 + bonus, reason: (/^\d/.test(laser) ? laser + ' nm' : 'yellow-green') + ' laser, detector ' + letter };
    }
    return null;
  }

  function scoreFluor(a, kind) {
    const rules = RULES[kind] || [];
    let best = { score: 0, reason: '' };
    for (const [re, score, reason] of rules) {
      if (score > best.score && re.test(a.text)) best = { score, reason };
    }
    const ls = laserScore(a.base, kind);
    if (ls && ls.score > best.score) best = ls;
    if (best.score === 0 && /\b488\b/.test(a.text) && kind === 'GFP') best = { score: 20, reason: '488 nm (please check)' };
    if (best.score === 0 && /\b(561|532)\b/.test(a.text) && kind === 'RFP') best = { score: 20, reason: '561 nm (please check)' };
    // Fluorescence: area preferred; height only as a last resort; never width.
    if (a.suffix === 'W') return { score: 0, reason: '' };
    if (a.suffix === 'H') best.score *= 0.3;
    if (a.suffix === null) best.score *= 0.9;
    return best;
  }

  function scoreScatter(a, kind, suffix) {
    const exact = kind === 'FSC' ? /^(FSC|FS|FORWARD[\s-]*SCATTER)$/ : /^(SSC|SS|SIDE[\s-]*SCATTER)$/;
    const loose = kind === 'FSC' ? /\bFSC|^FS\b|FORWARD/ : /\bSSC|^SS\b|SIDE[\s-]*SCATTER/;
    let score = 0;
    let reason = '';
    if (exact.test(a.base)) { score = 100; reason = 'standard name'; }
    else if (loose.test(a.base)) { score = 50; reason = 'name contains ' + kind + ' (please check)'; }
    if (!score) return { score: 0, reason: '' };
    if (a.suffix === suffix) return { score, reason };
    if (a.suffix === null && suffix === 'A') return { score: score * 0.7, reason: reason + ', no -A/-H/-W suffix' };
    return { score: 0, reason: '' };
  }

  function scoreRole(a, role) {
    if (role.fluor) return scoreFluor(a, role.kind);
    return scoreScatter(a, role.kind, role.suffix);
  }

  /** channels: [{ name, label }] (distinct names); presence: optional {name: fraction of files}. */
  function detect(channels, presence) {
    const analysed = channels.map(analyse);
    const mapping = {};
    const confidence = {};
    const reason = {};
    const used = new Set();
    const candidates = {};
    for (const role of ROLES) {
      candidates[role.key] = analysed
        .map((a) => {
          const s = scoreRole(a, role);
          const p = presence && presence[a.name] !== undefined ? presence[a.name] : 1;
          return { name: a.name, score: s.score > 0 ? s.score + 5 * p : 0, raw: s.score, reason: s.reason };
        })
        .filter((c) => c.score > 0)
        .sort((x, y) => y.score - x.score);
    }
    // GFP and RFP compete for channels: the stronger claim goes first.
    const order = ROLES.map((r) => r.key);
    const g = candidates.gfp[0], r = candidates.rfp[0];
    if (g && r && g.name === r.name && r.score > g.score) {
      order.splice(order.indexOf('rfp'), 1);
      order.splice(order.indexOf('gfp'), 0, 'rfp');
    }
    for (const key of order) {
      const pick = candidates[key].find((c) => !used.has(c.name));
      if (pick) {
        mapping[key] = pick.name;
        used.add(pick.name);
        confidence[key] = pick.raw >= 75 ? 'high' : 'low';
        reason[key] = pick.reason;
      } else {
        mapping[key] = null;
        confidence[key] = 'none';
        reason[key] = '';
      }
    }
    return { mapping, confidence, reason };
  }

  /** Distinct channel names over all files, with how many files contain each. */
  function unionChannels(fileMetas) {
    const byName = new Map();
    for (const m of fileMetas) {
      for (const c of m.channels) {
        const e = byName.get(c.name);
        if (e) { e.count++; if (!e.label && c.label) e.label = c.label; }
        else byName.set(c.name, { name: c.name, label: c.label, count: 1 });
      }
    }
    return Array.from(byName.values());
  }

  /** Detection over a whole experiment (list of file metadata). */
  function detectForFiles(fileMetas) {
    const union = unionChannels(fileMetas);
    const presence = {};
    for (const u of union) presence[u.name] = u.count / Math.max(1, fileMetas.length);
    return Object.assign(detect(union, presence), { union });
  }

  /** Role keys whose mapped channel is absent from this file. */
  function missingRoles(mapping, meta) {
    const names = new Set(meta.channels.map((c) => c.name));
    return ROLES.filter((r) => mapping[r.key] && !names.has(mapping[r.key])).map((r) => r.key);
  }

  function roleLabel(key) {
    const r = ROLES.find((x) => x.key === key);
    return r ? r.label : key;
  }

  FC.channels = { ROLES, FLUORS, roleOf, detect, detectForFiles, unionChannels, missingRoles, roleLabel, _analyse: analyse };
})(self.FC);
