"""Run corrections + measurements over all wells and build the output tables, QC images and plots."""
import re

import numpy as np
import pandas as pd
import tifffile

from . import config as C
from .corrections import build_flatfields, prepare_dark
from .io_utils import read_stack
from .measure import measure_fov, measure_reference
from .qc import field_status, focus_metrics
from .segmentation import classify_contacts, get_masks


def strain_name(label: str) -> str:
    """'TEFGFP rep1' / 'SynGFP 2' -> 'TEFGFP' / 'SynGFP' (replicate wells pooled per strain)."""
    return re.sub(r"[\s-]*(rep)?\s*\d+$", "", label).strip() if re.match(r"^G\d+\s", label) or " rep" in label \
        else label


def _thumb(well, pos, bf):
    """Small brightfield thumbnail of an excluded field, for the report."""
    from PIL import Image
    Image.fromarray(_n8(bf[::4, ::4])).save(C.QC_DIR / f"excluded_{well}_p{pos}.png")


def _robust_sd(x):
    x = np.asarray(x, float)
    return 1.4826 * np.median(np.abs(x - np.median(x)))


# ------------------------------------------------------------------ main
def run_analysis(wells):
    C.OUT_DIR.mkdir(exist_ok=True)
    C.QC_DIR.mkdir(exist_ok=True)

    print("[analyze] dark frame + flat-fields", flush=True)
    dark = prepare_dark()
    flats, flat_stats = build_flatfields(wells, dark)
    for ch, f in flats.items():
        tifffile.imwrite(C.OUT_DIR / f"flatfield_{ch}.tif", f)
    _save_flat_png(flats)

    # ---- reference (mix) and blank wells: whole-field values
    ref_rows = []
    for _, w in wells[wells.label.isin([C.BLANK, C.REFERENCE])].iterrows():
        a = read_stack(w.file)
        for p in range(a.shape[0]):
            ref_rows.append({"well": w.well, "label": w.label, "pos": p, **measure_reference(a[p], dark, flats)})
    ref_fov = pd.DataFrame(ref_rows)

    # ---- cell wells
    rows, bgs = [], []
    for _, w in wells[~wells.label.isin([C.BLANK, C.REFERENCE])].iterrows():
        a = read_stack(w.file)
        for p in range(a.shape[0]):
            fm = focus_metrics(a[p, C.CH["BF"]])
            reason, note = field_status(w.well, p, fm)
            field = {"well": w.well, "label": w.label, "pos": p, "file": w.file.name, **fm, "qc_note": note}
            if reason:
                bgs.append({**field, "excluded": reason})
                _thumb(w.well, p, a[p, C.CH["BF"]])
                print(f"[analyze] {w.well} p{p}: EXCLUDED ({reason})", flush=True)
                continue
            labels = get_masks(w.well, p, a[p, C.CH["BF"]])
            merged, info, pairs = classify_contacts(labels)
            cells, bg, r_px = measure_fov(a[p], labels, merged, info, dark, flats)
            for c in cells:
                c.update(well=w.well, label=w.label, pos=p, group=int(w.group), base=w.base)
            rows += cells
            n_pair = pd.Series([v["class"] for v in pairs.values()]).value_counts()
            bgs.append({**field, "excluded": "", "n_objects": int(labels.max()), "n_cells": len(cells),
                        **{f"pairs_{k}": int(v) for k, v in n_pair.items()},
                        **{f"background_{k}": v for k, v in bg.items()}})
            print(f"[analyze] {w.well} p{p}: {len(cells)} cells", flush=True)
            _qc_image(w.well, w.label, p, a[p], merged, info, cells, dark, flats, r_px)
    cells = pd.DataFrame(rows)
    bg_fov = pd.DataFrame(bgs)
    cells, refs, af = derive(cells, ref_fov)
    bg_fov = bg_fov.merge(cells.groupby(["well", "pos"]).analysed.sum().rename("n_cells_analysed").reset_index(),
                          on=["well", "pos"], how="left")
    well_sum = summarize(cells, by=["well", "label", "group", "base"])
    strain_sum = summarize_strains(cells, well_sum)

    # ---- write
    cells.to_csv(C.OUT_DIR / "per_cell.csv", index=False)
    well_sum.to_csv(C.OUT_DIR / "per_well_summary.csv", index=False)
    strain_sum.to_csv(C.OUT_DIR / "per_strain_summary.csv", index=False)
    with pd.ExcelWriter(C.OUT_DIR / "results.xlsx") as xw:
        strain_sum.to_excel(xw, sheet_name="per_strain", index=False)
        well_sum.to_excel(xw, sheet_name="per_well", index=False)
        refs.to_excel(xw, sheet_name="reference_values", index=False)
        af.to_excel(xw, sheet_name="autofluorescence", index=False)
        pd.DataFrame(flat_stats).to_excel(xw, sheet_name="flatfield_qc", index=False)
        bg_fov.to_excel(xw, sheet_name="fields", index=False)
        ref_fov.to_excel(xw, sheet_name="mix_blank_fields", index=False)
        pd.DataFrame(_methods()).to_excel(xw, sheet_name="methods", index=False)
        cells.to_excel(xw, sheet_name="per_cell", index=False)
    inputs = dict(wells=wells, cells=cells, well_sum=well_sum, strain_sum=strain_sum, fields=bg_fov,
                  ref_fov=ref_fov, refs=refs, af=af, flat_stats=pd.DataFrame(flat_stats))
    pd.to_pickle(inputs, C.OUT_DIR / "report_inputs.pkl")     # lets `run_pipeline.py report` redo only the report
    from .report import make_report          # also draws the figures
    out = make_report(**inputs)
    print(f"[analyze] wrote results/ and report: {out}", flush=True)


