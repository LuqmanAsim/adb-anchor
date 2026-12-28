#!/bin/bash
# Build the ADB Anchor menu bar helper into the app bundle.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/menubar"
mkdir -p "$ROOT/ADB Anchor.app/Contents/MacOS"
swiftc -O main.swift -o "$ROOT/ADB Anchor.app/Contents/MacOS/adbanchor-menubar"
echo "Built ADB Anchor.app/Contents/MacOS/adbanchor-menubar"
