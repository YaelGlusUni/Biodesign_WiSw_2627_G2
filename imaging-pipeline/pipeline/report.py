"""Automatic HTML report: rationale, samples used per step, QC, results tables and figures.

Writes results/report.html, a single self-contained file (figures embedded).
"""
import base64
import datetime as dt
import html
import io

import numpy as np
import pandas as pd

from . import config as C

CSS = """
:root{--ink:#1d2430;--ink2:#5b6472;--line:#e4e7ec;--bg:#f3f5f8;--card:#ffffff;--soft:#f7f8fa;
--accent:#2a6fdb;--accent-soft:#eaf1fd;--gfp:#1a7a40;--gfp-soft:#e4f3d8;--rfp:#b8261d;--rfp-soft:#fde6dc;
--warn:#a15c00;--warn-soft:#fff4e0;--bad:#b3261e;--bad-soft:#fdecea}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:14.5px/1.55 "Segoe UI",system-ui,-apple-system,Roboto,sans-serif}
header.hero{background:linear-gradient(135deg,#17324d 0%,#24507a 60%,#2a6fdb 100%);color:#fff;padding:34px 24px 30px}
header.hero .in{max-width:1140px;margin:0 auto}
header.hero h1{font-size:30px;margin:0 0 6px;font-weight:650;letter-spacing:-.01em}
header.hero .meta{opacity:.8;font-size:13px}
nav.top{position:sticky;top:0;z-index:5;background:rgba(255,255,255,.92);backdrop-filter:blur(6px);
border-bottom:1px solid var(--line)}
nav.top .in{max-width:1140px;margin:0 auto;padding:10px 24px;display:flex;gap:6px;flex-wrap:wrap}
nav.top a{color:var(--ink2);text-decoration:none;padding:5px 12px;border-radius:999px;font-weight:550;font-size:13.5px}
nav.top a:hover{background:var(--accent-soft);color:var(--accent)}
main{max-width:1140px;margin:22px auto 0;padding:0 24px 70px;position:relative}
.kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin-bottom:22px}
.kpi div{background:var(--card);border-radius:12px;padding:16px 18px;box-shadow:0 1px 3px rgba(16,24,40,.08);
color:var(--ink2);font-size:13px}
.kpi b{display:block;font-size:28px;color:var(--ink);font-weight:650;line-height:1.2}
.kpi div.alert b{color:var(--bad)}
section.card{background:var(--card);border-radius:14px;padding:26px 30px 24px;margin:0 0 22px;
box-shadow:0 1px 3px rgba(16,24,40,.08);scroll-margin-top:60px}
h2{font-size:21px;margin:0 0 4px;display:flex;align-items:center;gap:10px}
h2 .num{display:inline-grid;place-items:center;width:30px;height:30px;border-radius:50%;background:var(--accent);
color:#fff;font-size:15px}
.lead{color:var(--ink2);margin:0 0 16px;max-width:85ch}
h3{font-size:16px;margin:28px 0 8px;padding-bottom:4px;border-bottom:1px solid var(--line)}
p{max-width:85ch}
.note{color:var(--ink2);font-size:12.8px}
.tbl{overflow-x:auto;margin:8px 0 12px;border:1px solid var(--line);border-radius:10px}
table{border-collapse:collapse;font-size:12.8px;font-variant-numeric:tabular-nums;width:100%}
th,td{padding:7px 10px;border-bottom:1px solid var(--line);text-align:right;vertical-align:top;white-space:nowrap}
th{background:var(--soft);font-weight:600;color:var(--ink2);font-size:12px;position:sticky;top:0}
tbody tr:nth-child(even){background:#fbfcfd}
tbody tr:hover{background:var(--accent-soft)}
tbody tr:last-child td{border-bottom:none}
th:first-child,td:first-child,th.l,td.l{text-align:left}
td.txt{text-align:left}
tr.bad td{color:var(--bad);background:var(--bad-soft)}
tr.warn td{background:var(--warn-soft)}
.chip{display:inline-block;padding:1px 9px;border-radius:999px;font-size:11.5px;font-weight:600}
.chip.GFP{background:var(--gfp-soft);color:var(--gfp)} .chip.RFP,.chip.mCh{background:var(--rfp-soft);color:var(--rfp)}
.chip.BFP{background:#e6ecfb;color:#3451b2}
.chip.flag{background:var(--warn);color:#fff;margin-left:6px}
.steps{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px;margin:6px 0 4px}
.step{border:1px solid var(--line);border-radius:12px;padding:12px 14px 12px 54px;position:relative;background:var(--soft)}
.step .n{position:absolute;left:14px;top:12px;width:28px;height:28px;border-radius:8px;background:var(--accent);
color:#fff;display:grid;place-items:center;font-weight:650;font-size:13px}
.step b{display:block;margin-bottom:2px}
.step .why{color:var(--ink2);font-size:13px}
.step .used{margin-top:7px;font-size:12px;color:var(--accent);background:var(--accent-soft);display:inline-block;
padding:2px 9px;border-radius:6px}
.howto{background:var(--accent-soft);border-left:4px solid var(--accent);border-radius:8px;padding:12px 16px;
margin:6px 0 12px;font-size:13.5px}
.howto b.t{display:block;color:var(--accent);margin-bottom:4px;font-size:12.5px;text-transform:uppercase;letter-spacing:.04em}
.howto ul{margin:4px 0 0;padding-left:20px} .howto li{margin:3px 0}
.figbox{border:1px solid var(--line);border-radius:12px;padding:10px;background:#fff;margin:6px 0 8px;text-align:center}
img.fig{max-width:100%;display:block;margin:0 auto}
.thumbs{display:flex;flex-wrap:wrap;gap:14px}
.thumbs figure{margin:0;width:250px} .thumbs img{width:250px;border-radius:8px;border:1px solid var(--line)}
figcaption{font-size:12px;color:var(--ink2);margin-top:4px}
details{margin:14px 0;border:1px solid var(--line);border-radius:10px;padding:10px 14px;background:var(--soft)}
summary{cursor:pointer;font-weight:600;color:var(--accent)}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12.5px;color:var(--ink2);margin:4px 0}
.legend span::before{content:"";display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:5px;
vertical-align:-2px;background:var(--c)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:18px} @media(max-width:800px){.grid2{grid-template-columns:1fr}}
ul.caveats li{margin:5px 0}
code{background:var(--soft);padding:1px 5px;border-radius:4px;font-size:12.5px}
footer{color:var(--ink2);font-size:12px;text-align:center;margin-top:10px}
@media print{header.hero{padding:16px;color:#000;background:none}nav.top{display:none}main{margin:0}
section.card{box-shadow:none;border:1px solid var(--line);break-inside:avoid-page}}
"""


