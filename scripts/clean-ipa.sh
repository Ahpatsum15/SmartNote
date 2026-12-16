#!/usr/bin/env bash
set -euo pipefail

# Strips leftover ad-hoc _CodeSignature directories (including nested SwiftPM
# resource .bundle signatures) from an existing SmartNote-iPad.ipa so modern
# Linux sideloaders (Impactor / PlumeImpactor) can sign it cleanly for M2 iPadOS.

if [ $# -lt 1 ]; then
  echo "Usage: bash scripts/clean-ipa.sh /path/to/SmartNote-iPad.ipa"
  exit 1
fi

IPA_IN="$(realpath "$1")"
if [ ! -f "$IPA_IN" ]; then
  echo "Error: File not found: $IPA_IN"
  exit 1
fi

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

unzip -q "$IPA_IN" -d "$WORK_DIR"
find "$WORK_DIR/Payload" -name "_CodeSignature" -exec rm -rf {} +
rm -f "$WORK_DIR/Payload/App.app/embedded.mobileprovision"

OUT_IPA="${IPA_IN%.ipa}-clean.ipa"
(cd "$WORK_DIR" && zip -qry "$OUT_IPA" Payload)

echo "Cleaned IPA ready: $OUT_IPA"
echo ""
echo "Next: Delete the old SmartNote app from your iPad, then install $OUT_IPA"
echo "using PlumeImpactor v2.7.3+ (https://github.com/claration/impactor/releases/latest)"
echo "instead of 2022 AltServer-Linux."
