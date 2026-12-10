"""Reading ND2 stacks and the well annotation."""
import re
import warnings

import nd2
import numpy as np
import pandas as pd

from . import config as C


def _construct_names():
    """'#1' -> 'SynGFP' etc., from the 'Def.' sheet ('#1  Synthetic GFP', '#2  TEF GFP', ...)."""
    out = {}
    try:
        d = pd.read_excel(C.ANNOTATION_XLSX, sheet_name="Def.", header=None)
    except ValueError:
        return out
    for k, v in zip(d[0], d[1]):
        m = re.match(r"#\s*(\d+)", str(k).strip())
        if m and isinstance(v, str):
            words = v.split()
            fp = words[-1].upper()
            prom = "Syn" if words[0].lower().startswith("synth") else words[0]
            out[m.group(1)] = f"{prom}{fp}"
    return out


def _group_layout():
    """Parse the 'all groups' sheet.

    Each group is a block 'Strains group N' followed by two rows of six names.  Group N occupies plate rows
    2N-1 and 2N (group 1 = A/B, group 2 = C/D, ...), columns 1-6, in the same layout as the sheet.
    Names 'G1 #3-2' are construct #3, replicate 2.
    """
    try:
        d = pd.read_excel(C.ANNOTATION_XLSX, sheet_name="all groups", header=None)
    except ValueError:
        return pd.DataFrame(columns=["well", "label", "group", "base", "rep"])
    names = _construct_names()
    rows, g, block = [], None, []
    for _, r in d.iterrows():
        first = str(r[0]).strip()
        m = re.match(r"Strains group\s*(\d+)", first, re.I)
        if m:
            g, block = int(m.group(1)), []
            continue
        vals = [str(v).strip() for v in r if isinstance(v, str) and v.strip()]
        if g is None or not vals:
            continue
        block.append(vals)
        row_letter = chr(ord("A") + 2 * (g - 1) + len(block) - 1)
        for col, name in enumerate(vals, start=1):
            m2 = re.match(r"G\d+\s*#\s*(\d+)\s*-\s*(\d+)", name)
            if m2:
                base = names.get(m2.group(1), f"#{m2.group(1)}")
                rep = int(m2.group(2))
                label = f"G{g} {base} {rep}"
            else:
                base, rep, label = name, np.nan, name
            rows.append({"well": f"{row_letter}{col:02d}", "label": label, "group": g, "base": base, "rep": rep,
                         "sheet_name": name})
    return pd.DataFrame(rows)


def load_annotation() -> pd.DataFrame:
    """Return a table: well, label, group (0 = plate-wide control column), base (construct/strain), rep.

    The 'all groups' sheet defines columns 1-6 of every group; the 'Annotation' sheet supplies the rest
    (column 7: BY4741, Medium, GFPxRFP mix).
    """
    df = pd.read_excel(C.ANNOTATION_XLSX, sheet_name="Annotation")
    df.columns = [str(c).strip().lower() for c in df.columns]
    df = df.rename(columns={"content": "label"})
    df["well"] = df["well"].astype(str).str.strip()
    df["label"] = df["label"].astype(str).str.strip()
    df = df[["well", "label"]].assign(group=0, base=df["label"], rep=np.nan, sheet_name=df["label"])
    lay = _group_layout()
    df = pd.concat([lay, df[~df.well.isin(lay.well)]], ignore_index=True)
    return df.sort_values("well").reset_index(drop=True)


def list_wells() -> pd.DataFrame:
    """One row per well ND2 file, joined to the annotation."""
    rows = []
    for f in sorted(C.DATA_DIR.glob("Well*.nd2")):
        m = re.match(r"Well([A-H]\d{2})_Seq(\d+)", f.stem)
        if m:
            rows.append({"well": m.group(1), "seq": int(m.group(2)), "file": f})
    files = pd.DataFrame(rows)
    ann = load_annotation()
    df = files.merge(ann, on="well", how="left")
    missing = df[df["label"].isna()]
    if len(missing):
        warnings.warn(f"Wells with no annotation: {missing.well.tolist()}")
    unimaged = sorted(set(ann.well) - set(files.well))
    if unimaged:
        warnings.warn(f"Annotated wells with no image file: {unimaged}")
    return df


def read_stack(path) -> np.ndarray:
    """Return float32 array (P, C, Y, X); a single-position file gets P=1."""
    with nd2.ND2File(path) as f:
        a = f.asarray()
        sizes = dict(f.sizes)
    a = a.astype(np.float32)
    if "P" not in sizes:
        a = a[None]
    if "C" not in sizes:
        a = a[:, None]
    return a


def read_dark() -> np.ndarray:
    """Camera dark frame (Y, X), float32."""
    return read_stack(C.DARK_FILE)[0, 0]