# ------------------------------------------------------------------ helpers
def _img(path_or_fig, max_w=None, fmt="png"):
    from PIL import Image
    im = Image.open(path_or_fig)
    if max_w and im.width > max_w:
        im = im.resize((max_w, int(im.height * max_w / im.width)))
    buf = io.BytesIO()
    if fmt == "jpeg":
        im.convert("RGB").save(buf, "JPEG", quality=82)
    else:
        im.save(buf, "PNG", optimize=True)
    return f"data:image/{fmt};base64,{base64.b64encode(buf.getvalue()).decode()}"


def _fmt(v, nd=3):
    if v is None or (isinstance(v, float) and not np.isfinite(v)):
        return "–"
    if isinstance(v, (bool, np.bool_)):
        return "yes" if v else "no"
    if isinstance(v, (int, np.integer)):
        return f"{v:,}"
    if isinstance(v, (float, np.floating)):
        a = abs(v)
        if float(v).is_integer() and a >= 10:
            return f"{int(v):,}"
        if a == 0:
            return "0"
        if a >= 1000:
            return f"{v:,.0f}"
        if a >= 10:
            return f"{v:.1f}"
        return f"{v:.{nd}g}"
    return html.escape(str(v))


def _table(df, text_cols=(), row_class=None, html_cols=()):
    cols = list(df.columns)
    out = ["<div class='tbl'><table><thead><tr>"]
    out += [f"<th class='{'l' if c in text_cols else ''}'>{html.escape(str(c))}</th>" for c in cols]
    out.append("</tr></thead><tbody>")
    for i, r in df.iterrows():
        cls = row_class(r) if row_class else ""
        out.append(f"<tr class='{cls}'>")
        for c in cols:
            v = r[c]
            if c == "Channel" and v in ("GFP", "RFP", "mCh", "BFP"):
                cell = f"<span class='chip {v}'>{v}</span>"
            elif c in html_cols:
                cell = str(v)
            else:
                cell = _fmt(v)
            out.append(f"<td class='{'txt' if c in text_cols else ''}'>{cell}</td>")
        out.append("</tr>")
    out.append("</tbody></table></div>")
    return "".join(out)


def _wells_of(wells, label):
    return ", ".join(wells.loc[wells.label == label, "well"])


