#!/bin/sh
# Builds the program and tests it in a browser against a stand-in PRTG server.
cd "$(dirname "$0")"; T=${SHOTS:-$(mktemp -d)}; mkdir -p "$T"
v=$(node -p 'require("../package.json").version')
(cd .. && npx vite build --logLevel warn) && (cd ../server && go build -ldflags "-X main.version=$v" -o "$T/app" .) || exit 1
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$T/k.pem" -out "$T/c.pem" -days 20 -subj /CN=prtg -addext subjectAltName=DNS:noc.test 2>/dev/null
openssl pkcs12 -export -inkey "$T/k.pem" -in "$T/c.pem" -out "$T/own.pfx" -passout pass:pw
rm -rf "$T/data"
python3 fake-prtg.py 9801 "$T/c.pem" "$T/k.pem" & a=$!
"$T/app" run -data "$T/data" -port 9802 2>"$T/app.log" & b=$!
trap 'kill $a $b' EXIT
sleep 1.5
APP=https://localhost:9802 PORT2=9803 PRTG=9801 SHOTS=$T node e2e.mjs
