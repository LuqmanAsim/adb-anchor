#!/bin/bash
# Build the ADB Anchor macOS app shell into the app bundle.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/menubar"
mkdir -p "$ROOT/ADB Anchor.app/Contents/MacOS"
swiftc -O main.swift -o "$ROOT/ADB Anchor.app/Contents/MacOS/adb-anchor"
echo "Built ADB Anchor.app/Contents/MacOS/adb-anchor"
