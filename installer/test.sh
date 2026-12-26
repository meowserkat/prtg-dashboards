#!/bin/bash
# Installs, upgrades, recovers and uninstalls in Wine. Usage: test.sh installer.exe [0.0.13 installer]
# Wine can't check Windows' own permissions, firewall or certificate store.
export WINEPREFIX=${WINEPREFIX:-$(mktemp -d)/wine}
wine() { env -i PATH="$PATH" HOME=/tmp/h WINEPREFIX="$WINEPREFIX" WINEDEBUG=-all timeout 70 /usr/lib/wine/wine64 "$@"; }
S=$1; C=$WINEPREFIX/drive_c; D="$C/ProgramData/PRTG Dashboards"; I="$C/Program Files/PRTG Dashboards"; E="$I/prtg-dashboards.exe"; J=$(mktemp); bad=0
ok() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; bad=1; fi; }
api() { curl -sk -b "$J" -c "$J" -H 'Content-Type: application/json' "$@"; }
[ -d "$C" ] || wine wineboot -i >/dev/null 2>&1
[ -f "$E" ] && wine "$E" remove; rm -rf "$D" "$I"
account() { grep -aA25 -i 'Services\\\\PRTGDashboards\]' "$WINEPREFIX/system.reg" | grep -i '"ObjectName"'; }
if [ -n "$2" ]; then
  wine "$2" /S /PORT=8443; wine "$E" stop; wine "$S" /S; ok "upgrade of a stopped 0.0.13" "[ $? = 0 ]"
  sleep 1; env -i PATH="$PATH" WINEPREFIX="$WINEPREFIX" /usr/lib/wine/wineserver64 -k; sleep 1; ok "moved to the built-in account" 'account | grep -q LocalService'
  wine "$E" remove; rm -rf "$D" "$I"
fi
wine "$S" /S /PORT=8443; ok "fresh install" "[ $? = 0 ]"
ok "service answers" 'api https://localhost:8443/api/session | grep -q needsSetup.:true'
ok "pages open" 'api https://localhost:8443/dashboard1.html | grep -q PRTG'
api -X POST -d '{"password":"a good long one"}' https://localhost:8443/api/setup >/dev/null
api -X PUT -d '{"port":8555}' https://localhost:8443/api/admin/port >/dev/null; ok "port change is noted" '[ "$(cat "$D/port.txt")" = 8555 ]'
wine "$S" /S; ok "upgrade" "[ $? = 0 ]"
ok "upgrade keeps the port and password" 'api -X POST -d "{\"password\":\"a good long one\"}" https://localhost:8555/api/login | grep -q ok'
python3 -m http.server 8777 >/dev/null 2>&1 & H=$!; sleep .7
wine "$S" /S /PORT=8777; ok "busy port is refused" "[ $? != 0 ]"; kill $H; wait $H 2>/dev/null
wine "$S" /S /PORT=8555; ok "installing again fixes it" "[ $? = 0 ]"
printf 'y\n\n' | wine "$E" reset-password >/dev/null; ok "password reset" 'api https://localhost:8555/api/session | grep -q needsSetup.:true'
printf 'y\n\n' | wine "$E" restore-certificate >/dev/null; ok "certificate restore" 'api https://localhost:8555/api/session | grep -q needsSetup'
wine "$I/Uninstall.exe" /S; for _ in $(seq 40); do [ -d "$I" ] || break; sleep .5; done # it carries on from a copy of itself
ok "service gone" '! api -m 3 https://localhost:8555/api/session >/dev/null'
ok "program gone" '[ ! -d "$I" ]'; ok "settings kept" '[ -s "$D/settings.json" ]'
ok "shortcuts gone" '[ -z "$(find "$C/ProgramData/Microsoft" "$C/users" -name "*PRTG*lnk" 2>/dev/null)" ]'
ln "$D/settings.json" "$D/planted"; wine "$S" /S /PORT=8555; ok "folder with a planted link is refused" "[ $? != 0 ]"; rm "$D/planted"
wine "$S" /S /PORT=8555; ok "reinstall finds the old settings" '[ "$(cat "$D/port.txt")" = 8555 ]'
wine "$E" remove
exit $bad
