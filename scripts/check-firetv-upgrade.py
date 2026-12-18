#!/usr/bin/env python3
"""Compare an original Fire TV APK with a proposed in-place update.

Run with Android SDK build-tools 35.0.0:
  python3 scripts/check-firetv-upgrade.py original.apk candidate.apk

Only package/version and public signer digests are read. No signing secrets,
installations or device data changes are performed. With --device, ADB reads
only the already-installed base APK from an explicitly selected connected device.
"""
import argparse
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

PACKAGE = "com.mediagod.firetv"
RECOVERED_SIGNER = "f0402010b19a69e8f46494788d506b669ab7d48bcbb43702ec5aa9a9399ab255"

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

def base_apk_path(output):
    paths = [line[len("package:"):].strip() for line in output.splitlines() if line.startswith("package:")]
    base = [p for p in paths if p.startswith("/") and p.endswith("/base.apk")]
    if len(base) != 1 or not re.fullmatch(r"/[A-Za-z0-9_./+=~-]+/base\.apk", base[0]):
        raise ValueError("Expected exactly one installed base APK")
    return base[0]

def inspect_installed(serial, tools, adb="adb"):
    # No adb connect, install, clear, uninstall or settings changes.
    args = [adb, "-s", serial]
    remote = base_apk_path(subprocess.check_output(args + ["shell", "pm", "path", PACKAGE], text=True, stderr=subprocess.STDOUT))
    with tempfile.TemporaryDirectory(prefix="mg-firetv-readonly-") as tmp:
        local = Path(tmp) / "base.apk"
        subprocess.check_output(args + ["pull", remote, str(local)], text=True, stderr=subprocess.STDOUT)
        return inspect(local, tools)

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
    assert base_apk_path("package:/data/app/com.mediagod.firetv-1/base.apk\npackage:/data/app/com.mediagod.firetv-1/split_config.apk\n") == "/data/app/com.mediagod.firetv-1/base.apk"
    for fn in (parse_badging, parse_signers, base_apk_path):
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
    parser.add_argument("--device", metavar="ADB_SERIAL", help="Read an installed APK from an already connected Fire TV (no installation or settings changes)")
    parser.add_argument("--compare-candidate", type=Path, help="Optional candidate APK when using --device")
    parser.add_argument("--adb", default="adb", help="ADB executable path")
    parser.add_argument("--expected-version", help="Reject an unexpected installed version")
    parser.add_argument("--build-tools", type=Path, default=Path(os.environ.get("ANDROID_HOME", "")) / "build-tools/35.0.0")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0
    if args.device and (args.original or args.candidate):
        parser.error("Use --compare-candidate rather than positional APKs with --device")
    if not args.device and (not args.original or not args.candidate):
        parser.error("Both original and candidate APKs are required")
    try:
        if args.device:
            old = inspect_installed(args.device, args.build_tools, args.adb)
            candidate = args.compare_candidate
        else:
            old = inspect(args.original, args.build_tools)
            candidate = args.candidate
        if args.expected_version and old[2] != args.expected_version:
            raise ValueError("Installed version differs from the expected version")
        if old[0] != PACKAGE:
            raise ValueError("Not a Media God Fire TV APK")
        if not candidate:
            print(f"Installed reference: {old[0]} {old[2]} ({old[1]})")
            print("Public SHA-256 signer(s): " + ", ".join(sorted(old[3])))
            matches = old[3] == frozenset([RECOVERED_SIGNER])
            print("Recovered release certificate:", "MATCH" if matches else "MISMATCH")
            return 0 if matches else 1
        new = inspect(candidate, args.build_tools)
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
