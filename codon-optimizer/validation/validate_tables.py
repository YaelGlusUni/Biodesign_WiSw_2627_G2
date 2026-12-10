"""Validate the codon optimizer's embedded usage tables against real RefSeq CDSs.

Usage:  python -I validate_tables.py <codon-optimizer.html> <refseq_dir>

Recomputes codon usage from genuine coding sequences, diffs it against the
constants embedded in the app, and reports CAI calibration on genes whose
expression level is independently known.
"""
import gzip
import math
import re
import sys
from collections import Counter, defaultdict

BASES = "TCAG"
CODONS = [a + b + c for a in BASES for b in BASES for c in BASES]

AA_BY_CODON = {}
_TABLE = (
    "FFLLSSSSYY**CC*W"
    "LLLLPPPPHHQQRRRR"
    "IIIMTTTTNNKKSSRR"
    "VVVVAAAADDEEGGGG"
)
for _i, _c in enumerate(CODONS):
    AA_BY_CODON[_c] = _TABLE[_i]

SYNONYMS = defaultdict(list)
for _c, _a in AA_BY_CODON.items():
    SYNONYMS[_a].append(_c)


def parse_embedded(html_path):
    """Pull the USAGE constant out of the app so we compare against the real file."""
    text = open(html_path, encoding="utf-8").read()
    block = re.search(r"const USAGE = \{(.*?)\n\};", text, re.S)
    if not block:
        sys.exit("could not locate the USAGE constant")
    # Entries carry a // provenance line between `bacterial:` and `f:{`.
    body_text = re.sub(r"//[^\n]*", "", block.group(1))
    out = {}
    pattern = re.compile(
        r"(\w+):\s*\{\s*name:\"([^\"]+)\",\s*bacterial:(true|false),\s*f:\{(.*?)\}\s*\}",
        re.S,
    )
    for key, name, _bact, body in (m.groups() for m in pattern.finditer(body_text)):
        freqs = {}
        for codon, value in re.findall(r"([ACGT]{3}):\s*([\d.]+)", body):
            freqs[codon] = float(value)
        if len(freqs) != 64:
            sys.exit(f"{key}: expected 64 codons, parsed {len(freqs)}")
        out[key] = {"name": name, "f": freqs}
    return out


def read_cds(path):
    """Yield (header, sequence) for each record, uppercased."""
    header, chunks = None, []
    with gzip.open(path, "rt") as handle:
        for line in handle:
            line = line.strip()
            if line.startswith(">"):
                if header is not None:
                    yield header, "".join(chunks)
                header, chunks = line, []
            else:
                chunks.append(line.upper())
    if header is not None:
        yield header, "".join(chunks)


def clean_cds(seq):
    """A CDS usable for counting: in frame, ATG start, single terminal stop, ACGT only."""
    if len(seq) < 6 or len(seq) % 3:
        return None
    if set(seq) - set("ACGT"):
        return None
    if not seq.startswith("ATG"):
        return None
    codons = [seq[i:i + 3] for i in range(0, len(seq), 3)]
    if AA_BY_CODON[codons[-1]] != "*":
        return None
    if any(AA_BY_CODON[c] == "*" for c in codons[:-1]):
        return None
    return codons


def usage_table(counts):
    """Counter of codons -> frequency per 1000."""
    total = sum(counts.values())
    return {c: counts.get(c, 0) / total * 1000 for c in CODONS}, total


def weights(freqs):
    """Relative adaptiveness w(c), exactly as the app derives it."""
    w = {}
    for aa, codons in SYNONYMS.items():
        top = max(freqs[c] for c in codons) or 1.0
        for c in codons:
            w[c] = freqs[c] / top
    return w


def cai(codons, w):
    total, n = 0.0, 0
    for c in codons:
        aa = AA_BY_CODON[c]
        if aa == "*" or len(SYNONYMS[aa]) < 2:
            continue
        total += math.log(max(w[c], 1e-4))
        n += 1
    return math.exp(total / n) if n else 1.0


def gc(seq):
    return sum(ch in "GC" for ch in seq) / len(seq) * 100 if seq else 0.0


def pearson(xs, ys):
    n = len(xs)
    mx, my = sum(xs) / n, sum(ys) / n
    num = sum((a - mx) * (b - my) for a, b in zip(xs, ys))
    den = math.sqrt(sum((a - mx) ** 2 for a in xs) * sum((b - my) ** 2 for b in ys))
    return num / den if den else 0.0


# Genes whose expression level is independently well established.
MARKERS = {
    "ecoli": {
        "high": ["tufA", "tufB", "rpsA", "rplA", "ompA", "fusA", "groL", "eno"],
        "low": ["lacI", "araC", "dnaA", "recA", "lexA", "trpR"],
    },
    "yeast": {
        "high": ["TDH3", "PGK1", "ADH1", "ENO2", "TEF1", "TEF2", "PDC1", "FBA1"],
        "low": ["GAL4", "STE2", "HO", "SIR3", "MATALPHA1", "PHO4"],
    },
}


