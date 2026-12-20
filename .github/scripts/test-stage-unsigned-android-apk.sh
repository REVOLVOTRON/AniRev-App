#!/usr/bin/env bash
set -euo pipefail

scripts_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
stage="$scripts_dir/stage-unsigned-android-apk.sh"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/bin" "$work/gradle/arm64/release"
apk="$work/gradle/arm64/release/app-arm64-release-unsigned.apk"
out="$work/staging/AniRev-android-arm64-UNSIGNED.apk"
export PATH="$work/bin:$PATH"

cat > "$work/bin/aapt" <<'STUB'
#!/usr/bin/env bash
set -eu
[[ "$1 $2" == 'dump badging' && -f "$3" ]]
printf "package: name='%s' versionCode='%s' versionName='%s'\n" \
  "${MOCK_PACKAGE:-dev.anirev.desktop}" "${MOCK_CODE:-4007}" "${MOCK_VERSION:-0.4.7}"
printf 'native-code: %s\n' "${MOCK_ABIS:-"'arm64-v8a'"}"
STUB
cat > "$work/bin/apksigner" <<'STUB'
#!/usr/bin/env bash
set -eu
[[ "$1" == verify && -f "$2" ]]
[[ "${MOCK_SIGNED:-0}" == 1 ]]
STUB
chmod +x "$work/bin/aapt" "$work/bin/apksigner"

fixture() {
  python3 - "$apk" "$@" <<'PY'
import sys
import zipfile

with zipfile.ZipFile(sys.argv[1], "w") as out:
    out.writestr("AndroidManifest.xml", "synthetic APK staging test fixture only")
    out.writestr("lib/arm64-v8a/libanirev_desktop_lib.so", "synthetic payload")
    for path in sys.argv[2:]:
        out.writestr(path, "synthetic marker")
PY
}

failed() {
  local error="$1"; shift
  if "$@" > "$work/failure" 2>&1; then
    printf 'Expected failure: %s\n' "$error" >&2
    exit 1
  fi
  grep -Fq -- "$error" "$work/failure"
  [[ ! -e "$out" ]]
}

fixture
cp "$apk" "$work/gradle/arm64/release/second-release-unsigned.apk"
failed 'expected exactly one Gradle release APK' bash "$stage" "$work/gradle" "$out"
rm "$work/gradle/arm64/release/second-release-unsigned.apk"
failed 'expected Android package' env MOCK_PACKAGE='dev.anirev.unexpected' bash "$stage" "$work/gradle" "$out"
failed 'expected Android package' env MOCK_VERSION=0.4.8 bash "$stage" "$work/gradle" "$out"
failed 'expected only arm64-v8a' env MOCK_ABIS="'arm64-v8a' 'x86_64'" bash "$stage" "$work/gradle" "$out"
failed 'APK already has a valid signature' env MOCK_SIGNED=1 bash "$stage" "$work/gradle" "$out"
fixture 'META-INF/TEST.SF'
failed 'archive contains v1 signature entries' bash "$stage" "$work/gradle" "$out"
fixture 'lib/x86_64/libtest.so'
failed 'archive contains a non-ARM64 library' bash "$stage" "$work/gradle" "$out"
fixture
bash "$stage" "$work/gradle" "$out"
cmp -- "$apk" "$out"
printf '%s\n' 'Unsigned APK staging tests passed.'