# ------------------------------------------------------------------ sections
def _rationale(wells, fields, cells):
    by_used = fields[(fields.label == C.PARENTAL) & (fields.excluded == "")]
    by_txt = ", ".join(f"{w} ({n} img)" for w, n in by_used.groupby("well").size().items()) or "none"
    steps = [
        ("1. Camera dark subtraction", "Removes the camera's constant offset (~100 counts) so intensities start at 0.",
         C.DARK_FILE.name),
        ("2. Flat-field correction", "Illumination is brighter in the centre than the corners; a uniform fluorescent "
         "solution shows that pattern, and dividing by it makes a cell's brightness independent of its position. "
         "BFP: no reference (not in the mix), dark subtraction only.",
         f"{C.REFERENCE} mix: {_wells_of(wells, C.REFERENCE)} (all fields)"),
        ("3. Out-of-focus detection", "Defocused fields give wrong outlines and blurred intensities; they are "
         "detected automatically from brightfield edge sharpness and removed.", "Brightfield of every cell well"),
        ("4. Cell segmentation", "Every cell is measured individually so cell-to-cell variation is kept.",
         "Brightfield of every in-focus field (Cellpose-SAM)"),
        ("5. Budding vs optical overlap", "A mother and its bud share cytoplasm, so they are one cell. Cells lying on "
         "top of each other add up their fluorescence, so they are excluded.", "Segmentation masks"),
        ("6. Background subtraction", "Removes medium fluorescence and out-of-focus haze, measured next to the cells "
         "in the same image.", "Cell-free pixels of each field"),
        ("7. Autofluorescence & detection threshold", "Signal of cells with no FP; defines 0 and the noise level "
         f"used to call a cell 'expressing' (> {C.EXPRESSING_Z:g} SD) or BFP+.",
         f"{C.PARENTAL}: {by_txt}"),
        ("8. Integration filter", "BFP marks construct integration; Syn/TEF cells without BFP lost or never got the "
         "construct and are not analysed.", "BFP channel; threshold from BY4741"),
        ("9. Normalisation to reference", "Expresses brightness as fold change of a fixed standard, so values are "
         "comparable between experiments.",
         f"{C.REFERENCE}: {_wells_of(wells, C.REFERENCE)} minus {C.BLANK}: {_wells_of(wells, C.BLANK)}"),
        ("10. Nuclear localisation", "No nuclear marker: the nucleus is taken as a 0.9 µm-radius disk at the brightest "
         "spot of each cell. For every glowing cell: ratio = FP signal in the nucleus / FP signal of the whole cell "
         "(both after background and autofluorescence subtraction); the ratios are averaged per sample.",
         "Every glowing cell of every sample"),
    ]
    cards = "".join(
        f"<div class='step'><span class='n'>{a.split('.')[0]}</span><b>{html.escape(a.split('. ', 1)[1])}</b>"
        f"<div class='why'>{html.escape(b)}</div><div class='used'>Sample used: {html.escape(c)}</div></div>"
        for a, b, c in steps)
    return (
        "<p class='lead'>The goal is to measure, cell by cell, <b>how much FP each construct makes</b> and <b>how much "
        "of it sits in the nucleus</b>. Raw camera numbers are affected by the camera itself, uneven light, the medium "
        "and the yeast's own natural glow, so each of these is removed first. Brightness is then given relative to a "
        "FP mix measured on the same day, so different days can be compared.</p>"
        f"<div class='steps'>{cards}</div>"
    )


def _images_per_sample(wells, fields, ref_fov, cells):
    rows = []
    for _, w in wells.iterrows():
        f = fields[fields.well == w.well]
        if len(f):
            g = cells[cells.well == w.well]
            n_exc = int((f.excluded != "").sum())
            rows.append({"Well": w.well, "Group": _gname(w.group), "Sample": w.label, "Images acquired": len(f),
                         "Excluded (out of focus)": n_exc, "Images used": len(f) - n_exc,
                         "Cells segmented": len(g), "Cells passing QC": int(g.use.sum()) if len(g) else 0,
                         "Cells analysed": int(g.analysed.sum()) if len(g) else 0,
                         "% overlap excluded": 100 * g.overlap.mean() if len(g) else np.nan,
                         "% budded": 100 * g[g.use].budded.mean() if g.use.any() else np.nan,
                         "% BFP+": 100 * g[g.use].bfp_positive.mean() if g.use.any() else np.nan})
        else:
            r = ref_fov[ref_fov.well == w.well]
            rows.append({"Well": w.well, "Group": _gname(w.group), "Sample": w.label, "Images acquired": len(r),
                         "Excluded (out of focus)": 0, "Images used": len(r),
                         "Cells segmented": np.nan, "Cells passing QC": np.nan, "Cells analysed": np.nan,
                         "% overlap excluded": np.nan, "% budded": np.nan, "% BFP+": np.nan})
    df = pd.DataFrame(rows)
    return _table(df, text_cols=("Well", "Group", "Sample"),
                  row_class=lambda r: "bad" if r["Images used"] == 0 else "")


def _gname(g):
    return f"G{int(g)}" if pd.notna(g) and int(g) > 0 else "plate control"


def _annotation_check(well_sum):
    """Wells whose signal does not match the annotation: little signal in the expected colour, or signal in
    the other colour; plus strains with no FP annotated (shown for information)."""
    rows = []
    for _, r in well_sum.iterrows():
        if r.label == C.PARENTAL:
            continue
        exp = r.fp_channel if isinstance(r.fp_channel, str) else None
        g, m = r.pct_GFP_pos, r.pct_mCh_pos
        note = ""
        if r.n_analysed < 30:
            note = f"too few cells to judge (n={int(r.n_analysed)})"
        elif exp is None:
            note = "no FP in the name: shown for information"
        else:
            own, other = (g, m) if exp == "GFP" else (m, g)
            if own < 50 and other >= 50:
                note = "signal is in the OTHER colour: check the annotation"
            elif own < 50:
                note = "little or no signal in the expected colour"
        if note:
            rows.append({"Well": r.well, "Group": _gname(r.group), "Sample": r.label, "Cells": r.n_analysed,
                         "Expected colour": {"GFP": "GFP", "mCh": "RFP"}.get(exp, "none"),
                         "% cells glowing GFP": g, "% cells glowing RFP": m, "% BFP+": r.pct_bfp_positive,
                         "Note": note})
    if not rows:
        return "<p>Every well shows signal in the colour its name says.</p>"
    t = pd.DataFrame(rows)
    return _table(t, text_cols=("Well", "Group", "Sample", "Expected colour", "Note"),
                  row_class=lambda r: "bad" if "OTHER" in r.Note else ("warn" if "little" in r.Note else ""))


