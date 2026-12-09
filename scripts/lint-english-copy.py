#!/usr/bin/env python3
"""english-copy-literal: a web, Windows or Apple component spells out English copy.

ADR 0020 and ADR 0028 (#947, #1225): text people read comes from
`registry/*.json`. `scripts/lint-registry-literals.py` only catches a literal
that already equals a registry string. This check catches new English copy in
`web/src/components` (TSX), `desktop/src` (Kotlin) and the Apple targets
(Swift: the app, the watch, widgets, the share extension, App Intents and
notifications in `SeptenaCore`) that does not go through `registryText(...)`,
`localized(...)`, the `t(...)` wrapper, or a generated `Registry*` constant.

A literal counts when it starts with a capital letter, has a letter, and sits
in a place people read:
  - Web JSX text: `>Text<` on one line, or a line of plain text (two words or
    more) between tags.
  - Web attributes: `aria-label`, `placeholder`, `title`, `alt`, `label`,
    `aria-description`, with a string literal value.
  - Web calls: `toast(...)`, `toast.<kind>(...)`, `confirm(...)`, `alert(...)`.
  - Kotlin: `Text("...")`, `text =`, `label =`, `placeholder =`, `title =`,
    `contentDescription =`, `tooltip =` with a string literal.
  - Swift: `Text("...")`, `Label("...",`, `Button("...",`, `Toggle("...",`,
    `Picker("...",`, `Section("...")`, `Menu("...",`, `navigationTitle("...")`,
    `String(localized: "...")`, `.help("...")`, `accessibilityLabel("...")`,
    `confirmationDialog("...",`, `alert("...",`, and `title:`, `message:`,
    `subtitle:`, `prompt:`, `placeholder:`, `body:` arguments with a string
    literal.
A single Capitalized word counts only in those positions; a phrase counts when
it has a space. Literals inside `registryText(...)`, `localized(...)` or
`t(...)` are skipped, as are comments, import paths, URLs, identifiers, class
names, CSS, and test files.

Exceptions:
  - `// septena-lint:allow english-copy` on the line, with the reason in a
    comment above.
  - `scripts/english-copy-allowlist.json`: false hits (log text, wire values,
    key-cap names, `SystemPreview.tsx`), each with a reason. A `literal` limits
    the entry to one string; without it the entry covers the whole file. An
    entry that no longer matches fails in `--strict`, so the list only shrinks.
  - `scripts/english-copy-baseline.json`: the hits that exist today (file,
    literal, count; no line numbers). `--strict` fails only on a hit that is
    not in the baseline, so a new English literal fails CI while the existing
    ones wait for their registry move. Fixing a hit never fails; remove its
    baseline entry with `--write-baseline`.

Modes:
  (default)         report every hit as `path:line: "literal"`, print the count,
                    exit 0.
  --strict          print only hits beyond the baseline, exit 1 if there are any.
  --write-baseline  rewrite the baseline from the current hits.
A path that does not exist (for example `desktop/src` on an old branch) is
skipped silently.
"""
import json
import os
import re
import sys
from collections import Counter

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
WEB_DIRS = ["web/src/components"]
KOTLIN_DIRS = ["desktop/src/main"]
# SeptenaCore holds models and sync too; only its user-facing files are scanned.
SWIFT_DIRS = ["Septena", "SeptenaWatch", "SeptenaWatchComplication", "SeptenaWidgets", "ShareExtension"]
SWIFT_FILES = ["SeptenaCore/SeptenaAppIntents.swift", "SeptenaCore/SeptenaItemIntents.swift",
               "SeptenaCore/TasksWidgetIntents.swift", "SeptenaCore/TaskReminderScheduler.swift",
               "SeptenaCore/DoEndAlert.swift"]
RULE = "septena-lint:allow english-copy"
ALLOWLIST = "scripts/english-copy-allowlist.json"
BASELINE = "scripts/english-copy-baseline.json"

