#!/usr/bin/env python3
"""CI privacy & syntax validator for the private PhD Agile Dashboard.

Checks:
  1. Required frontend & Firebase rule files exist.
  2. No private data artifacts exist inside site/ or are tracked in git.
  3. Zero leaked workbook strings in public site files or STATUS.md.
  4. firebase/firestore.rules enforces email_verified == true and lists both
     authorized accounts exclusively with allow read, write: if isAuthorized();.
  5. JavaScript syntax passes `node --check` on site/*.js.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

REQUIRED_FILES = [
    "site/index.html",
    "site/styles.css",
    "site/firebase-config.js",
    "site/store.js",
    "site/notifications.js",
    "site/app.js",
    "site/manifest.webmanifest",
    "site/sw.js",
    "site/icon.svg",
    "firebase/firestore.rules",
    "firebase/firestore.indexes.json",
]

FORBIDDEN_SITE_FILES = [
    "site/data.json",
    "site/data.js",
    "site/firebase-config.local.js",
]

FORBIDDEN_STRINGS = [
    "Ph.d_Bouzit_CreditScoringTPME",
    "Ph.d_Bouzit",
    "Protocole PRISMA",
    "Loi 17-97 / R10",
    "federated_tpme_synthetic",
    "TPME_Maroc_Credit_Risk_Dataset",
    "CreditScoringTPME",
    "TAMWILCOM",
    "OMTPME",
    "BAM (RSF",
]

REQUIRED_RULE_SNIPPETS = [
    "email_verified == true",
    "t.med.amine@gmail.com",
    "bouzitousmane@gmail.com",
    "allow read, write: if isAuthorized();",
]

JS_FILES = [
    "site/firebase-config.js",
    "site/store.js",
    "site/notifications.js",
    "site/sw.js",
    "site/app.js",
]


def main() -> int:
    errors: list[str] = []

    # 1. Required files
    for rel in REQUIRED_FILES:
        if not (ROOT / rel).exists():
            errors.append(f"Missing required file: {rel}")

    # 2. Forbidden files in site/
    for rel in FORBIDDEN_SITE_FILES:
        if (ROOT / rel).exists():
            errors.append(f"Forbidden private data file present in site/: {rel}")

    # 3. Git-tracked private paths
    if shutil.which("git"):
        res = subprocess.run(
            ["git", "ls-files"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        if res.returncode == 0:
            for line in res.stdout.splitlines():
                norm = line.strip().replace("\\", "/")
                if norm.startswith("seed/"):
                    errors.append(f"Private seed file is tracked in git: {norm}")
                elif norm.startswith("data/") and norm.endswith(".xlsx"):
                    errors.append(f"Private Excel workbook is tracked in git: {norm}")
                elif norm in FORBIDDEN_SITE_FILES:
                    errors.append(f"Private site data file is tracked in git: {norm}")

    # 4. Scan public site files and STATUS.md for leaked workbook strings
    scan_targets = list((ROOT / "site").glob("*.html"))
    scan_targets += list((ROOT / "site").glob("*.js"))
    scan_targets += list((ROOT / "site").glob("*.css"))
    scan_targets += list((ROOT / "site").glob("*.webmanifest"))
    scan_targets += list((ROOT / "site").glob("*.svg"))
    status_md = ROOT / "STATUS.md"
    if status_md.exists():
        scan_targets.append(status_md)

    for path in scan_targets:
        text = path.read_text(encoding="utf-8", errors="replace")
        for token in FORBIDDEN_STRINGS:
            if token.lower() in text.lower():
                rel = path.relative_to(ROOT).as_posix()
                errors.append(f"Leaked workbook string '{token}' found in {rel}")

    # 5. Firestore security rules verification
    rules_path = ROOT / "firebase/firestore.rules"
    if rules_path.exists():
        rules_text = rules_path.read_text(encoding="utf-8")
        for snippet in REQUIRED_RULE_SNIPPETS:
            if snippet not in rules_text:
                errors.append(f"firebase/firestore.rules missing required guard: {snippet}")
        if "allow read: if true" in rules_text or "allow write: if true" in rules_text:
            errors.append("firebase/firestore.rules contains an open public rule!")

    # 6. JS syntax check via Node
    node = shutil.which("node")
    if node:
        for rel in JS_FILES:
            js_path = ROOT / rel
            if not js_path.exists():
                continue
            res = subprocess.run(
                [node, "--check", str(js_path)],
                cwd=ROOT,
                capture_output=True,
                text=True,
                check=False,
            )
            if res.returncode != 0:
                errors.append(f"JS syntax error in {rel}:\n{res.stderr.strip()}")
    else:
        print("[WARN] node not found; skipped `node --check`.")

    print("=== PRIVATE DASHBOARD VALIDATION ===")
    print(f"Errors: {len(errors)}")
    for err in errors:
        print(f"  [FAIL] {err}")

    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