def _excluded(fields):
    ex = fields[fields.excluded != ""]
    if not len(ex):
        return "<p>No image was excluded for focus.</p>"
    t = ex[["file", "well", "label", "pos", "excluded", "focus_steepness"]].rename(columns={
        "file": "File", "well": "Well", "label": "Sample", "pos": "Field (0-based)", "excluded": "Reason",
        "focus_steepness": "Edge steepness"})
    thumbs = "".join(
        f"<figure><img src='{_img(C.QC_DIR / f'excluded_{r.well}_p{r.pos}.png', 240)}'>"
        f"<figcaption>{r.well} field {r.pos}: {html.escape(r.excluded)}</figcaption></figure>"
        for r in ex.itertuples() if (C.QC_DIR / f"excluded_{r.well}_p{r.pos}.png").exists())
    return (_table(t, text_cols=("File", "Well", "Sample", "Reason")) +
            f"<p class='note'>Threshold: edge steepness &lt; {C.FOCUS_MIN_STEEPNESS} "
            "(in-focus fields score about 0.5–0.9).</p>"
            f"<div class='thumbs'>{thumbs}</div>")


def _few_cells(fields):
    f = fields[fields.qc_note.str.startswith("few cells", na=False)]
    if not len(f):
        return ""
    t = f[["well", "label", "pos", "n_cells_analysed"]].rename(columns={
        "well": "Well", "label": "Sample", "pos": "Field", "n_cells_analysed": "Cells analysed"})
    return ("<h3>Fields with very few cells</h3><p class='note'>Kept (each cell still passes the per-cell QC), "
            "but focus cannot be judged reliably with so few cells.</p>" + _table(t, text_cols=("Well", "Sample")))


def _qc_overlays(wells, fields, title="Show segmentation examples, one image per sample"):
    items = []
    for _, w in wells.iterrows():
        f = fields[(fields.well == w.well) & (fields.excluded == "")]
        if not len(f):
            continue
        p = int(f.sort_values("n_cells", ascending=False).pos.iloc[0])
        png = C.QC_DIR / f"{w.well}_p{p}.png"
        if png.exists():
            items.append(f"<figure style='margin:0 0 14px'><img class='fig' src='{_img(png, 900, 'jpeg')}'>"
                         f"<figcaption>{w.well} {html.escape(w.label)}, field {p}</figcaption></figure>")
    return (f"<details><summary>{html.escape(title)}</summary>"
            "<div class='howto'><b class='t'>How to read these images</b>Left: the brightfield image with the outline "
            "the computer drew around each cell. Right: the same cells in fluorescence (GFP green, RFP magenta); the "
            "white circle is where the program placed the nucleus."
            "<div class='legend' style='margin-top:6px'><span style='--c:#00c800'>single cell (used)</span>"
            "<span style='--c:#00d0ff'>mother + bud, counted as one cell (used)</span>"
            "<span style='--c:#ff3030'>cells lying on top of each other (not used)</span>"
            "<span style='--c:#ffd000'>cut by the image edge (not used)</span></div></div>"
            + "".join(items) + f"<p class='note'>Every field is in <code>{C.OUT_DIR.name}/{C.QC_DIR.name}/</code>.</p></details>")


def _results_table(well_sum):
    w = well_sum[well_sum.fp_channel.notna()].copy()
    w["Channel"] = w.fp_channel.map({"GFP": "GFP", "mCh": "RFP"})
    w["median fold vs mix"] = w.median_pct_of_ref / 100
    w["IQR fold"] = [f"{a / 100:.3g} – {b / 100:.3g}" if np.isfinite(a) else "–"
                     for a, b in zip(w.iqr_low_pct_of_ref, w.iqr_high_pct_of_ref)]
    w["nuc ratio"] = [f"{m:.3f} ± {sd:.3f}" if np.isfinite(m) else "–" for m, sd in zip(w.mean_nuc_ratio, w.sd_nuc_ratio)]
    t = w[["well", "label", "Channel", "n_analysed", "pct_bfp_positive", "pct_expressing", "median fold vs mix",
           "IQR fold", "median_pct_of_ref", "median_snr_vs_BY4741", "median_area_um2", "n_expressing",
           "nuc ratio", "median_nuc_ratio"]]
    t = t.rename(columns={"well": "Well", "label": "Sample", "n_analysed": "Cells analysed",
                          "pct_bfp_positive": "% BFP+", "pct_expressing": "% expressing",
                          "median_pct_of_ref": "median % of mix", "median_snr_vs_BY4741": "median SNR vs BY4741",
                          "median_area_um2": "median area µm²", "n_expressing": "Expressing cells",
                          "nuc ratio": "nuclear / total (mean ± SD)", "median_nuc_ratio": "nuclear / total (median)"})
    low = t["% expressing"] < 50
    t["Sample"] = [html.escape(l) + ("<span class='chip flag'>low expression</span>" if f else "")
                   for l, f in zip(t.Sample, low)]
    return _table(t, text_cols=("Well", "Sample", "Channel", "IQR fold", "nuclear / total (mean ± SD)"),
                  html_cols=("Sample",),
                  row_class=lambda r: "warn" if "flag" in r.Sample else "")


