"""Splice the regenerated USAGE constant into the app, replacing the
memory-derived table and its provenance comment.

Usage:  python -I apply_tables.py <codon-optimizer.html> <regen.out>
"""
import datetime
import re
import sys

PROVENANCE = '''/*
 * Codon usage, frequency per 1000 codons. Key order matches CODON_TABLE.
 *
 * PROVENANCE. These tables were computed directly from RefSeq/CCDS coding
 * sequences on {date}, not transcribed from a published table. Only clean
 * CDSs were counted: in frame, ATG start, exactly one terminal stop, no
 * internal stop, A/C/G/T only. Counts include the terminal stop codon, as
 * Kazusa-style tables do. Each entry below records its source and totals.
 *
 * Regenerate and verify with the scripts in validation/: validate_tables.py
 * diffs these constants against freshly downloaded CDS sets, regen_tables.py
 * emits this block. Both report every codon whose synonym rank would change.
 *
 * Licensing: the underlying sequence data is NCBI RefSeq/CCDS, which NCBI
 * distributes without restriction on use or redistribution, and codon
 * frequencies are statistical facts computed over it. See DATA-SOURCES.md.
 */'''


def main():
    html_path, regen_path = sys.argv[1], sys.argv[2]
    html = open(html_path, encoding="utf-8").read()
    regen = open(regen_path, encoding="utf-8").read()

    block = re.search(r"^const USAGE = \{.*?^\};", regen, re.S | re.M)
    if not block:
        sys.exit("no USAGE block in regen output")
    new_usage = block.group(0)

    # Replace the existing comment + constant in one go.
    pattern = re.compile(r"/\*\n \* Codon usage.*?^const USAGE = \{.*?^\};", re.S | re.M)
    if not pattern.search(html):
        sys.exit("could not locate the existing USAGE block in the app")

    today = datetime.date.today().isoformat()
    replacement = PROVENANCE.format(date=today) + "\n" + new_usage
    html = pattern.sub(lambda _m: replacement, html, count=1)

    open(html_path, "w", encoding="utf-8").write(html)
    print(f"spliced {len(new_usage.splitlines())} lines of USAGE into {html_path}")


if __name__ == "__main__":
    main()
