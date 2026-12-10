#!/usr/bin/env python3
"""Independent check of the app's numbers.

Reads the .fcs files again (with FlowCal if it is installed, otherwise with a
small reader in this script), applies the gates from the app's gate file
(gates.json), recomputes event counts, median, geometric mean, robust CV and
noise (CV²) with numpy, and compares them with the app's export
results_per_sample.csv. Nothing here shares code with the app, so agreement
means the app reads the files, applies the gates and computes the statistics
correctly.

Usage (from the project folder):
    python validation/compare_flowcal.py --data data --gates gates.json --results results_per_sample.csv

    --data       folder with the .fcs files (or a list of files)
    --gates      gate file from the app ("Save gates…" in Gating, or gates.json in the ZIP export)
    --results    results_per_sample.csv from the app's Export step (comma or semicolon format)
    --population name of the results population if the gate file says "auto" (default: the
                 population named in the results file)
    --reader     flowcal | builtin (default: flowcal if installed)

Requires numpy. FlowCal is optional:  pip install FlowCal
Exit code 0 when everything agrees, 1 otherwise.
"""
import argparse
import csv
import json
import math
import os
import re
import sys

import numpy as np

REL_TOL = 1e-4  # statistics: relative difference allowed (float32 data, different summation order)


# ---------------------------------------------------------------------------
# Reading FCS files

def read_builtin(path):
    """Minimal FCS 2.0/3.0/3.1 reader (list mode, F/D/I data). Returns ({name: column}, n)."""
    with open(path, "rb") as fh:
        raw = fh.read()
    head = raw[:58].decode("ascii", "replace")
    t0, t1 = int(head[10:18]), int(head[18:26])
    d0, d1 = int(head[26:34] or 0), int(head[34:42] or 0)
    text = raw[t0:t1 + 1].decode("latin-1")
    delim = text[0]
    parts, cur, i = [], "", 1
    while i < len(text):
        c = text[i]
        if c == delim:
            if i + 1 < len(text) and text[i + 1] == delim:  # escaped delimiter
                cur += delim
                i += 2
                continue
            parts.append(cur)
            cur = ""
        else:
            cur += c
        i += 1
    kw = {parts[k].strip().upper(): parts[k + 1].strip() for k in range(0, len(parts) - 1, 2)}
    if d0 == 0 or d1 == 0:
        d0, d1 = int(kw["$BEGINDATA"]), int(kw["$ENDDATA"])
    npar, ntot = int(kw["$PAR"]), int(kw["$TOT"])
    dtype = kw["$DATATYPE"].upper()
    little = kw.get("$BYTEORD", "1,2,3,4").startswith("1")
    end = "<" if little else ">"
    names = [kw.get("$P%dN" % (p + 1), "P%d" % (p + 1)) for p in range(npar)]
    body = raw[d0:d1 + 1]
    if dtype in ("F", "D"):
        arr = np.frombuffer(body, dtype=end + ("f4" if dtype == "F" else "f8"), count=npar * ntot).reshape(ntot, npar)
        cols = {n: arr[:, k].astype(np.float32).astype(np.float64) for k, n in enumerate(names)}
    elif dtype == "I":
        bits = [int(kw["$P%dB" % (p + 1)]) for p in range(npar)]
        if len(set(bits)) != 1 or bits[0] not in (8, 16, 32):
            raise ValueError("builtin reader: mixed or unusual integer widths, please install FlowCal")
        arr = np.frombuffer(body, dtype=end + {8: "u1", 16: "u2", 32: "u4"}[bits[0]], count=npar * ntot).reshape(ntot, npar)
        cols = {}
        for k, n in enumerate(names):
            v = arr[:, k].astype(np.float64)
            rng = float(kw.get("$P%dR" % (k + 1), 2 ** bits[0]))
            v = np.mod(v, 2 ** math.ceil(math.log2(rng))) if rng > 0 else v
            e = kw.get("$P%dE" % (k + 1), "0,0").split(",")
            f1, f2 = float(e[0]), float(e[1]) if len(e) > 1 else 0.0
            if f1 > 0:  # log amplification
                v = (f2 if f2 > 0 else 1.0) * 10 ** (f1 * v / rng)
            cols[n] = v
    else:
        raise ValueError("unsupported $DATATYPE " + dtype)
    return cols, ntot


