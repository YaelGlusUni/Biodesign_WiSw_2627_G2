"""Check Biomni promoter designs against the Project 1 rules in the course script.

Rules checked (Biodesign script, section 4.1 + Manufacturability):
  - fully synthetic promoter, maximum length 400 bp
  - avoid extreme GC content
  - avoid long homopolymer runs
  - avoid repeats
  - no ATG on the forward strand (an upstream ATG would start translation early)
  - the p1f2 fragment that carries the promoter stays under 1.2 kbp

Usage:  python check_promoters.py [file.fasta]
"""

import re
import sys
from collections import Counter

FASTA = "synthetic_promoters_top5.fasta"
MAX_LEN = 400
HOMOPOLYMER_LIMIT = 5      # our own stricter limit; Twist flags longer runs
REPEAT_K = 12              # length of repeated unit to look for
GC_LOW, GC_HIGH = 42.0, 52.0

# p1f2 budget, from section 4.1: fixed flanks plus the rest of the design
P1F2_MAX = 1200
LEFT_FLANK = 80
RIGHT_FLANK = 60
ORF_LEN = 720              # worst case: sfGFP/yEGFP 239 aa + stop
NLS_LEN = 69               # bpSV40 NLS 54 bp + GGGGS linker 15 bp
TERM_LEN = 50              # prof confirmed a terminator can be as short as 50 bp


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


def gc(seq):
    return (seq.count("G") + seq.count("C")) / len(seq) * 100


def homopolymers(seq, limit=HOMOPOLYMER_LIMIT):
    return [(m.start() + 1, m.group()) for m in re.finditer(r"(A{%d,}|C{%d,}|G{%d,}|T{%d,})" % ((limit + 1,) * 4), seq)]


def repeats(seq, k=REPEAT_K):
    counts = Counter(seq[i:i + k] for i in range(len(seq) - k + 1))
    return sorted(((kmer, n) for kmer, n in counts.items() if n > 1), key=lambda x: -x[1])


def atgs(seq):
    return [m.start() + 1 for m in re.finditer("ATG", seq)]


def p1f2_length(promoter_len):
    return LEFT_FLANK + promoter_len + ORF_LEN + NLS_LEN + TERM_LEN + RIGHT_FLANK


def main():
    seqs = read_fasta(sys.argv[1] if len(sys.argv) > 1 else FASTA)
    # keep only the forward strands; the file lists each design twice
    forward = {n: s for n, s in seqs.items() if "reverse_complement" not in n}

    for name, seq in forward.items():
        design = name.split()[0]
        print(f"\n=== {design} ===")

        ok_len = len(seq) <= MAX_LEN
        print(f"length      : {len(seq)} bp   max {MAX_LEN}   {'PASS' if ok_len else 'FAIL'}"
              f"{'  (exactly at the limit)' if len(seq) == MAX_LEN else ''}")

        g = gc(seq)
        print(f"GC content  : {g:.1f}%   {'PASS' if GC_LOW <= g <= GC_HIGH else 'FAIL'}")

        hp = homopolymers(seq)
        print(f"homopolymers: {len(hp)} run(s) longer than {HOMOPOLYMER_LIMIT} nt"
              f"   {'PASS' if not hp else 'FLAG'}")
        for pos, run in hp:
            print(f"              pos {pos:3d}  {len(run)}x{run[0]}  {run}")

        rep = repeats(seq)
        print(f"repeats     : {len(rep)} {REPEAT_K}-mer(s) occurring more than once"
              f"   {'PASS' if not rep else 'FLAG'}")
        for kmer, n in rep[:8]:
            print(f"              {kmer}  x{n}")

        starts = atgs(seq)
        print(f"ATG on fwd  : {len(starts)}   {'PASS' if not starts else 'FAIL'}"
              f"{'  at ' + ', '.join(map(str, starts[:10])) if starts else ''}")

        total = p1f2_length(len(seq))
        print(f"p1f2 total  : {total} bp   max {P1F2_MAX}   "
              f"{'PASS' if total <= P1F2_MAX else 'FAIL  (over by %d bp)' % (total - P1F2_MAX)}")
        print(f"              = {LEFT_FLANK} flank + {len(seq)} promoter + {ORF_LEN} ORF"
              f" + {NLS_LEN} NLS + {TERM_LEN} terminator + {RIGHT_FLANK} flank")


if __name__ == "__main__":
    main()
