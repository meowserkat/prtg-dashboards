#!/bin/sh
# Builds the program and tests it in a browser against a stand-in PRTG server.
# Runs on Linux, and in Git Bash on Windows. CHROME sets another browser.
cd "$(dirname "$0")"; T=${SHOTS:-$(mktemp -d)}; mkdir -p "$T"
py=python3; exe=
if command -v cygpath >/dev/null; then # Git Bash on Windows
  T=$(cygpath -m "$T"); exe=.exe
  python3 -c '' 2>/dev/null || py=python # python3 can be a link to the Microsoft Store
  for c in "$PROGRAMFILES/Google/Chrome/Application/chrome.exe" "$LOCALAPPDATA/Google/Chrome/Application/chrome.exe" "$PROGRAMFILES (x86)/Microsoft/Edge/Application/msedge.exe"; do
    if [ -z "$CHROME" ] && [ -f "$c" ]; then CHROME=$c; export CHROME; fi
  done
fi
v=$(node -p 'require("../package.json").version')
(cd .. && npx vite build --logLevel warn) && (cd ../server && go build -ldflags "-X main.version=$v" -o "$T/app$exe" .) || exit 1
# Git Bash would take /CN=prtg for a path.
MSYS2_ARG_CONV_EXCL=/CN openssl req -x509 -newkey rsa:2048 -nodes -keyout "$T/k.pem" -out "$T/c.pem" -days 20 -subj /CN=prtg -addext subjectAltName=DNS:noc.test 2>/dev/null
openssl pkcs12 -export -inkey "$T/k.pem" -in "$T/c.pem" -out "$T/own.pfx" -passout pass:pw || exit 1
node logic.mjs || exit 1
rm -rf "$T/data"
"$py" fake-prtg.py 9801 "$T/c.pem" "$T/k.pem" & a=$!
"$T/app$exe" run -data "$T/data" -port 9802 2>"$T/app.log" & b=$!
trap 'kill $a $b' EXIT
sleep 3
APP=https://localhost:9802 PORT2=9803 PRTG=9801 SHOTS=$T node e2e.mjs