def rebuild_report():
    """Redraw figures and the HTML report from the last analysis, without re-measuring."""
    from .report import make_report
    return make_report(**pd.read_pickle(C.OUT_DIR / "report_inputs.pkl"))


# ------------------------------------------------------------------ derived quantities
def derive(cells: pd.DataFrame, ref_fov: pd.DataFrame):
    """Autofluorescence, reference normalisation, expression calls, nuclear fraction."""
    # QC filter
    cells["excluded_reason"] = ""
    for cond, why in [(cells.touches_edge, "edge"), (cells.overlap, "optical_overlap"),
                      (cells.area_um2 < C.MIN_CELL_AREA_UM2, "too_small"),
                      (cells.area_um2 > C.MAX_CELL_AREA_UM2, "too_large"),
                      (cells.saturated, "saturated")]:
        cells.loc[cond & (cells.excluded_reason == ""), "excluded_reason"] = why
    cells["use"] = cells.excluded_reason == ""

    # reference = mean over mix wells of (mix field - blank field), per channel
    blank = ref_fov[ref_fov.label == C.BLANK]
    mix = ref_fov[ref_fov.label == C.REFERENCE]
    ref_rows = []
    for ch in ("GFP", "mCh"):
        b = blank[ch].median()
        per_well = mix.groupby("well")[ch].mean() - b
        for wl, v in per_well.items():
            ref_rows.append({"channel": ch, "source": wl, "value": v, "blank_subtracted": b})
        ref_rows.append({"channel": ch, "source": "REFERENCE (mean of mix wells)",
                         "value": per_well.mean(), "blank_subtracted": b})
    refs = pd.DataFrame(ref_rows)
    ref = refs[refs.source.str.startswith("REFERENCE")].set_index("channel")["value"]

    # autofluorescence = BY4741 cells (background-subtracted), per channel
    by = cells[(cells.label == C.PARENTAL) & cells.use]
    af = pd.DataFrame([{"channel": ch, "BY4741_median": by[f"{ch}_mean"].median(),
                        "BY4741_robust_sd": _robust_sd(by[f"{ch}_mean"]), "n_cells": len(by)}
                       for ch in C.FLUO])
    afm = af.set_index("channel")

    for ch in C.FLUO:
        a0, sd = afm.loc[ch, "BY4741_median"], afm.loc[ch, "BY4741_robust_sd"]
        cells[f"{ch}_net_mean"] = cells[f"{ch}_mean"] - a0
        cells[f"{ch}_net_sum"] = cells[f"{ch}_sum"] - a0 * cells.area_px
        cells[f"{ch}_expressing"] = cells[f"{ch}_net_mean"] > C.EXPRESSING_Z * sd
        cells[f"{ch}_snr_vs_BY4741"] = cells[f"{ch}_net_mean"] / sd   # net signal in units of BY4741 cell-to-cell SD
    cells["bfp_positive"] = cells["BFP_expressing"]

    for ch in ("GFP", "mCh"):
        a0 = afm.loc[ch, "BY4741_median"]
        cells[f"{ch}_pct_of_ref"] = 100 * cells[f"{ch}_net_mean"] / ref[ch]
        cells[f"{ch}_fold_of_ref"] = cells[f"{ch}_net_mean"] / ref[ch]
        nuc_net = cells[f"{ch}_nuc_sum"] - a0 * cells[f"{ch}_nuc_area_px"]
        tot = cells[f"{ch}_net_sum"]
        ok = cells[f"{ch}_expressing"] & (tot > 0)
        cells[f"{ch}_nuc_pct"] = np.where(ok, 100 * nuc_net / tot, np.nan)
        # main nuclear readout: per-cell ratio nuclear FP signal / total cell FP signal (both AF-subtracted)
        cells[f"{ch}_nuc_ratio"] = cells[f"{ch}_nuc_pct"] / 100
        cyto_mean = (tot - nuc_net) / (cells.area_px - cells[f"{ch}_nuc_area_px"])
        cells[f"{ch}_nc_ratio"] = np.where(ok, (nuc_net / cells[f"{ch}_nuc_area_px"]) / cyto_mean, np.nan)
        # nuclear % expected for a uniform (cytoplasmic) protein = nucleus disk area / cell area
        cells[f"{ch}_nuc_area_pct"] = 100 * cells[f"{ch}_nuc_area_px"] / cells.area_px

    # pick the reporting channel for each strain
    cells["strain"] = cells.label.map(strain_name)
    cells["fp_channel"] = cells.label.map(C.fp_channel)
    for col in ("net_mean", "pct_of_ref", "fold_of_ref", "snr_vs_BY4741", "expressing",
                "nuc_pct", "nuc_ratio", "nc_ratio", "nuc_area_pct"):
        cells[f"fp_{col}"] = [r[f"{r.fp_channel}_{col}"] if isinstance(r.fp_channel, str) else np.nan
                              for _, r in cells.iterrows()]

    # nuclear enrichment relative to the non-nuclear reference (ENO2) in the same channel
    cells["fp_nuc_rel_ENO2"] = np.nan
    for ch, ctrl in C.CYTO_CONTROL.items():
        base = cells.loc[(cells.label == ctrl) & cells.use, f"{ch}_nuc_pct"].median()
        sel = cells.fp_channel == ch
        cells.loc[sel, "fp_nuc_rel_ENO2"] = cells.loc[sel, "fp_nuc_pct"] / base

    # the cells that count for a strain: QC-passing, and BFP+ for the integration constructs
    cells["construct"] = cells.label.map(C.is_bfp_construct)
    cells["analysed"] = cells.use & (~cells.construct | cells.bfp_positive)
    return cells, refs, af