def read_flowcal(path):
    import FlowCal  # noqa: F401  (imported here so the script runs without it)
    d = FlowCal.io.FCSData(path)
    names = list(d.channels)
    arr = np.asarray(d, dtype=np.float64)
    # float data is stored as float32 in the app as well
    cols = {n: arr[:, k].astype(np.float32).astype(np.float64) for k, n in enumerate(names)}
    return cols, arr.shape[0]


# ---------------------------------------------------------------------------
# Gates (same definition as the app: edges are straight on the transformed axes,
# events beyond the axis range count as lying on its edge)

def transform(tf):
    tf = tf or {"type": "linear"}
    if tf["type"] == "linear":
        return lambda x: np.asarray(x, dtype=np.float64)
    if tf["type"] == "log":
        floor = tf.get("floor") or 1
        return lambda x: np.log10(np.maximum(np.asarray(x, dtype=np.float64), floor))
    if tf["type"] == "biex":
        w = tf.get("w") or 100
        return lambda x: np.arcsinh(np.asarray(x, dtype=np.float64) / (2 * w)) / math.log(10) + math.log10(w)
    raise ValueError("unknown transform " + str(tf))


def axis_values(cols, axis):
    f = transform(axis["tf"])
    lo, hi = sorted(f(np.array(axis["range"], dtype=np.float64)))
    return np.clip(f(cols[axis["ch"]]), lo, hi), f


def points_in_polygon(x, y, poly):
    inside = np.zeros(len(x), dtype=bool)
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        cond = (yi > y) != (yj > y)
        with np.errstate(divide="ignore", invalid="ignore"):
            xcross = (xj - xi) * (y - yi) / (yj - yi) + xi
        inside ^= cond & (x < xcross)
        j = i
    return inside


def gate_mask(cols, plot):
    shape = plot["gate"]["shape"]
    xv, fx = axis_values(cols, plot["x"])
    if shape["type"] == "range":
        a, b = sorted([float(fx(shape["min"])), float(fx(shape["max"]))])
        return (xv >= a) & (xv <= b)
    yv, fy = axis_values(cols, plot["y"])
    poly = [(float(fx(vx)), float(fy(vy))) for vx, vy in shape["vertices"]]
    return points_in_polygon(xv, yv, poly)


def all_masks(cols, n, plots):
    by_id = {p["id"]: p for p in plots}
    masks = {}

    def get(pid):
        if pid == "root":
            return np.ones(n, dtype=bool)
        if pid not in masks:
            p = by_id[pid]
            masks[pid] = get(p["parent"]) & gate_mask(cols, p)
        return masks[pid]

    for p in plots:
        if p.get("gate"):
            get(p["id"])
    return masks


# ---------------------------------------------------------------------------
# Statistics (as described in the app: numpy-style percentiles)

def stats(v):
    v = v[~np.isnan(v)]
    out = {"n": len(v)}
    if not len(v):
        return out
    med = float(np.median(v))
    p1587, p8413 = np.percentile(v, [15.87, 84.13])
    pos = v[v > 0]
    mean = float(np.mean(v))
    sd = float(np.std(v, ddof=1)) if len(v) > 1 else float("nan")
    out.update(
        median=med,
        gmean=float(np.exp(np.mean(np.log(pos)))) if len(pos) else float("nan"),
        robust_cv_percent=100 * (p8413 - p1587) / 2 / med if med > 0 else float("nan"),
        mean=mean,
        sd=sd,
        noise_cv2=(sd / mean) ** 2 if mean > 0 else float("nan"),
    )
    return out


# ---------------------------------------------------------------------------

def read_results(path):
    with open(path, encoding="utf-8-sig") as fh:
        text = fh.read()
    delim = ";" if text.split("\n", 1)[0].count(";") > text.split("\n", 1)[0].count(",") else ","
    rows = list(csv.DictReader(text.splitlines(), delimiter=delim))

    def num(s):
        if s is None or s == "":
            return None
        return float(s.replace(",", ".")) if delim == ";" else float(s)

    return rows, num


