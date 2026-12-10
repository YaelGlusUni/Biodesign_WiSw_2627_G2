#!/usr/bin/env python3
"""Build the single-file app: dist/flow-cytometry.html

Joins the CSS and JavaScript sources in src/ into one self-contained HTML
file that students can open by double-clicking (no server, no internet).

Usage:  python build.py
"""
import datetime
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "src"
OUT = ROOT / "dist" / "flow-cytometry.html"

# Scripts loaded on the page, in order.
# The engine scripts are included on the page too, as a fallback for browsers
# where the Web Worker cannot start.
ENGINE = [
    "core/ns.js",
    "fcs/parser.js",
    "fcs/writer.js",
    "demo/synthetic.js",
    "core/transforms.js",
    "core/hist2d.js",
    "core/gating.js",
    "core/stats.js",
    "worker/engine.js",
]

SCRIPTS = ENGINE + [
    "core/channels.js",
    "core/csv.js",
    "core/annotations.js",
    "core/axes.js",
    "core/zip.js",
    "core/xlsx.js",
    "core/export.js",
    "plots/scatter.js",
    "plots/histogram.js",
    "plots/gate-editor.js",
    "plots/svgplots.js",
    "plots/palettes.js",
    "app/util.js",
    "app/engine-client.js",
    "app/main.js",
    "app/step-load.js",
    "app/step-channels.js",
    "app/step-samples.js",
    "app/step-gating.js",
    "app/step-results.js",
    "app/step-export.js",
    "app/boot.js",  # must stay last
]

# Scripts bundled into the Web Worker (started from a Blob URL), in order.
WORKER_SCRIPTS = ENGINE + ["worker/worker-main.js"]

CSS = ["css/app.css"]


def read(rel):
    text = (SRC / rel).read_text(encoding="utf-8")
    if re.search(r"</script", text, re.IGNORECASE):
        sys.exit(f"build error: {rel} contains '</script' which would break inlining")
    return text


def main():
    shell = (SRC / "shell.html").read_text(encoding="utf-8")
    css = "\n".join(f"/* ---- {c} ---- */\n" + read(c) for c in CSS)
    scripts = "\n".join(
        f"<script>\n/* ---- src/{s} ---- */\n{read(s)}\n</script>" for s in SCRIPTS
    )
    worker = "\n".join(f"/* ---- src/{s} ---- */\n{read(s)}" for s in WORKER_SCRIPTS)
    stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")

    for marker in ("/*@CSS*/", "<!--@SCRIPTS-->", "/*@WORKER*/", "@BUILD@"):
        if marker not in shell:
            sys.exit(f"build error: marker {marker} missing from src/shell.html")

    html = (
        shell.replace("/*@CSS*/", css)
        .replace("/*@WORKER*/", worker)
        .replace("<!--@SCRIPTS-->", scripts)
        .replace("@BUILD@", stamp)
    )
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(html, encoding="utf-8", newline="\n")
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB, build {stamp})")


if __name__ == "__main__":
    main()
