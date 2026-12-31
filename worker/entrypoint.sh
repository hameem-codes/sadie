#!/usr/bin/env bash
set -euo pipefail

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-$(id -u)}"
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR" || true

# Start Xvfb directly (avoids xvfb-run hang in containers without /tmp/.X11-unix or xauth)
if command -v Xvfb >/dev/null 2>&1; then
  DISPLAY_NUM="${SADIE_XVFB_DISPLAY:-99}"
  export DISPLAY=":${DISPLAY_NUM}"
  Xvfb "$DISPLAY" -screen 0 1280x1024x24 -nolisten tcp >/dev/null 2>&1 &
  XVFB_PID=$!
  cleanup_xvfb() {
    kill "$XVFB_PID" >/dev/null 2>&1 || true
    wait "$XVFB_PID" >/dev/null 2>&1 || true
  }
  trap cleanup_xvfb EXIT

  for _ in $(seq 1 50); do
    if [ -S "/tmp/.X11-unix/X${DISPLAY_NUM}" ] || ! kill -0 "$XVFB_PID" >/dev/null 2>&1; then
      break
    fi
    sleep 0.1
  done
fi

"$@"
