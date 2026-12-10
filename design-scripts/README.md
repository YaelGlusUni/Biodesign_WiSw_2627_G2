# Design scripts

Python used to design and check the p1f2 constructs. See the
[construct designs page](https://yaelglusuni.github.io/Biodesign_WiSw_2627_G2/constructs.html).

| Script | What it does |
|---|---|
| `annotate_p1f2.py` | Emits annotated GenBank files and the per-element table for both constructs |
| `check_promoters.py` | Checks promoter designs against the Project 1 rules in the course script |
| `check_terminators.py` | Checks the synthetic terminator candidates against the constraints |
| `budget.py` | Works out the longest promoter that still fits the 1.2 kbp cassette cap |

Two further scripts — `assemble_p1f2.py` and `fix_twist_flags.py` — are **not published here**,
because they embed construct sequences and we do not publish those. They are available on request.

The scripts read sequence files that are likewise not in this repository.
