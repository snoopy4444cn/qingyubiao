#!/data/data/com.termux/files/usr/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
TASK_BIN=/data/data/com.termux/files/usr/bin
export PATH="$TASK_BIN:$PATH"
mkdir -p .build/classes .build/dex apk/assets
for asset in index.html style.css app.js providers.js china-cities.js; do cp "$asset" "apk/assets/$asset"; done
aapt2 compile --dir apk/res -o .build/compiled-resources.zip
aapt2 link -o .build/unsigned.apk -I .build/android.jar --manifest apk/AndroidManifest.xml --java .build/generated -A apk/assets .build/compiled-resources.zip
javac --release 8 -classpath .build/android.jar -d .build/classes apk/src/com/qingshi/weather/MainActivity.java
d8 --min-api 23 --lib .build/android.jar --output .build/dex .build/classes/com/qingshi/weather/MainActivity*.class
(cd .build/dex && zip -q -u ../unsigned.apk classes.dex)
apk_file=晴雨表-debug.apk
apksigner sign --ks .build/debug.keystore --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android --out "$apk_file" .build/unsigned.apk
apksigner verify --verbose "$apk_file"
aapt2 dump badging "$apk_file"