def _strain_table(strain_sum):
    s = strain_sum[strain_sum.fp_channel.notna()].copy()
    s["strain"] = [st if g == 0 or str(st).startswith("G") else f"{st} (G{int(g)})" for st, g in zip(s.strain, s.group)]
    s["Channel"] = s.fp_channel.map({"GFP": "GFP", "mCh": "RFP"})
    s["fold vs mix (mean of reps)"] = s.rep_mean_of_medians_pct_of_ref / 100
    s["SD between reps"] = s.rep_sd_of_medians_pct_of_ref / 100
    t = s[["strain", "Channel", "wells", "n_analysed", "pct_expressing", "fold vs mix (mean of reps)",
           "SD between reps", "rep_mean_nuc_ratio", "rep_sd_nuc_ratio"]]
    t = t.rename(columns={"strain": "Strain", "wells": "Wells", "n_analysed": "Cells analysed",
                          "pct_expressing": "% expressing", "rep_mean_nuc_ratio": "nuclear / total (mean of reps)",
                          "rep_sd_nuc_ratio": "nuclear / total, SD between reps"})
    return _table(t, text_cols=("Strain", "Channel", "Wells"))


# ------------------------------------------------------------------ main
def _syn_tef_html(tab):
    t = pd.DataFrame({
        "Group": [f"G{g}" for g in tab.group],
        "Channel": tab.colour,
        "Syn wells (fold vs mix)": tab.syn_wells,
        "TEF wells (fold vs mix)": tab.tef_wells,
        "Syn / TEF": tab.syn_over_tef.round(3),
        "Range": [f"{a:.3g}–{b:.3g}" if np.isfinite(a) else "–" for a, b in zip(tab.range_low, tab.range_high)],
        "Note": tab.note})
    return _table(t, text_cols=("Group", "Channel", "Syn wells (fold vs mix)", "TEF wells (fold vs mix)", "Range", "Note"),
                  row_class=lambda r: "bad" if not np.isfinite(r["Syn / TEF"]) else "")


def _group_labels(well_sum, g, ch):
    w = well_sum[(well_sum.group == g) & (well_sum.fp_channel == ch)].sort_values("well")
    return list(w.label)


