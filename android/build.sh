#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Android/Sdk}}"
platform="$(find "$sdk/platforms" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n1)"
tools="$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n1)"
build="$PWD/build"
mkdir -p "$build/classes" "$build/dex"
if [[ ! -f "$build/debug.keystore" ]]; then
  keytool -genkeypair -keystore "$build/debug.keystore" -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -validity 10000 -dname 'CN=Project OTG local debug'
fi
if [[ "${1:-}" == --companion ]]; then
  gradle_options=()
  if [[ -n "${OTG_GRADLE_CACHE:-}" ]]; then gradle_options+=(--gradle-user-home "$OTG_GRADLE_CACHE"); fi
  ANDROID_HOME="$sdk" gradle "${gradle_options[@]}" --no-daemon assemblePhoneDebug assembleWearDebug
  cp "$build/outputs/apk/phone/debug/project-otg-android-phone-debug.apk" "$build/project-otg-android.apk"
  cp "$build/outputs/apk/wear/debug/project-otg-android-wear-debug.apk" "$build/project-otg-wear.apk"
  exit 0
fi
javac --release 11 -classpath "$platform/android.jar" -d "$build/classes" src/otg/*.java
jar cf "$build/classes.jar" -C "$build/classes" .
"$tools/d8" --min-api 30 --lib "$platform/android.jar" --output "$build/dex" "$build/classes.jar"
"$tools/aapt2" compile --dir src/main/res -o "$build/resources.zip"
for variant in android wear; do
  manifest="$build/Manifest-$variant.xml"
  sed -e '/<manifest/s/>/ package="otg.project">/' \
    -e '/<manifest/a\    <uses-sdk android:minSdkVersion="30" android:targetSdkVersion="35"/>' AndroidManifest.xml > "$manifest"
  if [[ "$variant" == wear ]]; then
    sed -i -e '/<uses-sdk/a\    <uses-feature android:name="android.hardware.type.watch" android:required="true"/>' \
      -e '/<activity/i\        <meta-data android:name="com.google.android.wearable.standalone" android:value="true"/>' "$manifest"
  fi
  unsigned="$build/$variant-unsigned.apk"
  aligned="$build/$variant-aligned.apk"
  "$tools/aapt2" link -I "$platform/android.jar" "$build/resources.zip" --manifest "$manifest" --version-code 1 --version-name 0.1.0 -o "$unsigned"
  (cd "$build/dex" && zip -q -u "$unsigned" classes.dex)
  "$tools/zipalign" -f 4 "$unsigned" "$aligned"
  "$tools/apksigner" sign --ks "$build/debug.keystore" --ks-pass pass:android --key-pass pass:android \
    --out "$build/project-otg-$variant.apk" "$aligned"
  "$tools/apksigner" verify "$build/project-otg-$variant.apk"
done
