#!/bin/bash
# Build dt-voice-memos-helper from main.swift, the way the shipped binary was built, so anyone can rebuild it
# and compare the sha256 with helper.lock.json. Nobody who installs the package runs this: the binary ships.
#
#   helper/build.sh <out>             the universal binary at <out>
#   helper/build.sh --release         the universal binary at helper/dt-voice-memos-helper, and helper.lock.json
#   helper/build.sh --variant <out>   the tests' logic variant (this Mac's architecture only), signed the same way
#
# Measured on 3 Dec 2026 (Swift 6.3.3): `swiftc -O` with no -g and no -file-prefix-map gives the same bytes
# from any folder, and a prefix map makes them depend on the folder; so neither is used. main.swift is copied
# into a fresh temporary folder and built there, so nothing of this checkout's path can reach the binary.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
IDENTIFIER="dev.dreamteamer.voice-memos-helper"
MODE="build"
case "${1:-}" in
	--release) MODE="release"; OUT="$HERE/dt-voice-memos-helper" ;;
	--variant) MODE="variant"; OUT="${2:?--variant takes the output path}" ;;
	"" | -*) echo "usage: build.sh <out> | --release | --variant <out>" >&2; exit 2 ;;
	*) OUT="$1" ;;
esac
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cp "$HERE/main.swift" "$WORK/main.swift"
cd "$WORK"

sign() { codesign --force -s - --options runtime -i "$IDENTIFIER" "$1"; }

if [ "$MODE" = variant ]; then
	swiftc -O -D DT_HELPER_TEST -o variant main.swift
	strip -x variant
	sign variant
	mv variant "$OUT"
	exit 0
fi

swiftc -O -target arm64-apple-macos12 -o helper-arm64 main.swift
swiftc -O -target x86_64-apple-macos12 -o helper-x86_64 main.swift
lipo -create helper-arm64 helper-x86_64 -output dt-voice-memos-helper
strip -x dt-voice-memos-helper
sign dt-voice-memos-helper
chmod 755 dt-voice-memos-helper
mv dt-voice-memos-helper "$OUT"

if [ "$MODE" = release ]; then
	sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
	cat > "$HERE/helper.lock.json" <<EOF
{
  "helper_version": 1,
  "sha256": "$(sha "$OUT")",
  "source_sha256": "$(sha "$HERE/main.swift")",
  "toolchain": "$(swiftc --version 2>&1 | head -1)",
  "sdk": "$(xcrun --show-sdk-version)"
}
EOF
fi
shasum -a 256 "$OUT" | cut -d' ' -f1
