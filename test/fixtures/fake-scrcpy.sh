#!/bin/sh
# Deterministic fake scrcpy for tests: records arguments and the ADB env var.
DIR="${FAKE_ADB_DIR:-}"
if [ -n "$DIR" ]; then
  printf '%s\n' "$*" >> "$DIR/scrcpy.log"
  printf 'ADB=%s\n' "${ADB:-}" >> "$DIR/scrcpy.env"
fi
exit 0
