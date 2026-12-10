"""Check the synthetic terminator candidates against the Project 1 constraints.

Terminator rules differ from the promoter ones: AT-rich is functional here, so
GC has a floor rather than a window, and there is no TSS or ATG requirement.

Usage:  python check_terminators.py [file.fasta]
"""

import re
import sys
from collections import Counter

FASTA = "synthetic_terminators.fasta"
MIN_LEN, MAX_LEN = 50, 61      # 61 bp is the hard p1f2 ceiling
GC_FLOOR = 30.0                # below this Twist struggles with AT-rich synthesis
HOMOPOLYMER_LIMIT = 5
REPEAT_K = 12

# canonical S. cerevisiae 3'-end processing elements
ELEMENTS = {
    "efficiency element": r"TA[TC][AG]TA",       # TATATA / TATGTA class
    "positioning element": r"AA[TA]AAA",          # AATAAA / AAAAAA class
    "T-rich region": r"T{4,}",
}


def read_fasta(path):
    seqs, name = {}, None
    for line in open(path):
        line = line.strip()
        if not line:
            continue
        if line.startswith(">"):
            name = line[1:]
            seqs[name] = []
        else:
            seqs[name].append(line)
    return {n: "".join(v) for n, v in seqs.items()}


def main():
    seqs = read_fasta(sys.argv[1] if len(sys.argv) > 1 else FASTA)
    print(f"{'design':6} {'len':>4} {'GC%':>6} {'maxHP':>6} {'dup12':>6} {'GCblock':>8}   elements found")
    for name, s in seqs.items():
        design = name.split("_")[0]
        gc = (s.count("G") + s.count("C")) / len(s) * 100
        hp = max((len(m.group()) for m in re.finditer(r"(A+|C+|G+|T+)", s)), default=0)
        dup = sum(1 for _, n in Counter(s[i:i + REPEAT_K]
                                        for i in range(len(s) - REPEAT_K + 1)).items() if n > 1)
        # longest stretch that is purely G/C - a structure risk in an AT-rich context
        gcblock = max((len(m.group()) for m in re.finditer(r"[GC]+", s)), default=0)

        found = [k for k, pat in ELEMENTS.items() if re.search(pat, s)]
        flags = []
        if not (MIN_LEN <= len(s) <= MAX_LEN):
            flags.append("LENGTH")
        if gc < GC_FLOOR:
            flags.append("GC")
        if hp > HOMOPOLYMER_LIMIT:
            flags.append("HOMOPOLYMER")
        if dup:
            flags.append("REPEAT")
        if len(found) < len(ELEMENTS):
            flags.append("MISSING:" + ",".join(k.split()[0] for k in ELEMENTS if k not in found))

        print(f"{design:6} {len(s):4d} {gc:6.1f} {hp:6d} {dup:6d} {gcblock:8d}   "
              f"{len(found)}/{len(ELEMENTS)}  {'PASS' if not flags else ' '.join(flags)}")


if __name__ == "__main__":
    main()