def safe_name(t):
    return re.sub(r"^_|_$", "", re.sub(r"[^A-Za-z0-9]+", "_", str(t).strip())) or "gate"


def close(a, b, tol=REL_TOL):
    if a is None or b is None or math.isnan(a) or math.isnan(b):
        return False
    return abs(a - b) <= tol * max(abs(a), abs(b), 1e-12)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", nargs="+", required=True)
    ap.add_argument("--gates", required=True)
    ap.add_argument("--results", required=True)
    ap.add_argument("--population")
    ap.add_argument("--reader", choices=["flowcal", "builtin"])
    a = ap.parse_args()

    reader = a.reader
    if reader is None:
        try:
            import FlowCal  # noqa: F401
            reader = "flowcal"
        except ImportError:
            reader = "builtin"
    read = read_flowcal if reader == "flowcal" else read_builtin
    print("FCS reader: " + ("FlowCal" if reader == "flowcal" else "built-in (install FlowCal for a fully independent reader)"))

    files = {}
    for d in a.data:
        if os.path.isdir(d):
            for f in os.listdir(d):
                if f.lower().endswith(".fcs"):
                    files[f] = os.path.join(d, f)
        else:
            files[os.path.basename(d)] = d

    with open(a.gates, encoding="utf-8") as fh:
        gfile = json.load(fh)
    plots = [p for p in gfile["plots"] if p.get("gate")]
    names = {p["id"]: (p.get("name") or p["id"]) for p in plots}
    rows, num = read_results(a.results)
    pop_name = a.population or (rows[0].get("population") if rows else None)
    pop = gfile.get("resultPopulation")
    if pop in (None, "auto") or pop not in names:
        pop = next((pid for pid, nm in names.items() if nm == pop_name), None)
        if pop is None and pop_name == "All events":
            pop = "root"
    if pop is None:
        sys.exit('Cannot tell which population the results use; give --population "<gate name>".')
    print('Gates: %d; results population: "%s"' % (len(plots), names.get(pop, "All events")))

    cache = {}
    bad = 0
    checked = 0
    print()
    print("%-28s %-16s %10s %12s %12s %8s %10s  %s" % ("sample", "channel", "events", "median", "gMean", "rCV %", "CV2", "result"))
    for r in rows:
        fname, ch = r.get("file"), r.get("channel")
        if not fname or not ch:
            continue
        if fname not in files:
            print("%-28s file %s not found, skipped" % (r["sample"][:28], fname))
            continue
        if fname not in cache:
            cols, n = read(files[fname])
            cache[fname] = (cols, n, all_masks(cols, n, plots))
        cols, n, masks = cache[fname]
        problems = []
        if num(r.get("events_all")) != n:
            problems.append("events %s vs %d" % (r.get("events_all"), n))
        for pid, nm in names.items():
            col = "events_" + safe_name(nm)
            if col in r and r[col] != "":
                mine = int(masks[pid].sum())
                if int(num(r[col])) != mine:
                    problems.append("%s: app %s, here %d" % (nm, r[col], mine))
        sel = masks[pop] if pop != "root" else np.ones(n, dtype=bool)
        s = stats(cols[ch][sel])
        if num(r.get("n_measured")) != s["n"]:
            problems.append("n %s vs %d" % (r.get("n_measured"), s["n"]))
        for key in ("median", "gmean", "robust_cv_percent", "mean", "sd", "noise_cv2"):
            if key in r and r[key] != "":
                if not close(s.get(key), num(r[key])):
                    problems.append("%s: app %s, here %.6g" % (key, r[key], s.get(key)))
        checked += 1
        bad += bool(problems)
        print("%-28s %-16s %10d %12.6g %12.6g %8.3f %10.5f  %s" % (
            r["sample"][:28], ch[:16], s["n"], s.get("median", float("nan")), s.get("gmean", float("nan")),
            s.get("robust_cv_percent", float("nan")), s.get("noise_cv2", float("nan")),
            "OK" if not problems else "DIFFERENT: " + "; ".join(problems)))
    print()
    if not checked:
        print("Nothing compared: no row of the results file matched a file in --data.")
        return 1
    print("%d of %d rows agree (relative tolerance %g for statistics, exact for event counts)." % (checked - bad, checked, REL_TOL))
    return 0 if bad == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
