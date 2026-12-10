"""Work out the longest promoter that still fits the 1.2 kbp p1f2 cap.

Section 4.1 uses the SAME promoter and terminator for the green and the red
construct, and both p1f2 fragments must stay under 1.2 kbp -- so the LARGER of
the two ORFs sets the ceiling.

Edit the numbers below as the design firms up, then: python budget.py
"""

P1F2_MAX = 1200
LEFT_FLANK = 80      # fixed, given in section 4.1
RIGHT_FLANK = 60     # fixed, given in section 4.1
TERMINATOR = 50      # prof confirmed 50 bp is acceptable
NLS = 54             # bipartite SV40 NLS, 18 aa (KRTADGSEFESPKKKRKV)
LINKER = 15          # GGGGS, 5 aa

# length in amino acids, excluding the stop codon
CANDIDATES = {
    "mScarlet3 (red)": 232,
    "mNeonGreen (green)": 237,
    "sfGFP (green)": 239,
    "mGreenLantern (green)": 236,
}

FIXED = LEFT_FLANK + RIGHT_FLANK + TERMINATOR + NLS + LINKER


def orf_bp(aa):
    return (aa + 1) * 3   # +1 for the stop codon


print(f"fixed overhead: {FIXED} bp "
      f"({LEFT_FLANK}+{RIGHT_FLANK} flanks, {TERMINATOR} terminator, "
      f"{NLS} NLS, {LINKER} linker)\n")

print(f"{'fluorescent protein':24} {'ORF':>6} {'max promoter':>13}")
for name, aa in CANDIDATES.items():
    orf = orf_bp(aa)
    print(f"{name:24} {orf:5d} bp {P1F2_MAX - FIXED - orf:10d} bp")

largest = max(CANDIDATES.values())
print(f"\nBinding constraint is the largest ORF ({largest} aa):")
print(f"  promoter must be <= {P1F2_MAX - FIXED - orf_bp(largest)} bp "
      f"for the same promoter to work in both constructs.")