def _q(x, q):
    x = pd.Series(x).dropna()
    return x.quantile(q) if len(x) else np.nan


def summarize(cells, by):
    out = []
    for key, g in cells.groupby(by, sort=False):
        u = g[g.use]
        a = g[g.analysed]
        e = a[a.fp_expressing == True]  # noqa: E712
        out.append({
            **dict(zip(by, key if isinstance(key, tuple) else (key,))),
            "fp_channel": g.fp_channel.iloc[0],
            "n_objects": len(g),
            "n_qc_pass": len(u),
            "pct_excluded_overlap": 100 * g.overlap.mean(),
            "pct_budded": 100 * u.budded.mean() if len(u) else np.nan,
            "pct_crowded": 100 * (u.n_neighbours >= C.CROWDED_MIN_NEIGHBOURS).mean() if len(u) else np.nan,
            "pct_bfp_positive": 100 * u.bfp_positive.mean() if len(u) else np.nan,
            # every channel, all QC-passing cells: used to check the annotation (signal in the expected colour?)
            "pct_GFP_pos": 100 * u.GFP_expressing.mean() if len(u) else np.nan,
            "pct_mCh_pos": 100 * u.mCh_expressing.mean() if len(u) else np.nan,
            "median_GFP_fold": u.GFP_fold_of_ref.median(),
            "median_mCh_fold": u.mCh_fold_of_ref.median(),
            "n_analysed": len(a),
            "pct_expressing": 100 * a.fp_expressing.mean() if len(a) and g.fp_channel.notna().all() else np.nan,
            "median_pct_of_ref": a.fp_pct_of_ref.median(),
            "mean_pct_of_ref": a.fp_pct_of_ref.mean(),
            "iqr_low_pct_of_ref": _q(a.fp_pct_of_ref, .25),
            "iqr_high_pct_of_ref": _q(a.fp_pct_of_ref, .75),
            "median_snr_vs_BY4741": a.fp_snr_vs_BY4741.median(),
            "median_total_signal": a.fp_net_mean.mul(a.area_px).median(),
            "n_expressing": len(e),
            "mean_nuc_ratio": e.fp_nuc_ratio.mean(),
            "sd_nuc_ratio": e.fp_nuc_ratio.std(),
            "sem_nuc_ratio": e.fp_nuc_ratio.std() / np.sqrt(len(e)) if len(e) > 1 else np.nan,
            "median_nuc_ratio": e.fp_nuc_ratio.median(),
            "median_nuc_pct": e.fp_nuc_pct.median(),
            "median_nuc_area_pct": e.fp_nuc_area_pct.median(),
            "median_nc_ratio": e.fp_nc_ratio.median(),
            "median_nuc_rel_ENO2": e.fp_nuc_rel_ENO2.median(),
            "median_area_um2": u.area_um2.median(),
        })
    return pd.DataFrame(out)


