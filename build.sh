#!/bin/sh
# Builds the pages, the Windows program and its installer (needs Go, Node and NSIS).
# Usage: ./build.sh [output folder]
set -e
cd "$(dirname "$0")"
out=${1:-out}
mkdir -p "$out"; out=$(cd "$out" && pwd)
if command -v cygpath >/dev/null; then out=$(cygpath -m "$out"); fi # Git Bash on Windows
v=$(node -p 'require("./package.json").version')
npx tsc --noEmit
npx vite build --logLevel warn
node installer/licenses.mjs "$out/licenses.txt"
cd server
(cd "$out" && go run github.com/tc-hib/go-winres@v0.3.3 simply --arch amd64 --out rsrc --icon "$OLDPWD/../installer/icon.png" --product-name "PRTG Dashboards" --file-description "PRTG Dashboards" --product-version "$v.0" --file-version "$v.0" --original-filename prtg-dashboards.exe --manifest cli)
cp "$out/rsrc_windows_amd64.syso" .
GOOS=windows go vet ./...
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=$v" -o "$out/prtg-dashboards.exe" .
rm rsrc_windows_amd64.syso "$out/rsrc_windows_amd64.syso"
cd ../installer
to=$out/; if command -v cygpath >/dev/null; then to=$(cygpath -w "$out")\\; fi # NSIS on Windows needs backslashes
makensis -V2 -DVERSION="$v" -DEXE="${to}prtg-dashboards.exe" -DNOTICES="${to}licenses.txt" -DOUT="${to}PRTG-Dashboards-Setup-$v.exe" installer.nsi
ls -l "$out"
