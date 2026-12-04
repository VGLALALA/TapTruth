"""Lint, Black formatting, and logic test harness for TapTruth.

Usage:
    python tools/harness.py          # run all checks (CI mode)
    python tools/harness.py --fix    # auto-format with Black and fix Ruff lint issues
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PY_TARGETS = ["tools", "tests"]
JS_FILES = ["app.js", "mobile/app.js", "mobile/sw.js"]


def _resolve_tool(name: str) -> list[str]:
    """Return command prefix for a Python CLI tool in the current env or PATH."""
    exe = shutil.which(name)
    if exe:
        return [exe]
    return [sys.executable, "-m", name]


def _run(label: str, cmd: list[str]) -> bool:
    print(f"\n==> {label}")
    print(f"    $ {' '.join(cmd)}")
    proc = subprocess.run(cmd, cwd=ROOT, check=False)
    if proc.returncode != 0:
        print(f"FAILED: {label} (exit code {proc.returncode})")
        return False
    print(f"PASSED: {label}")
    return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run TapTruth lint, Black, and tests.")
    parser.add_argument(
        "--fix",
        action="store_true",
        help="Auto-format Python with Black and apply safe Ruff fixes.",
    )
    args = parser.parse_args(argv)

    checks: list[tuple[str, list[str]]] = []

    black_cmd = _resolve_tool("black") + ([] if args.fix else ["--check", "--diff"])
    checks.append(("Black formatting", black_cmd + PY_TARGETS))

    ruff_cmd = _resolve_tool("ruff") + ["check"] + (["--fix"] if args.fix else [])
    checks.append(("Ruff lint", ruff_cmd + PY_TARGETS))

    node = shutil.which("node")
    if node:
        for js_file in JS_FILES:
            checks.append((f"JS syntax ({js_file})", [node, "--check", js_file]))
        checks.append(("JS logic tests", [node, "--test", "tests/test_js_logic.mjs"]))
    else:
        print("WARNING: 'node' not found on PATH; skipping JS syntax and logic tests.")

    checks.append(("Python pytest suite", _resolve_tool("pytest")))

    failures = 0
    for label, cmd in checks:
        if not _run(label, cmd):
            failures += 1

    print(
        "\n" + ("ALL CHECKS PASSED" if failures == 0 else f"{failures} CHECK(S) FAILED")
    )
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
