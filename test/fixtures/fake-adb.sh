#!/bin/sh
# Deterministic fake adb for tests. State lives in FAKE_ADB_DIR:
#   devices         extra device lines (serial<TAB>state ...)
#   connected       one network address per line added by `adb connect`
#   install-fail    if present, `adb install` prints this file to stderr and exits 1
#   screenshot-fail if present, `exec-out screencap -p` exits 1
#   calls.log       every invocation, one per line
#   mdns            extra `adb mdns services` output lines
#   allowed_connection_time  value returned for adb_allowed_connection_time
#   serialno        value returned for getprop ro.serialno
#   connect-fail    addresses that `adb connect` should reject (one per line)

DIR="${FAKE_ADB_DIR:-}"

if [ -n "$DIR" ]; then
  mkdir -p "$DIR" 2>/dev/null || true
  printf '%s\n' "$*" >> "$DIR/calls.log" 2>/dev/null || true
fi

print_devices() {
  echo "List of devices attached"
  if [ -n "$DIR" ] && [ -f "$DIR/devices" ]; then
    cat "$DIR/devices"
  fi
  if [ -n "$DIR" ] && [ -f "$DIR/connected" ]; then
    while IFS= read -r address; do
      [ -n "$address" ] || continue
      printf '%s\tdevice\n' "$address"
    done < "$DIR/connected"
  fi
}

if [ "$#" -eq 0 ]; then
  exit 0
fi

case "$1" in
  version)
    echo "Android Debug Bridge version 1.0.41"
    echo "Version 36.0.0-fake"
    exit 0
    ;;
  start-server)
    exit 0
    ;;
  kill-server)
    if [ -n "$DIR" ]; then rm -f "$DIR/connected"; fi
    exit 0
    ;;
  devices)
    print_devices
    exit 0
    ;;
  connect)
    address="${2:-}"
    if [ -n "$DIR" ] && [ -f "$DIR/connect-fail" ] && grep -Fxq "$address" "$DIR/connect-fail" 2>/dev/null; then
      echo "failed to connect to $address" >&2
      exit 1
    fi
    if [ -n "$DIR" ] && [ -f "$DIR/bridge-fail" ] && printf '%s' "$address" | grep -q '^127\.0\.0\.1:'; then
      echo "failed to connect to $address" >&2
      exit 1
    fi
    if [ -n "$DIR" ] && [ -n "$address" ]; then
      mkdir -p "$DIR" 2>/dev/null || true
      if ! grep -Fxq "$address" "$DIR/connected" 2>/dev/null; then
        printf '%s\n' "$address" >> "$DIR/connected"
      fi
    fi
    echo "connected to $address"
    exit 0
    ;;
  disconnect)
    address="${2:-}"
    if [ -n "$DIR" ] && [ -n "$address" ] && [ -f "$DIR/connected" ]; then
      grep -Fxv "$address" "$DIR/connected" > "$DIR/connected.tmp" 2>/dev/null || true
      mv "$DIR/connected.tmp" "$DIR/connected"
    fi
    echo "disconnected $address"
    exit 0
    ;;
  mdns)
    echo "List of discovered mdns services"
    if [ -n "$DIR" ] && [ -f "$DIR/mdns" ]; then
      cat "$DIR/mdns"
    fi
    exit 0
    ;;
  pair)
    echo "Successfully paired to ${2:-unknown}"
    exit 0
    ;;
  reconnect)
    echo "reconnecting"
    exit 0
    ;;
  -s)
    shift
    serial="${1:-unknown}"
    shift
    ;;
  *)
    exit 0
    ;;
esac