def make_report(wells, cells, well_sum, strain_sum, fields, ref_fov, refs, af, flat_stats):
    from . import plate_plots as PP
    from .plots import fold_change_figure, histogram_figure, nuclear_figure
    groups = sorted(int(g) for g in well_sum.group.dropna().unique() if int(g) > 0)
    figs = {"bars_fold": PP.summary_bars(cells, well_sum, "fold"), "bars_nuc": PP.summary_bars(cells, well_sum, "nuc"),
            "plate_hist_GFP": PP.plate_histograms(cells, "GFP"), "plate_hist_RFP": PP.plate_histograms(cells, "mCh"),
            "controls": PP.controls_figure(cells, well_sum)}
    syn_tef = PP.syn_tef_table(well_sum)
    figs["syn_tef"] = PP.syn_tef_figure(syn_tef)
    for g in groups:
        lab = {ch: _group_labels(well_sum, g, ch) for ch in ("GFP", "mCh")}
        t, pre = f"_G{g}", f"Group {g} · "
        figs[f"hist_GFP{t}"] = histogram_figure(cells, "GFP", lab["GFP"], t, pre) if lab["GFP"] else None
        figs[f"hist_RFP{t}"] = histogram_figure(cells, "mCh", lab["mCh"], t, pre) if lab["mCh"] else None
        figs[f"fold_GFP{t}"] = fold_change_figure(cells, "GFP", lab["GFP"], t, pre) if lab["GFP"] else None
        figs[f"fold_RFP{t}"] = fold_change_figure(cells, "mCh", lab["mCh"], t, pre) if lab["mCh"] else None
        figs[f"nuclear{t}"] = nuclear_figure(cells, lab, t, pre)

    n_img = len(fields)
    n_exc = int((fields.excluded != "").sum())
    ref_t = refs.rename(columns={"channel": "Channel", "source": "Source", "value": "Reference value (counts)",
                                 "blank_subtracted": "Medium blank subtracted"})
    af_t = af.rename(columns={"channel": "Channel", "BY4741_median": "BY4741 median (above background)",
                              "BY4741_robust_sd": "BY4741 SD (robust)", "n_cells": "Cells"})
    mixw = " vs ".join(wells.loc[wells.label == C.REFERENCE, "well"])
    fl_t = flat_stats.rename(columns={"channel": "Channel", "n_images": "Images", "flat_min": "Min",
                                      "flat_max": "Max", "corner_to_centre": "Corner / centre",
                                      "between_mix_wells_corr": f"{mixw} correlation"})

    def fig(key, cap):
        f = figs.get(key)
        return f"<div class='figbox'><img class='fig' src='{_img(f)}' alt='{html.escape(cap)}'></div>" if f else ""

    def howto(*items, title="How to read this plot"):
        return f"<div class='howto'><b class='t'>{title}</b><ul>" + "".join(f"<li>{i}</li>" for i in items) + "</ul></div>"

    def same_as(where):
        return f"<p class='note'>Read it the same way as {where}.</p>"

    bars_help = howto(
        "One small panel per construct. Along the bottom are the <b>four groups</b>, so you can compare the same "
        "construct between groups.",
        "Each <b>bar</b> is the average of the two replicate wells of that group; each <b>dot</b> is one well. Two "
        "dots far apart = the replicates disagree.",
        "A <b>hollow dot</b> is a well where fewer than half of the cells glow: a failed or very weak construct.",
        "Each panel has its <b>own scale</b> (TEF is much brighter than Syn), so compare bars within a panel.")
    bars_fold_extra = howto(
        "The height is the brightness of the middle cell compared with the reference mix (1 = as bright as the mix).",
        "The <b>dashed line</b> is the no-FP level: bars at or below it are not really glowing.",
        title="Brightness bars")
    bars_nuc_extra = howto(
        "The height is the <b>nuclear / total ratio</b>: for each glowing cell, the FP signal in the nucleus divided by "
        "the FP signal of the whole cell, averaged over the cells of the well. 0.3 = 30% of the glow is in the nucleus.",
        "Hollow dots (few glowing cells) are not reliable here.",
        title="Nuclear bars")
    plate_hist_help = howto(
        "One outline per <b>group</b> (shade of green or red, darkest = G1), replicate wells pooled, for the same construct.",
        "<b>Top, brightness</b> on a log scale: each step to the right is 10× brighter. The <b>grey area</b> is yeast "
        "without FP. An outline sitting on the grey area means the cells do not glow.",
        "<b>Bottom, nucleus</b>: the per-cell nuclear / total ratio; further right = more of the glow in the nucleus.",
        "Two peaks in one outline usually means the two replicate wells differ (for example one failed).")
    controls_help = howto(
        "Each group also carries its own fusion-protein controls (one well each). Each <b>dot</b> is the middle cell, "
        "the <b>line</b> covers the middle half of the cells; shade = group (darkest = G1).",
        "Log scale: each grid line is 10× the one below. Grey band = no-FP level; dashed = the mix.")
    hist_help = howto(
        "Each <b>row is one sample</b> of this group. Every bar counts how many cells have that value: a tall, narrow "
        "peak means the cells behave alike; a wide spread means they differ a lot from each other.",
        "<b>Left, brightness.</b> 1 = as bright as the reference mix, 10 = ten times brighter. The <b>grey outline</b> "
        "is the parent strain (BY4741), which has no FP. Coloured bars on top of the grey outline = not really glowing.",
        "<b>Right, nucleus.</b> For each glowing cell, the FP signal in the nucleus divided by the FP signal of the "
        "whole cell. Further right = more of the glow in the nucleus. The <b>dashed line</b> is the sample mean.",
        "On the left, the <b>black line</b> marks the middle cell (median).")
    fold_help = howto(
        "Each <b>dot is one cell</b>. The box holds the middle half of the cells and the thick line is the middle "
        "cell (median).",
        "The height is the brightness compared with the reference mix; the <b>dashed line at 1</b> = as bright as "
        "the mix. The scale is <b>logarithmic</b>: each grid line is 10 times the one below.",
        "The <b>grey band</b> is the range of cells without FP (BY4741); dots inside it are not really glowing. Cells "
        "with no signal at all sit on the bottom line (0.001).",
        "Compare GFP only with GFP, and RFP only with RFP: each colour has its own reference.")
    nuc_help = howto(
        "Each <b>dot is one glowing cell</b>; the height is its <b>nuclear / total ratio</b>: FP signal in the nucleus "
        "divided by the FP signal of the whole cell (0.3 = 30% of the glow is in the nucleus).",
        "The box holds the middle half of the cells, the thick line is the middle cell, and the <b>white diamond</b> "
        "is the sample mean (the value in the tables).",
        "Even a protein spread evenly through the cell gives a ratio above 0 (the nucleus region is part of the cell "
        "and blur adds signal), so compare samples with each other rather than with 0.",
        "Samples with very few glowing cells (failed constructs) give unreliable values here.")

    n_low = int((well_sum[well_sum.fp_channel.notna()].pct_expressing < 50).sum())
    kpi = (f"<div class='kpi'><div><b>{len(groups)}</b>groups · {len(wells)} wells</div>"
           f"<div><b>{n_img - n_exc} / {n_img}</b>cell images used</div>"
           f"<div class='{'alert' if n_exc else ''}'><b>{n_exc}</b>images excluded (out of focus)</div>"
           f"<div><b>{int(cells.analysed.sum()):,}</b>cells analysed</div>"
           f"<div class='{'alert' if n_low else ''}'><b>{n_low}</b>wells with low expression</div></div>")

    nav_groups = "".join(f"<a href='#g{g}'>G{g}</a>" for g in groups)
    group_secs = []
    for i, g in enumerate(groups):
        ws_g = well_sum[well_sum.group == g]
        wl = wells[wells.group == g]
        names = ", ".join(sorted(set(wl.base) - set(sum(C.CONSTRUCTS.values(), []))))
        first = i == 0
        group_secs.append(f"""
<section class='card' id='g{g}'>
<h2><span class='num'>{4 + i}</span>Group {g}</h2>
<p class='lead'>Wells {wl.well.min()}–{wl.well.max()} (plate rows {wl.well.str[0].min()}–{wl.well.str[0].max()}, columns 1–6):
the four constructs in duplicate, plus this group's controls: {html.escape(names)}.</p>
{_results_table(ws_g)}
<h3>Brightness and nuclear share per sample: GFP</h3>
{hist_help if first else same_as("the Group " + str(groups[0]) + " histograms")}
{fig(f"hist_GFP_G{g}", f"G{g} GFP histograms")}
<h3>Brightness and nuclear share per sample: RFP</h3>
{same_as("the GFP histograms above")}
{fig(f"hist_RFP_G{g}", f"G{g} RFP histograms")}
<h3>Brightness compared with the reference mix: GFP</h3>
{fold_help if first else same_as("the Group " + str(groups[0]) + " fold-change plots")}
{fig(f"fold_GFP_G{g}", f"G{g} GFP fold change")}
<h3>Brightness compared with the reference mix: RFP</h3>
{fig(f"fold_RFP_G{g}", f"G{g} RFP fold change")}
<h3>How much of the protein is in the nucleus</h3>
{nuc_help if first else same_as("the Group " + str(groups[0]) + " nuclear plot")}
{fig(f"nuclear_G{g}", f"G{g} nuclear localisation")}
{_qc_overlays(wl, fields, f"Show segmentation examples for group {g}, one image per well")}
</section>""")

    body = f"""
<header class='hero'><div class='in'>
<h1>Yeast FP imaging: whole-plate report</h1>
<div class='meta'>Generated {dt.datetime.now():%d %b %Y, %H:%M} · data folder: {html.escape(str(C.DATA_DIR))}</div>
</div></header>
<nav class='top'><div class='in'><a href='#rationale'>Rationale</a><a href='#qc'>Quality control</a>
<a href='#plate'>Plate overview</a>{nav_groups}<a href='#caveats'>Caveats</a></div></nav>
<main>
{kpi}

<section class='card' id='rationale'>
<h2><span class='num'>1</span>Rationale and samples used</h2>
<p class='lead'>The plate holds <b>{len(groups)} groups</b>. Each group occupies two plate rows (group 1 = rows A–B,
group 2 = C–D, …), columns 1–6: the four constructs (#1 SynGFP, #2 TEFGFP, #3 SynRFP, #4 TEFRFP) in duplicate, and
four fusion-protein controls. Column 7 holds the plate-wide controls (BY4741, Medium, GFPxRFP mix), shared by all
groups. Every group is processed with exactly the same corrections and thresholds.</p>
{_rationale(wells, fields, cells)}
</section>

<section class='card' id='qc'>
<h2><span class='num'>2</span>Quality control</h2>
<p class='lead'>Which images and cells went into the analysis, whether each well glows in the colour its name says,
and checks that the corrections worked.</p>
<h3>Does the signal match the annotation?</h3>
<p class='note'>Wells where most cells do not glow in the expected colour, or that have too few cells to judge. Construct failures are kept in the analysis;
a well that glows in the <b>other</b> colour may be mislabelled.</p>
{_annotation_check(well_sum)}
<h3>Images per sample</h3>
{_images_per_sample(wells, fields, ref_fov, cells)}
<p class='note'>A cell is <b>analysed</b> when it is not cut by the image edge, does not lie on top of another cell,
is {C.MIN_CELL_AREA_UM2:g}–{C.MAX_CELL_AREA_UM2:g} µm², has no over-exposed pixel and, for Syn/TEF constructs, is BFP+
(construct integrated). Mix and Medium wells have no cells; their whole image is used. Red rows: no usable image.</p>
<h3>Images left out because they were not in focus</h3>
{_excluded(fields)}
{_few_cells(fields)}
<h3>Illumination correction (flat-field)</h3>
<div class='grid2'><div class='figbox'><img class='fig' src='{_img(C.OUT_DIR / "flatfields_GFP_mCh.png", 700)}' alt='flat-fields'></div>
{howto("This map shows how evenly the microscope lights the image (left GFP, right mCherry). Light = more light, "
       "dark = less.",
       "The centre gets more light than the corners, so the same cell would look dimmer at the corner. Every image "
       "is divided by this map to cancel that.",
       "It was measured from the GFPxRFP mix, which is a uniform liquid, so any pattern comes from the microscope.",
       title="What this is")}</div>
{_table(fl_t, text_cols=("Channel",))}
<div class='grid2'><div>
<h3>Reference values (GFPxRFP mix)</h3>
{_table(ref_t, text_cols=("Channel", "Source"))}
<p class='note'>All brightness values are divided by the REFERENCE row.</p>
</div><div>
<h3>Natural glow of yeast without FP (BY4741)</h3>
{_table(af_t, text_cols=("Channel",))}
<p class='note'>Subtracted from every cell. A cell counts as glowing when it is more than {C.EXPRESSING_Z:g} SD above this.</p>
</div></div>
{_qc_overlays(wells[wells.group == 0], fields, "Show segmentation examples for the plate controls (column 7)")}
</section>

<section class='card' id='plate'>
<h2><span class='num'>3</span>Plate overview: the four groups side by side</h2>
<p class='lead'>The same construct in different groups. Per-group detail follows in the next sections.</p>
<h3>Brightness per construct and group</h3>
{bars_help}{bars_fold_extra}
{fig("bars_fold", "summary bars brightness")}
<h3>Synthetic promoter compared with TEF1, within each group</h3>
{howto(
    "The mix reference is one number per colour for the whole plate, so it cannot remove differences between groups: "
    "the same TEFGFP construct differs several-fold from group to group. Each group made Syn and TEF in the same "
    "colour on the same day, so dividing Syn by TEF <b>within the group</b> cancels most of that.",
    "The height is how bright the Syn construct is <b>as a percentage of TEF</b> in the same group and colour: "
    "5% = Syn is twenty times dimmer than TEF; 100% would be as bright as TEF.",
    "The <b>bar</b> uses both replicate wells; the <b>black line</b> spans the single-well combinations, so a long "
    "line = the replicates disagree. The <b>dashed line</b> is the mean over the groups.",
    "Wells where fewer than half of the cells glow (failed constructs) are left out; if a whole construct failed, the "
    "group shows n/a.",
    "GFP and RFP can be compared here more fairly than with the mix fold, because each ratio is within one colour; "
    "they still use different FPs, so treat a GFP/RFP difference with care.")}
{fig("syn_tef", "Syn vs TEF per group")}
{_syn_tef_html(syn_tef)}
<h3>Nuclear localisation per construct and group</h3>
{bars_nuc_extra}
{fig("bars_nuc", "summary bars nuclear")}
<h3>Distributions of all groups: GFP constructs</h3>
{plate_hist_help}
{fig("plate_hist_GFP", "plate histograms GFP")}
<h3>Distributions of all groups: RFP constructs</h3>
{same_as("the GFP plot above")}
{fig("plate_hist_RFP", "plate histograms RFP")}
<h3>Fusion-protein controls of every group</h3>
{controls_help}
{fig("controls", "protein controls")}
<h3>All strains (replicate wells pooled)</h3>
{_strain_table(strain_sum)}
<p class='note'>"SD between reps" shows how well the two replicate wells agree. A large SD usually means one replicate
failed: check the group's per-well table.</p>
<details><summary>What the table columns mean</summary><ul class='note'>
<li><b>% BFP+</b>: cells that carry the integrated construct (BFP marker).</li>
<li><b>% expressing</b>: cells glowing clearly above the no-FP strain.</li>
<li><b>fold vs mix</b>: brightness of the middle cell compared with the reference mix (1 = same brightness).
<b>IQR fold</b>: the range covering the middle half of the cells. <b>% of mix</b> is the same number ×100.</li>
<li><b>SNR vs BY4741</b>: how many times the signal is larger than the natural noise of cells without FP.</li>
<li><b>nuclear / total</b>: for each glowing cell, FP signal in the nucleus region divided by the FP signal of the
whole cell (both after background and autofluorescence subtraction, per channel); then the mean ± SD, and the median,
over the glowing cells of the well. "mean of reps" = average of the two replicate wells.</li>
<li>GFP and RFP use different references, so fold values cannot be compared between the two colours.</li>
</ul></details>
</section>
{"".join(group_secs)}

<section class='card' id='caveats'>
<h2><span class='num'>!</span>Caveats</h2>
<ul class='caveats'>
<li>There is no nuclear stain, so the nucleus is estimated as a small disk at the brightest spot of each cell, in 2D
images, so blur from above and below adds to it. The nuclear / total ratio is best used to compare samples; it is not
an exact fraction. Cytoplasmic proteins on the plate (ENO2 in G2, PGK1 in G1, CDC19 in G3) show the value a
non-nuclear protein gives.</li>
<li>Very dim cells give noisy ratios; only glowing cells are used, and samples with few glowing cells are flagged.</li>
<li>The two mix wells can differ in brightness (see the reference values); the reference is their average. This
shifts all fold values of a colour by the same factor, but does not change how samples compare.</li>
<li>All per-cell data and intermediate tables are in <code>{C.OUT_DIR.name}/results.xlsx</code>. Settings are in
<code>pipeline/config.py</code>.</li>
</ul>
</section>
<footer>Generated automatically by <code>run_pipeline.py analyze</code></footer>
</main>
"""
    out = C.OUT_DIR / "report.html"
    out.write_text(f"<!doctype html><html lang='en'><head><meta charset='utf-8'>"
                   f"<meta name='viewport' content='width=device-width,initial-scale=1'>"
                   f"<title>FP Imaging Report: whole plate</title><style>{CSS}</style></head><body>{body}</body></html>",
                   encoding="utf-8")
    return out