SAFE_CALLS = ("registryText", "localized", "t")
STR = r'"((?:[^"\\\n]|\\.)*)"'
SQ = r"'((?:[^'\\\n]|\\.)*)'"
WEB_ATTR = re.compile(r'\b(?:aria-label|aria-description|placeholder|title|alt|label)=' + STR)
WEB_ATTR_BRACE = re.compile(r'\b(?:aria-label|aria-description|placeholder|title|alt|label)=\{\s*(?:"((?:[^"\\\n]|\\.)*)"|\'((?:[^\'\\\n]|\\.)*)\'|`([^`$\n]*)`)\s*\}')
WEB_CALL = re.compile(r'\b(?:toast(?:\.\w+)?|confirm|alert)\(\s*(?:"((?:[^"\\\n]|\\.)*)"|\'((?:[^\'\\\n]|\\.)*)\'|`([^`$\n]*)`)')
JSX_INLINE = re.compile(r'(?<![=\-])>([^<>{}\n]*[A-Za-z][^<>{}\n]*)<')
JSX_LINE = re.compile(r"^[A-Z][A-Za-z0-9,.'’!?:&…\- ]*$")
KT_CALL = re.compile(r'\bText\(\s*(?:text\s*=\s*)?' + STR)
KT_NAMED = re.compile(r'\b(?:text|label|placeholder|title|contentDescription|tooltip)\s*=\s*' + STR)
SWIFT_CALL = re.compile(r'\b(?:Text|Label|Button|Toggle|Picker|Section|Menu|navigationTitle|help|accessibilityLabel|confirmationDialog|alert)\(\s*' + STR)
SWIFT_LOCALIZED = re.compile(r'\bString\(localized:\s*' + STR)
SWIFT_NAMED = re.compile(r'(?<![\w.])(?:title|message|subtitle|prompt|placeholder|body):\s*' + STR)


def blank_safe_calls(line):
    """Blank the arguments of registryText(...), localized(...) and t(...)."""
    out = line
    for name in SAFE_CALLS:
        for m in list(re.finditer(r'(?<![\w.])' + name + r'\(', out)):
            start = m.end()
            depth, i = 1, start
            while i < len(out) and depth:
                depth += (out[i] == "(") - (out[i] == ")")
                i += 1
            out = out[:start] + " " * (i - start) + out[i:]
    return out


def strip_comments(text, kotlin):
    """Blank block and line comments, keeping line numbers."""
    text = re.sub(r"/\*.*?\*/", lambda m: re.sub(r"[^\n]", " ", m.group(0)), text, flags=re.S)
    out = []
    for line in text.split("\n"):
        s = line.lstrip()
        if s.startswith("//") or s.startswith("{/*"):
            out.append("")
            continue
        # A trailing line comment, unless the `//` sits inside a URL or string.
        line = re.sub(r'(?<![:"\'\w])//(?!/).*$', "", line)
        out.append(line)
    return "\n".join(out)


def counts(s):
    """True when the literal is English copy: capital start, a letter, not an id or URL."""
    s = s.strip()
    if not s or not s[0].isupper() or not any(c.isalpha() for c in s):
        return False
    if re.match(r"^[A-Za-z]+://", s) or s.startswith(("/", "./", "@", "#")):
        return False
    if re.match(r"^[A-Z][A-Za-z0-9]*([A-Z][a-z0-9]+)+$", s) and " " not in s:
        return False  # PascalCase identifier
    if re.match(r"^[A-Z0-9_]+$", s) and len(s) > 3:
        return False  # CONSTANT_ID
    if "${" in s or "{{" in s:
        return True
    return True


