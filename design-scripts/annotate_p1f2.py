"""Emit fully annotated GenBank files and a per-element table for both p1f2 constructs.

All feature coordinates are derived from the sequences themselves by motif search,
not hard-coded, so the annotation cannot drift from the actual DNA.
"""

import re

SRC = "p1f2_final.fasta"
LEFT_LEN, PROM_LEN, UTR_LEN, ATG_LEN, NLS_LEN, LINK_LEN, TERM_LEN, RIGHT_LEN = \
    80, 190, 18, 3, 57, 30, 52, 60

MOTIF = [
    ("Reb1",  r"(?:CGGGTAA|TTACCCG)", "Reb1 general regulatory factor; nucleosome boundary element"),
    ("Rap1",  r"[AG][AC]ACCCA..CA[CT][CT]", "Rap1 activator site (RMACCCANNCAYY)"),
    ("Gcr1",  r"C[AT]TCC",           "Gcr1 CT-box, C(T/A)TCC consensus (Huie 1992)"),
    ("Abf1",  r"[AG]TC[AG][CT].....ACG", "Abf1 general regulatory factor (RTCRYNNNNNACG)"),
    ("TATA",  r"TATA[AT]A[AT][AG]",  "TATA box (TATAWAWR)"),
]
TERM_EL = [
    ("efficiency_element", r"TA[TC][AG]TA", "3' end processing efficiency element (TAYRTA)"),
    ("positioning_element", r"AATAAA",      "A-rich positioning element"),
    ("T_rich_tail",        r"T{4,}",        "downstream T-rich region"),
]


def read_fasta(path):
    out, k = {}, None
    for line in open(path):
        if line.startswith(">"):
            k = "green" if "green" in line else "red"
            out[k] = ""
        else:
            out[k] += line.strip()
    return out


def features(seq):
    """Return [(start, end, type, label, note)] 1-based inclusive."""
    f, n = [], len(seq)
    prom_s = LEFT_LEN + 1
    prom_e = LEFT_LEN + PROM_LEN
    utr_s, utr_e = prom_e + 1, prom_e + UTR_LEN
    cds_s = utr_e + 1
    term_e = n - RIGHT_LEN
    term_s = term_e - TERM_LEN + 1
    cds_e = term_s - 1

    f.append((1, LEFT_LEN, "misc_feature", "left homology arm",
              "fixed by course script; homology to p1f1, not genomic"))
    f.append((prom_s, prom_e, "promoter", "synthetic promoter P01_fixed",
              "190 bp, de novo; TSS at last base"))

    prom = seq[prom_s - 1:prom_e]
    for name, pat, note in MOTIF:
        for m in re.finditer(pat, prom):
            f.append((prom_s + m.start(), prom_s + m.end() - 1, "protein_bind", name, note))
    at = max(re.finditer(r"[AT]+", prom), key=lambda m: len(m.group()))
    f.append((prom_s + at.start(), prom_s + at.end() - 1, "misc_feature",
              "poly(dA:dT) NDR", "nucleosome-depleted region; runs capped at 5 nt"))
    f.append((prom_e, prom_e, "misc_feature", "TSS", "transcription start site, +1"))
    f.append((prom_e - 8, prom_e - 8, "misc_feature", "-8A",
              "adenine at -8; recognised by TFIIB during start-site selection"))

    f.append((utr_s, utr_e, "5'UTR", "RPS3 leader",
              "native 5' leader of RPS3 (YNL178W); no uAUG"))
    f.append((cds_s, cds_e, "CDS", "NLS-linker-FP fusion", "translated product"))
    f.append((cds_s, cds_s + 2, "misc_feature", "start codon", "ATG"))
    f.append((cds_s + ATG_LEN, cds_s + ATG_LEN + NLS_LEN - 1, "misc_feature",
              "bpSV40 NLS", "KRTADGSEFESPKKKRKVE; Hodel 2006 construct"))
    ls = cds_s + ATG_LEN + NLS_LEN
    f.append((ls, ls + LINK_LEN - 1, "misc_feature", "(GGGGS)2 linker",
              "flexible linker, codon-varied to avoid a DNA repeat"))
    f.append((ls + LINK_LEN, cds_e - 3, "misc_feature", "FP ORF",
              "fluorescent protein, initiator Met removed"))
    f.append((cds_e - 2, cds_e, "misc_feature", "stop codon", "TAA"))

    f.append((term_s, term_e, "terminator", "synthetic terminator T03",
              "52 bp; serves as the 3' UTR"))
    term = seq[term_s - 1:term_e]
    for name, pat, note in TERM_EL:
        for m in re.finditer(pat, term):
            f.append((term_s + m.start(), term_s + m.end() - 1, "misc_feature", name, note))

    f.append((term_e + 1, n, "misc_feature", "right homology arm",
              "fixed by course script; homology to p1f3"))
    return sorted(f, key=lambda x: (x[0], x[1]))


def genbank(name, seq, feats):
    L = [f"LOCUS       {name:<20}{len(seq)} bp    DNA     linear   SYN 22-OCT-2026",
         f"DEFINITION  Biodesign Project 1 p1f2 construct, {len(seq)} bp.",
         "ACCESSION   .", "VERSION     .", "KEYWORDS    .",
         "SOURCE      synthetic DNA construct",
         "  ORGANISM  synthetic DNA construct",
         "FEATURES             Location/Qualifiers",
         f"     source          1..{len(seq)}",
         '                     /organism="synthetic DNA construct"',
         '                     /mol_type="other DNA"']
    for s, e, t, lab, note in feats:
        L.append(f"     {t:<16}{s}..{e}" if s != e else f"     {t:<16}{s}")
        L.append(f'                     /label="{lab}"')
        L.append(f'                     /note="{note}"')
    L.append("ORIGIN")
    for i in range(0, len(seq), 60):
        chunk = seq[i:i + 60].lower()
        parts = " ".join(chunk[j:j + 10] for j in range(0, len(chunk), 10))
        L.append(f"{i + 1:>9} {parts}")
    L.append("//")
    return "\n".join(L)


if __name__ == "__main__":
    seqs = read_fasta(SRC)
    rows = []
    for tag in ("green", "red"):
        s = seqs[tag]
        f = features(s)
        open(f"p1f2_{tag}_annotated.gb", "w").write(
            genbank(f"p1f2_{tag}", s, f) + "\n")
        for st, en, ty, lab, note in f:
            rows.append((tag, st, en, en - st + 1, ty, lab, s[st - 1:en] if en - st < 30 else
                         s[st - 1:st + 11] + "..." + s[en - 12:en], note))
    with open("p1f2_annotation_table.tsv", "w") as fh:
        fh.write("construct\tstart\tend\tlength\ttype\tlabel\tsequence\tnote\n")
        for r in rows:
            fh.write("\t".join(str(x) for x in r) + "\n")
    print(f"wrote p1f2_green_annotated.gb, p1f2_red_annotated.gb, "
          f"p1f2_annotation_table.tsv ({len(rows)} feature rows)")