command="${1:-}"
case "$command" in
  shell)
    shift
    joined="$*"
    case "$joined" in
      *"@@A"*)
        printf '%s\n' \
          "@@A" "deadbeef00000001" \
          "@@M" "Google" "Google" "Pixel 9" "Pixel 9" \
          "@@V" "15" "35" \
          "@@B" "  level: 82" "  status: 2" "  AC powered: false" "  USB powered: true" \
          "@@I" "    inet 192.168.1.50/24 brd 192.168.1.255 scope global wlan0"
        ;;
      "pm list packages -3")
        if [ -n "$DIR" ] && [ -f "$DIR/packages-fail" ]; then
          echo "pm failed" >&2
          exit 1
        fi
        printf '%s\n' "package:com.example.notes" "package:org.test.app"
        ;;
      "logcat -d -t 400 *:E")
        if [ -n "$DIR" ] && [ -f "$DIR/errors-fail" ]; then
          echo "logcat failed" >&2
          exit 1
        fi
        if [ -n "$DIR" ] && [ -f "$DIR/errors" ]; then
          cat "$DIR/errors"
        else
          printf '%s\n' \
            "12-31 10:00:00.001  4242  4242 E AndroidRuntime: FATAL EXCEPTION: main" \
            "12-31 10:00:00.002  4242  4242 E ActivityManager: ANR in com.example.notes" \
            "12-31 10:00:00.003  1000  1000 E WifiService: wifi hiccup"
        fi
        ;;
      "pidof "*)
        pkg="${joined#pidof }"
        if [ "$pkg" = "com.example.notes" ]; then
          echo "4242"
        elif [ -n "$DIR" ] && [ -f "$DIR/pids" ]; then
          grep "^$pkg " "$DIR/pids" | cut -d' ' -f2-
        else
          exit 1
        fi
        ;;
      "settings get global adb_allowed_connection_time")
        if [ -n "$DIR" ] && [ -f "$DIR/allowed_connection_time" ]; then
          cat "$DIR/allowed_connection_time"
        else
          echo "604800000"
        fi
        ;;
      "settings put global adb_allowed_connection_time "*)
        value="${joined##*adb_allowed_connection_time }"
        if [ -n "$DIR" ]; then
          printf '%s\n' "$value" > "$DIR/allowed_connection_time"
        fi
        ;;
      *"settings get global adb_allowed_connection_time"*)
        if [ -n "$DIR" ] && [ -f "$DIR/allowed_connection_time" ]; then
          cat "$DIR/allowed_connection_time"
        else
          echo "604800000"
        fi
        ;;
      *"getprop ro.serialno"*)
        if [ -n "$DIR" ] && [ -f "$DIR/serialno" ]; then
          cat "$DIR/serialno"
        else
          echo "FAKEHWSERIAL01"
        fi
        ;;
      *"service.adb.tcp.port"*)
        echo "5555"
        ;;
      "ls -1t /sdcard/DCIM/Camera")
        printf '%s\n' "IMG_20261230_120000.jpg" "IMG_20261229_090000.jpg"
        ;;
      "ls -1t /sdcard/Pictures/Screenshots")
        printf '%s\n' "Screenshot_20261231-100000.png"
        ;;
      "ls -1t /sdcard/Pictures"|"ls -1t /sdcard/DCIM/Screenshots")
        ;;
      *"stat -c"*)
        for a in "$@"; do
          case "$a" in
            /sdcard/DCIM/Camera/IMG_20261230_120000.jpg) echo "1798660800 1200 $a" ;;
            /sdcard/DCIM/Camera/IMG_20261229_090000.jpg) echo "1798574400 900 $a" ;;
            /sdcard/Pictures/Screenshots/Screenshot_20261231-100000.png) echo "1798747200 800 $a" ;;
          esac
        done
        ;;
    esac
    exit 0
    ;;
  get-state)
    echo "device"
    exit 0
    ;;
  install)
    if [ -n "$DIR" ] && [ -f "$DIR/install-fail" ]; then
      cat "$DIR/install-fail" >&2
      exit 1
    fi
    echo "Success"
    exit 0
    ;;
  exec-out)
    if [ "${2:-}" = "screencap" ]; then
      if [ -n "$DIR" ] && [ -f "$DIR/screenshot-fail" ]; then
        echo "screencap failed" >&2
        exit 1
      fi
      printf '\211PNG\r\n\032\nFAKEPNG'
      exit 0
    fi
    if [ "${2:-}" = "cat" ]; then
      target="${3:-}"
      case "$target" in
        *.jpg|*.jpeg) printf '\377\330\377\340FAKEJPG' ;;
        *.png) printf '\211PNG\r\n\032\nFAKEPNG' ;;
        *) echo "cat: $target: No such file or directory" >&2; exit 1 ;;
      esac
      exit 0
    fi
    exit 0
    ;;
  push)
    if [ -n "$DIR" ] && [ -f "$DIR/push-fail" ]; then
      echo "push failed" >&2
      exit 1
    fi
    echo "1 file pushed"
    exit 0
    ;;
  pull)
    if [ -n "$DIR" ] && [ -f "$DIR/pull-fail" ]; then
      echo "pull failed" >&2
      exit 1
    fi
    dst="${3:-}"
    if [ -n "$dst" ]; then
      printf 'FAKEMP4' > "$dst"
      echo "1 file pulled"
      exit 0
    fi
    exit 1
    ;;
  tcpip)
    echo "restarting in TCP mode port: ${2:-5555}"
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
