#!/usr/bin/env bash
set -euo pipefail

sdk_root="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
test -d "$sdk_root"
sdkmanager=$(find "$sdk_root/cmdline-tools" -type f -name sdkmanager -print | sort -V | tail -n 1)
test -x "$sdkmanager"
versions=('build-tools;34.0.0')
if [[ "${1-}" == --with-ndk ]]; then
  : "${ANIREV_NDK_VERSION:?set the pinned NDK version}"
  versions+=('platform-tools' 'platforms;android-34' "ndk;${ANIREV_NDK_VERSION}")
fi
yes | "$sdkmanager" --sdk_root="$sdk_root" --licenses >/dev/null || true
"$sdkmanager" --sdk_root="$sdk_root" --install "${versions[@]}"
printf 'ANDROID_HOME=%s\nANDROID_SDK_ROOT=%s\n' "$sdk_root" "$sdk_root" >> "$GITHUB_ENV"
printf '%s\n' "$sdk_root/build-tools/34.0.0" >> "$GITHUB_PATH"
if [[ "${1-}" == --with-ndk ]]; then
  printf 'NDK_HOME=%s/ndk/%s\nANDROID_NDK_HOME=%s/ndk/%s\n' "$sdk_root" "$ANIREV_NDK_VERSION" "$sdk_root" "$ANIREV_NDK_VERSION" >> "$GITHUB_ENV"
fi
