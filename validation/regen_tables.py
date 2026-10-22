"""Recompute codon usage from RefSeq CDSs and emit the app's USAGE block.

Usage:  python -I regen_tables.py <codon-optimizer.html> <refseq_dir>

Prints a rank-change report against the embedded table, then the replacement
JavaScript constant with real, citable numbers.
"""
import os
import sys

# -I drops the script's own directory from sys.path; restore just that one.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from validate_tables import (AA_BY_CODON, CODONS, SYNONYMS, clean_cds,
                             parse_embedded, read_cds, usage_table)
from collections import Counter

META = {
    "human": ("Homo sapiens", "false", "CCDS release, consensus human CDS"),
    "ecoli": ("Escherichia coli K-12", "true", "GCF_000005845.2 (ASM584v2)"),
    "yeast": ("Saccharomyces cerevisiae", "false", "GCF_000146045.2 (R64)"),
    "mouse": ("Mus musculus", "false", "CCDS release, consensus mouse CDS"),
}
FILES = {"human": "human.fna.gz", "ecoli": "ecoli.fna.gz",
         "yeast": "yeast.fna.gz", "mouse": "mouse.fna.gz"}
ORDER = ["human", "ecoli", "yeast", "mouse"]

# The app lays codons out in this order for readability.
ROWS = [[a + b + c for c in "TCAG"] for a in "TCAG" for b in "TCAG"]


def ranks(freqs):
    out = {}
    for aa, syns in SYNONYMS.items():
        for i, c in enumerate(sorted(syns, key=lambda x: (-freqs[x], x))):
            out[c] = i + 1
    return out


def main():
    html, refdir = sys.argv[1], sys.argv[2]
    embedded = parse_embedded(html)
    computed, counts_meta = {}, {}

    for org in ORDER:
        counts, n = Counter(), 0
        for _h, seq in read_cds(f"{refdir}/{FILES[org]}"):
            codons = clean_cds(seq)
            if codons:
                counts.update(codons)
                n += 1
        freqs, total = usage_table(counts)
        computed[org] = freqs
        counts_meta[org] = (n, total)

    print("RANK CHANGES (embedded -> real), synonym order per amino acid")
    print("=" * 72)
    any_change = False
    for org in ORDER:
        rm, rr = ranks(embedded[org]["f"]), ranks(computed[org])
        changed = [c for c in CODONS if rm[c] != rr[c] and AA_BY_CODON[c] != "*"]
        if not changed:
            print(f"  {org:6s}: no synonym reordered")
            continue
        any_change = True
        print(f"  {org:6s}: {len(changed)} codon(s) reordered")
        seen = set()
        for c in changed:
            aa = AA_BY_CODON[c]
            if aa in seen:
                continue
            seen.add(aa)
            syns = sorted(SYNONYMS[aa], key=lambda x: (-embedded[org]["f"][x], x))
            real = sorted(SYNONYMS[aa], key=lambda x: (-computed[org][x], x))
            flag = "  <-- TOP CHOICE CHANGES" if syns[0] != real[0] else ""
            print(f"      {aa}: {'>'.join(syns)}")
            print(f"         -> {'>'.join(real)}{flag}")
    if not any_change:
        print("  (none)")

    print("\n\nREPLACEMENT CONSTANT")
    print("=" * 72)
    print("const USAGE = {")
    for org in ORDER:
        name, bact, src = META[org]
        n, total = counts_meta[org]
        print(f"  {org}: {{")
        print(f"    name:\"{name}\", bacterial:{bact},")
        print(f"    // {src}: {n:,} CDSs, {total:,} codons")
        print("    f:{", end="")
        lines = []
        for row in ROWS:
            lines.append(",".join(f"{c}:{computed[org][c]:.2f}" for c in row))
        print((",\n       ").join(lines) + "}")
        print("  }" + ("," if org != ORDER[-1] else ""))
    print("};")


if __name__ == "__main__":
    main()
