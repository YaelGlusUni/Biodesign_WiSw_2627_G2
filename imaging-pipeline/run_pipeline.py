"""Yeast FP imaging pipeline.

Usage (from this folder):
    python run_pipeline.py segment          # Cellpose on every cell well (slow, cached in results/masks)
    python run_pipeline.py analyze          # corrections, measurements, tables, QC images, plots
    python run_pipeline.py all              # both
    python run_pipeline.py report           # redraw figures + report from the last analysis (fast)
Options:
    --wells C01 D03 ...                     # restrict to some wells
    --redo-seg                              # ignore cached masks
"""
import argparse
import sys
import time
import warnings

warnings.filterwarnings("ignore", message=".*ND2File file not closed.*")

from pipeline import config as C
from pipeline.io_utils import list_wells, read_stack


def cell_wells(wells):
    return wells[~wells.label.isin([C.BLANK, C.REFERENCE])]


def stage_segment(wells, redo=False):
    from pipeline.qc import field_status, focus_metrics
    from pipeline.segmentation import get_masks
    todo = cell_wells(wells)
    t0 = time.time()
    for _, w in todo.iterrows():
        a = read_stack(w.file)
        for p in range(a.shape[0]):
            reason, _ = field_status(w.well, p, focus_metrics(a[p, C.CH["BF"]]))
            if reason:
                print(f"[segment] {w.well} p{p}: skipped ({reason})", flush=True)
                continue
            t = time.time()
            m = get_masks(w.well, p, a[p, C.CH["BF"]], redo=redo)
            print(f"[segment] {w.well} p{p}: {m.max()} objects ({time.time() - t:.0f}s)", flush=True)
    print(f"[segment] done in {(time.time() - t0) / 60:.1f} min", flush=True)


def stage_analyze(wells):
    from pipeline.analysis import run_analysis
    run_analysis(wells)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("stage", choices=["segment", "analyze", "all", "report"])
    ap.add_argument("--wells", nargs="*")
    ap.add_argument("--redo-seg", action="store_true")
    args = ap.parse_args()

    if args.stage == "report":
        from pipeline.analysis import rebuild_report
        print(f"[report] {rebuild_report()}")
        return
    wells = list_wells()
    if args.wells:
        keep = set(args.wells) | set(wells.loc[wells.label.isin([C.PARENTAL, C.BLANK, C.REFERENCE]), "well"])
        wells = wells[wells.well.isin(keep)]
    if args.stage in ("segment", "all"):
        stage_segment(wells, redo=args.redo_seg)
    if args.stage in ("analyze", "all"):
        stage_analyze(wells)


if __name__ == "__main__":
    sys.exit(main())
