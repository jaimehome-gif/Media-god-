#!/usr/bin/env python3
"""Compare an original Fire TV APK with a proposed in-place update.

Run with Android SDK build-tools 35.0.0:
  python3 scripts/check-firetv-upgrade.py original.apk candidate.apk

Only package/version and public signer digests are read. No signing secrets,
device writes, installations, or network requests are performed.
"""
import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

PACKAGE = "com.mediagod.firetv"

def parse_badging(text):
    line = next((line for line in text.splitlines() if line.startswith("package: ")), "")
    fields = dict(re.findall(r"(\w+)='([^']*)'", line))
    if not fields.get("name") or not fields.get("versionCode", "").isdigit():
        raise ValueError("Missing APK package or versionCode")
    return fields["name"], int(fields["versionCode"]), fields.get("versionName", "?")

def parse_signers(text):
    signers = re.findall(r"^Signer #\d+ certificate SHA-256 digest:\s*([0-9a-fA-F]{64})\s*$", text, re.M)
    if not signers:
        raise ValueError("No verified APK signer found")
    return frozenset(s.lower() for s in signers)

def assess(old, new):
    old_package, old_code, _, old_signers = old
    new_package, new_code, _, new_signers = new
    if old_package != PACKAGE or new_package != PACKAGE:
        return "PACKAGE_MISMATCH"
    if old_signers != new_signers:
        return "SIGNER_MISMATCH"
    if new_code <= old_code:
        return "NOT_NEWER"
    return "MATCH"

def inspect(apk, tools):
    def run(command):
        return subprocess.check_output(command, text=True, stderr=subprocess.STDOUT)
    # Verify on the minimum supported API as well as newer platforms.
    signing = run([str(tools / "apksigner"), "verify", "--min-sdk-version", "21", "--print-certs", str(apk)])
    return (*parse_badging(run([str(tools / "aapt"), "dump", "badging", str(apk)])), parse_signers(signing))

def self_test():
    a = frozenset(["a" * 64])
    b = frozenset(["b" * 64])
    old = (PACKAGE, 31, "1.4.26", a)
    assert parse_badging("package: name='com.mediagod.firetv' versionCode='31' versionName='1.4.26'") == old[:3]
    assert parse_signers("Signer #1 certificate SHA-256 digest: " + "A"*64) == a
    assert assess(old, (PACKAGE, 135, "1.4.130", a)) == "MATCH"
    assert assess(old, (PACKAGE, 135, "1.4.130", b)) == "SIGNER_MISMATCH"
    assert assess(old, (PACKAGE, 31, "1.4.26", a)) == "NOT_NEWER"
    assert assess(old, ("com.mediagod.mobile", 135, "1.4.130", a)) == "PACKAGE_MISMATCH"
    for fn in (parse_badging, parse_signers):
        try:
            fn("")
        except ValueError:
            pass
        else:
            raise AssertionError("Missing metadata must fail closed")
    print("PASS: package/version parsing, certificate matching, mismatch, downgrade, wrong package and missing metadata")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path, nargs="?")
    parser.add_argument("candidate", type=Path, nargs="?")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--build-tools", type=Path, default=Path(os.environ.get("ANDROID_HOME", "")) / "build-tools/35.0.0")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0
    if not args.original or not args.candidate:
        parser.error("Both original and candidate APKs are required")
    try:
        old, new = (inspect(p, args.build_tools) for p in (args.original, args.candidate))
        for label, info in (("Installed reference", old), ("Update candidate", new)):
            print(f"{label}: {info[0]} {info[2]} ({info[1]})")
            print("Public SHA-256 signer(s): " + ", ".join(sorted(info[3])))
        status = assess(old, new)
        print("Result:", status)
        if status != "MATCH":
            print("Do not uninstall or publish this candidate as an in-place update. Resolve the package/signing/version discrepancy first.")
            return 1
        print("Package, version and signer preflight passed. Actual Fire OS install-over test is still required.")
        return 0
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print("Unable to verify APK compatibility:", type(error).__name__, file=sys.stderr)
        return 2

if __name__ == "__main__":
    sys.exit(main())