def summarize_strains(cells, well_sum):
    s = summarize(cells.assign(strain=cells.label.map(strain_name)), by=["strain", "group", "base"])
    s = s.rename(columns={c: f"pooled_{c}" for c in s.columns if c.startswith(("median_", "mean_", "iqr_"))})
    ws = well_sum.assign(strain=well_sum.label.map(strain_name))
    reps = ws.groupby("strain").agg(n_wells=("well", "count"), wells=("well", " ".join),
                                    rep_mean_of_medians_pct_of_ref=("median_pct_of_ref", "mean"),
                                    rep_sd_of_medians_pct_of_ref=("median_pct_of_ref", "std"),
                                    rep_mean_nuc_pct=("median_nuc_pct", "mean"),
                                    rep_sd_nuc_pct=("median_nuc_pct", "std"),
                                    rep_mean_nuc_ratio=("mean_nuc_ratio", "mean"),
                                    rep_sd_nuc_ratio=("mean_nuc_ratio", "std"))
    s = s.merge(reps, on="strain", how="left")
    return s.sort_values(["group", "strain"]).reset_index(drop=True)


def _methods():
    return [
        {"step": "1 dark", "what": "Dark-noise.nd2 (3x3 median) subtracted from every fluorescence image"},
        {"step": "2 flat-field", "what": "GFP/mCh: median of all GFPxRFP mix fields, Gaussian-smoothed, mean=1; "
                                        "image = (raw-dark)/flat. BFP: dark only (no BFP in mix)"},
        {"step": "3 segmentation", "what": "Cellpose-SAM (v4) on brightfield at 2x downsampling"},
        {"step": "3b budding/overlap", "what": f"touching pair = bud if area ratio <= {C.BUD_MAX_AREA_RATIO}, neck/diameter "
                                              f"<= {C.NECK_MAX_RATIO}, elongated bud points at mother -> merged into one cell. "
                                              f"Optical overlap if the neighbour fills > {C.OVERLAP_BITE_FRAC:.0%} of a "
                                              "cell's convex hull (a 'bite' left by the cell on top) -> both excluded"},
        {"step": "4a background", "what": f"median of corrected pixels > {C.BG_EXCLUDE_DILATE_PX}px from any object, per field"},
        {"step": "4b autofluorescence", "what": "median background-subtracted mean of BY4741 cells, subtracted per channel"},
        {"step": "5 reference", "what": "mean over G07/H07 of (median mix field - median Medium field); "
                                       "pct_of_ref = 100 * net cell mean / reference"},
        {"step": "6 nuclear ratio", "what": f"no marker: disk r={C.NUC_RADIUS_UM}um at brightest smoothed spot in cell; "
                                       "per cell nuc_ratio = nuclear FP signal / total cell FP signal (both "
                                       "background- and autofluorescence-subtracted, per channel); averaged per sample "
                                       "(mean, SD, SEM); glowing (expressing) cells only"},
        {"step": "7 cells analysed", "what": "QC-pass (not edge, not overlap, size ok, not saturated); "
                                            "Syn/TEF constructs additionally BFP+ (integration marker)"},
    ]