def main():
    html, refdir = sys.argv[1], sys.argv[2]
    embedded = parse_embedded(html)

    files = {
        "human": "human.fna.gz",
        "ecoli": "ecoli.fna.gz",
        "yeast": "yeast.fna.gz",
        "mouse": "mouse.fna.gz",
    }

    for org in ["human", "ecoli", "yeast", "mouse"]:
        path = f"{refdir}/{files[org]}"
        counts = Counter()
        genes = {}
        n_ok = n_skip = 0
        bad_translation = 0

        for header, seq in read_cds(path):
            codons = clean_cds(seq)
            if codons is None:
                n_skip += 1
                continue
            n_ok += 1
            counts.update(codons)

            # Translation fidelity: our genetic code must give a clean protein
            # with a single terminal stop and no internal stop.
            protein = "".join(AA_BY_CODON[c] for c in codons)
            if protein.count("*") != 1 or not protein.endswith("*"):
                bad_translation += 1

            m = re.search(r"\[gene=([^\]]+)\]", header)
            if m:
                genes.setdefault(m.group(1), codons)

        real, total_codons = usage_table(counts)
        mine = embedded[org]["f"]

        w_real, w_mine = weights(real), weights(mine)

        diffs = [(c, mine[c], real[c], mine[c] - real[c]) for c in CODONS]
        diffs.sort(key=lambda r: -abs(r[3]))
        mad = sum(abs(d[3]) for d in diffs) / 64

        r_freq = pearson([mine[c] for c in CODONS], [real[c] for c in CODONS])
        r_w = pearson([w_mine[c] for c in CODONS], [w_real[c] for c in CODONS])

        # Does the embedded table pick the same optimal codon per amino acid?
        same_best, best_diff = 0, []
        for aa, syns in sorted(SYNONYMS.items()):
            if len(syns) < 2:
                continue
            bm = sorted(syns, key=lambda c: (-mine[c], c))[0]
            br = sorted(syns, key=lambda c: (-real[c], c))[0]
            if bm == br:
                same_best += 1
            else:
                best_diff.append(f"{aa}: embedded {bm} vs real {br}")
        n_multi = sum(1 for a, s in SYNONYMS.items() if len(s) > 1)

        # Weighted coding GC, the number the app proposes as the host optimum.
        def wgc(fr):
            num = sum(fr[c] * sum(ch in "GC" for ch in c) for c in CODONS)
            return num / (sum(fr.values()) * 3) * 100

        print(f"\n{'=' * 72}\n{embedded[org]['name']}  ({org})\n{'=' * 72}")
        print(f"  CDSs used {n_ok:,}   skipped {n_skip:,}   codons counted {total_codons:,}")
        print(f"  translation failures (internal/!terminal stop): {bad_translation}")
        print(f"  mean abs diff per codon : {mad:.2f} per-1000")
        print(f"  correlation, frequencies: r = {r_freq:.4f}")
        print(f"  correlation, w(c)       : r = {r_w:.4f}")
        print(f"  optimal codon agrees    : {same_best}/{n_multi} amino acids")
        for line in best_diff:
            print(f"      - {line}")
        print(f"  weighted coding GC      : embedded {wgc(mine):.1f}%   real {wgc(real):.1f}%")
        print("  largest divergences (embedded vs real, per-1000):")
        for c, m_, r_, d in diffs[:6]:
            print(f"      {c} {AA_BY_CODON[c]}  {m_:6.1f} vs {r_:6.1f}   ({d:+.1f})")

        # CAI calibration against the real table's own weights.
        if org in MARKERS and genes:
            all_cai = [cai(c, w_real) for c in genes.values()]
            all_cai.sort()
            median = all_cai[len(all_cai) // 2]
            print(f"  CAI of all genes        : median {median:.3f}  "
                  f"p10 {all_cai[len(all_cai)//10]:.3f}  p90 {all_cai[9*len(all_cai)//10]:.3f}")
            for band in ("high", "low"):
                vals = []
                for g in MARKERS[org][band]:
                    hit = genes.get(g)
                    if hit:
                        vals.append((g, cai(hit, w_real), cai(hit, w_mine)))
                if vals:
                    avg_real = sum(v[1] for v in vals) / len(vals)
                    avg_mine = sum(v[2] for v in vals) / len(vals)
                    label = "highly expressed" if band == "high" else "lowly expressed "
                    print(f"  {label}        : CAI {avg_real:.3f} (real table) / "
                          f"{avg_mine:.3f} (embedded)  n={len(vals)}")
                    print("      " + ", ".join(f"{g} {v:.2f}" for g, v, _ in vals))


if __name__ == "__main__":
    main()
