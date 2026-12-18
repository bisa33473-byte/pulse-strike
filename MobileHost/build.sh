#!/bin/bash
set -eu
export PYTHONUTF8=1
game=$(realpath "${1:?provide game folder}")
: "${TOOLS:?Android build tools directory}" "${JAR:?android.jar}" "${KEY:?PKCS12 store}" "${PASSFILE:?local password file}"
work=$(mktemp -d)
mkdir -p "$work"/{res/drawable,classes,dex}
cp "$game/assets/icons/icon-192.png" "$work/res/drawable/launcher.png"
python3 assets.py "$game" "$work/assets"
if [ -n "${ECJ:-}" ];then java -jar "$ECJ" -8 -encoding UTF-8 -proc:none -warn:none -cp "$JAR" -d "$work/classes" Host.java
else javac -encoding UTF-8 -source 8 -target 8 -cp "$JAR" -d "$work/classes" Host.java;fi
"$TOOLS/d8" --lib "$JAR" --min-api 26 --output "$work/dex" "$work"/classes/cn/pulsestrike/localhost/*.class
"$TOOLS/aapt" package -f -M AndroidManifest.xml -S "$work/res" -A "$work/assets" -I "$JAR" -F "$work/app.apk"
(cd "$work/dex";zip -q "$work/app.apk" classes.dex)
"$TOOLS/zipalign" -f 4 "$work/app.apk" "$work/aligned.apk"
"$TOOLS/apksigner" sign --ks "$KEY" --ks-pass "file:$PASSFILE" --v4-signing-enabled false --out "$game/Pulse-Strike-LAN.apk" "$work/aligned.apk"
"$TOOLS/apksigner" verify --verbose "$game/Pulse-Strike-LAN.apk"