# ------------------------------------------------------------------ images
def _n8(x, lo=None, hi=None):
    if lo is None:
        lo, hi = np.percentile(x, [1, 99.7])
    return np.clip((x - lo) / max(hi - lo, 1e-9) * 255, 0, 255).astype(np.uint8)


def _save_flat_png(flats):
    from PIL import Image
    tiles = [_n8(f, 0.6, 1.2)[::4, ::4] for f in flats.values()]
    Image.fromarray(np.hstack(tiles)).save(C.OUT_DIR / "flatfields_GFP_mCh.png")


def _qc_image(well, label, pos, raw, merged, info, cells, dark, flats, r_px):
    """Half-resolution QC: brightfield with outlines (left) and GFP/mCh composite with nuclei (right).

    Outline colours: green = single cell, cyan = mother+bud merged, red = optical overlap (excluded),
    yellow = touches edge (excluded).
    """
    from PIL import Image, ImageDraw
    from skimage.segmentation import find_boundaries
    from .corrections import correct

    bf = _n8(raw[C.CH["BF"]])
    g = _n8(correct(raw[C.CH["GFP"]], "GFP", dark, flats))
    m = _n8(correct(raw[C.CH["mCh"]], "mCh", dark, flats))
    left = np.stack([bf] * 3, -1)
    right = np.stack([m, g, m], -1)
    colour = {}
    for lab, inf in info.items():
        colour[lab] = ((255, 0, 0) if inf["overlap"] else (255, 220, 0) if inf["touches_edge"]
                       else (0, 220, 255) if inf["budded"] else (0, 255, 0))
    b = find_boundaries(merged, mode="inner")
    lut = np.zeros((merged.max() + 1, 3), np.uint8)
    for lab, col in colour.items():
        lut[lab] = col
    left[b] = lut[merged[b]]
    right[b] = (lut[merged[b]] * 0.6).astype(np.uint8)
    img = Image.fromarray(np.hstack([left, right])[::2, ::2])
    d = ImageDraw.Draw(img)
    W = left.shape[1] // 2
    ch = C.fp_channel(label) or "GFP"
    for c in cells:
        y, x = c[f"{ch}_nuc_y"] / 2, c[f"{ch}_nuc_x"] / 2 + W
        rr = r_px / 2
        d.ellipse([x - rr, y - rr, x + rr, y + rr], outline=(255, 255, 255))
    d.text((8, 8), f"{well} {label} p{pos}", fill=(255, 255, 0))
    img.save(C.QC_DIR / f"{well}_p{pos}.png")
