#!/usr/bin/env bash
# Linux launch smoke for a built MEW .deb, in a clean container: install the .deb with only the
# dependencies it declares, add the test tools (WebKitWebDriver, Xvfb, xwd, node), and run
# launch-smoke.mjs against the binary the .deb's own menu entry launches. CI's dry-run runs
# exactly this command, so a local pass and a CI pass are the same check in the same image.
#
#   desktop/scripts/launch-smoke.sh --docker <MEW_x.y.z_amd64.deb> [--out <dir>] [--image <image>] [--timeout <s>]
#
#   --out      where the screenshot, the JSON report and the app's log land (default ./launch-smoke)
#   --image    the container to launch in (default ubuntu:26.04, what ubuntu-latest builds on);
#              match it to the system the .deb was built on
#   --timeout  seconds to wait for each stage: the webview, MEW rendering, the paint (default 60)
#
# Exit 0 = MEW came up; 1 = it did not, or the .deb is broken; 2 = bad usage; 3 = could not test
# (apt, docker, Xvfb or WebKitWebDriver failed), so re-run rather than blame the app.
#
# Linux / WebKitGTK only: it says nothing about Windows (WebView2) or macOS (WKWebView).
# The --in-container mode is the container's half; it installs packages system-wide, so it
# refuses to run anywhere but inside the container this script starts.
set -euo pipefail

usage() {
  sed -n '7,12p' "$0" | sed 's/^# \{0,1\}//'
  exit "${1:-2}"
}

mode=""
deb=""
out="launch-smoke"
image="ubuntu:26.04"
timeout=60
while [ $# -gt 0 ]; do
  case "$1" in
    --docker | --in-container)
      mode="${1#--}"
      deb="${2:-}"
      shift 2 || usage
      ;;
    --out) out="${2:-}"; shift 2 || usage ;;
    --image) image="${2:-}"; shift 2 || usage ;;
    --timeout) timeout="${2:-}"; shift 2 || usage ;;
    -h | --help) usage 0 ;;
    *) echo "launch smoke: unexpected argument: $1 (exactly one .deb, after --docker)" >&2; usage ;;
  esac
done
[ -n "$mode" ] && [ -n "$deb" ] || usage
[ -f "$deb" ] || { echo "launch smoke: no such .deb: $deb" >&2; exit 2; }

if [ "$mode" = docker ]; then
  command -v docker >/dev/null || { echo "launch smoke: docker is not on PATH" >&2; exit 2; }
  here=$(cd "$(dirname "$0")" && pwd)
  deb_abs="$(cd "$(dirname "$deb")" && pwd)/$(basename "$deb")"
  mkdir -p "$out"
  out_abs=$(cd "$out" && pwd)
  echo "launch smoke: $(basename "$deb") in a clean $image container"
  status=0
  docker run --rm --init \
    -e MEW_SMOKE_IN_CONTAINER=1 -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
    -v "$deb_abs:/smoke/app.deb:ro" \
    -v "$here:/smoke/scripts:ro" \
    -v "$out_abs:/smoke/out" \
    "$image" bash /smoke/scripts/launch-smoke.sh --in-container /smoke/app.deb --out /smoke/out --timeout "$timeout" \
    || status=$?
  [ "$status" -ne 125 ] || status=3 # docker itself failed (daemon, image pull): nothing was tested
  echo "launch smoke: screenshot, report and log in $out_abs"
  exit "$status"
fi

# ── inside the container ──────────────────────────────────────────────────────────────────
[ "${MEW_SMOKE_IN_CONTAINER:-}" = 1 ] || {
  echo "launch smoke: --in-container installs packages system-wide; use --docker" >&2
  exit 2
}
export DEBIAN_FRONTEND=noninteractive
apt_log=/tmp/launch-smoke-apt.log
# apt_get <exit code on failure> <apt-get args…>: 3 where the harness could not get its tools
# (nothing was proven about the app), 1 where the .deb itself would not install
apt_get() {
  local code=$1
  shift
  apt-get -o Acquire::Retries=3 "$@" >>"$apt_log" 2>&1 || {
    echo "launch smoke: apt-get $* failed:" >&2
    tail -n 30 "$apt_log" >&2
    exit "$code"
  }
}
apt_get 3 update
# the .deb first and alone, so its declared Depends are all that stands behind the launch
apt_get 1 install -y --no-install-recommends "$deb"
pkg=$(dpkg-deb -f "$deb" Package)

# launch what the app menu launches: the Exec of the .desktop entry the package installed
entry=$(dpkg -L "$pkg" | grep -E '^/usr/share/applications/[^/]+\.desktop$' | head -n 1 || true)
[ -n "$entry" ] || { echo "launch smoke: package $pkg installed no .desktop entry" >&2; exit 1; }
exec_cmd=$(sed -n 's/^Exec=//p' "$entry" | head -n 1 | awk '{print $1}')
app=$(command -v "$exec_cmd" || true)
[ -n "$app" ] || { echo "launch smoke: $entry runs '$exec_cmd', which is not on PATH" >&2; exit 1; }

# before the test tools arrive (they could supply a library the .deb forgot to declare): every
# library the binary links must already resolve. dlopen'd plugins are beyond ldd's sight.
unresolved=$({ ldd "$app" 2>/dev/null || true; } | awk '/not found/ {print $1}' | sort -u | tr '\n' ' ')
[ -z "$unresolved" ] || {
  echo "launch smoke: $app links libraries its .deb does not pull in: $unresolved" >&2
  exit 1
}

# WebKitWebDriver's package was renamed in Ubuntu 26.04 (webkit2gtk-driver → webkitgtk-webdriver)
driver=webkitgtk-webdriver
grep -q 'Candidate: [0-9]' <<<"$(apt-cache policy "$driver")" || driver=webkit2gtk-driver
apt_get 3 install -y --no-install-recommends "$driver" xvfb x11-apps nodejs
echo "launch smoke: $pkg $(dpkg-query -W -f '${Version}' "$pkg") installed alone, every linked library resolved; $entry runs $app"

status=0
node "$(dirname "$0")/launch-smoke.mjs" --app "$app" --out "$out" --timeout "$timeout" || status=$?
[ -z "${HOST_UID:-}" ] || chown -R "$HOST_UID:${HOST_GID:-$HOST_UID}" "$out" 2>/dev/null || true
exit "$status"
