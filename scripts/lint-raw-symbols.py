#!/usr/bin/env python3
"""raw-symbol-literal: an Apple view names an SF Symbol by hand.

Icons come from `registry/icons.json` (`RegistryIcons.sfSymbol(for:)`, or the
`sfSymbol` of a generated destination, action or setting), so every platform
draws the same icon for the same thing (DesignSpec §3, every-platform §4).
This check finds `systemName: "..."`, `systemImage: "..."` and
`systemSymbolName: "..."` literals in the Apple targets.

Exceptions:
  - `// septena-lint:allow raw-symbol` on the line, with the reason above.
  - `scripts/raw-symbols-baseline.json`: the hits that exist today (file,
    symbol, count). `--strict` fails only on a hit beyond the baseline, so a
    new literal fails CI while the existing ones wait for their registry move.
    Rewrite it with `--write-baseline` after a fix.

Modes: default reports every hit; `--strict` fails on new hits;
`--write-baseline` rewrites the baseline.
"""
import json
import os
import re
import sys
from collections import Counter

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
DIRS = ["Septena", "SeptenaWatch", "SeptenaWatchComplication", "SeptenaWidgets", "ShareExtension"]
FILES = ["SeptenaCore/SeptenaAppIntents.swift", "SeptenaCore/SeptenaItemIntents.swift",
         "SeptenaCore/TasksWidgetIntents.swift"]
BASELINE = "scripts/raw-symbols-baseline.json"
RULE = "septena-lint:allow raw-symbol"
SYMBOL = re.compile(r'\b(?:systemName|systemImage|systemSymbolName):\s*"([a-z0-9.]+)"')


def files():
    out = [f for f in FILES if os.path.exists(os.path.join(ROOT, f))]
    for base in DIRS:
        for dirpath, dirs, names in os.walk(os.path.join(ROOT, base)):
            dirs[:] = [d for d in dirs if d not in ("Generated", "Preview Content")]
            out += [os.path.relpath(os.path.join(dirpath, n), ROOT) for n in names if n.endswith(".swift")]
    return sorted(out)


def hits():
    out = []
    for rel in files():
        with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
            for n, line in enumerate(f, 1):
                if RULE in line or line.lstrip().startswith("//"):
                    continue
                out += [(rel, n, m.group(1)) for m in SYMBOL.finditer(line)]
    return out


def main():
    args = sys.argv[1:]
    found = hits()
    if "--write-baseline" in args:
        c = Counter((f, s) for f, _, s in found)
        entries = [{"file": f, "symbol": s, "count": k} for (f, s), k in sorted(c.items())]
        with open(os.path.join(ROOT, BASELINE), "w", encoding="utf-8") as f:
            json.dump({"description": "SF Symbol literals that exist today (scripts/lint-raw-symbols.py). `--strict` fails only on a hit beyond this list. Each entry leaves when its icon reads registry/icons.json; regenerate with --write-baseline.",
                       "entries": entries}, f, indent=2)
            f.write("\n")
        print(f"raw-symbol-literal: wrote {len(entries)} baseline entries ({len(found)} hits)")
        return 0
    if "--strict" not in args:
        for f, n, s in found:
            print(f'{f}:{n}: "{s}"')
        print(f"raw-symbol-literal: {len(found)} hits (report only)")
        return 0
    budget = Counter()
    with open(os.path.join(ROOT, BASELINE), encoding="utf-8") as fh:
        for e in json.load(fh)["entries"]:
            budget[(e["file"], e["symbol"])] += e["count"]
    new = []
    for f, n, s in found:
        if budget[(f, s)] > 0:
            budget[(f, s)] -= 1
        else:
            new.append((f, n, s))
    for f, n, s in new:
        print(f'{f}:{n}: "{s}"')
    if new:
        print(f"raw-symbol-literal: {len(new)} new SF Symbol literal(s). Read the icon from registry/icons.json "
              "(RegistryIcons.sfSymbol(for:)); add a new icon id there first.")
    return 1 if new else 0


if __name__ == "__main__":
    sys.exit(main())