def scan_file(rel, text):
    kotlin = rel.endswith(".kt")
    swift = rel.endswith(".swift")
    hits = []
    clean = strip_comments(text, kotlin)
    raw_lines = text.split("\n")
    for n, line in enumerate(clean.split("\n"), 1):
        if RULE in raw_lines[n - 1]:
            continue
        s = line.strip()
        if not s or s.startswith(("import ", "package ", "export * ", "export {")):
            continue
        line = blank_safe_calls(line)
        found = []
        if swift:
            for rx in (SWIFT_CALL, SWIFT_LOCALIZED, SWIFT_NAMED):
                found += [m.group(1) for m in rx.finditer(line)]
        elif kotlin:
            for rx in (KT_CALL, KT_NAMED):
                found += [m.group(1) for m in rx.finditer(line)]
        else:
            found += [m.group(1) for m in WEB_ATTR.finditer(line)]
            for m in WEB_ATTR_BRACE.finditer(line):
                found.append(next(g for g in m.groups() if g is not None))
            for m in WEB_CALL.finditer(line):
                found.append(next(g for g in m.groups() if g is not None))
            for m in JSX_INLINE.finditer(line):
                found.append(m.group(1))
            if (
                JSX_LINE.match(s)
                and " " in s
                and " as " not in s
                and not re.match(r"^(return|const|let|var|case|default|else|type|interface)\b", s)
            ):
                found.append(s)
        for lit in found:
            lit = lit.strip()
            if counts(lit):
                hits.append((n, lit))
    return hits


def source_files():
    out = []
    for rel in SWIFT_FILES:
        if os.path.exists(os.path.join(ROOT, rel)):
            out.append(rel)
    for base, ext in [(d, (".tsx",)) for d in WEB_DIRS] + [(d, (".kt",)) for d in KOTLIN_DIRS] + [(d, (".swift",)) for d in SWIFT_DIRS]:
        top = os.path.join(ROOT, base)
        if not os.path.isdir(top):
            continue
        for dirpath, dirs, files in os.walk(top):
            dirs[:] = [d for d in dirs if d not in ("node_modules", "__tests__", "generated", "Generated", "Preview Content")]
            for f in sorted(files):
                if f.endswith(ext) and not re.search(r"\.(test|spec|stories)\.", f):
                    out.append(os.path.relpath(os.path.join(dirpath, f), ROOT))
    return sorted(out)


def load_json(rel, default):
    path = os.path.join(ROOT, rel)
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def main():
    args = sys.argv[1:]
    strict = "--strict" in args
    allow = load_json(ALLOWLIST, {}).get("entries", [])
    used = [False] * len(allow)

    hits = []  # (file, line, literal)
    for rel in source_files():
        with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
            text = f.read()
        for n, lit in scan_file(rel, text):
            allowed = False
            for i, e in enumerate(allow):
                if e["file"] == rel and e.get("literal", lit) == lit:
                    used[i] = allowed = True
            if not allowed:
                hits.append((rel, n, lit))

    if "--write-baseline" in args:
        c = Counter((f, lit) for f, _, lit in hits)
        entries = [{"file": f, "literal": lit, "count": k} for (f, lit), k in sorted(c.items())]
        with open(os.path.join(ROOT, BASELINE), "w", encoding="utf-8") as f:
            json.dump(
                {
                    "description": "English copy hits that exist today (scripts/lint-english-copy.py). `--strict` fails only on a hit beyond this list. Each entry leaves when its text moves into the registry; regenerate with --write-baseline.",
                    "entries": entries,
                },
                f, indent=2, ensure_ascii=False,
            )
            f.write("\n")
        print(f"english-copy-literal: wrote {len(entries)} baseline entries ({len(hits)} hits)")
        return 0

    if not strict:
        for f, n, lit in hits:
            print(f'{f}:{n}: "{lit}"')
        print(f"english-copy-literal: {len(hits)} hits (report only; --strict fails on hits beyond the baseline)")
        return 0

    budget = Counter()
    for e in load_json(BASELINE, {}).get("entries", []):
        budget[(e["file"], e["literal"])] += e.get("count", 1)
    new = []
    for f, n, lit in hits:
        if budget[(f, lit)] > 0:
            budget[(f, lit)] -= 1
        else:
            new.append((f, n, lit))
    stale = [e for e, u in zip(allow, used) if not u]
    for f, n, lit in new:
        print(f'{f}:{n}: "{lit}"')
    for e in stale:
        print(f'{ALLOWLIST}: entry no longer matches: {e["file"]} {e.get("literal", "(whole file)")}')
    if new:
        print(
            f"english-copy-literal: {len(new)} new English literal(s). Read the text from the registry with "
            "registryText(...) or localized(...); a false hit goes in " + ALLOWLIST + " with a reason."
        )
    return 1 if new or stale else 0


if __name__ == "__main__":
    sys.exit(main())
