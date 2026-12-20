#!/usr/bin/env bash
set -euo pipefail

die() {
  printf 'Unsigned Android artifact: %s\n' "$*" >&2
  exit 1
}

[[ $# == 2 ]] || die 'usage: APK_OUTPUT_DIRECTORY UNSIGNED_OUTPUT_APK'
apk_dir="$1"
output="$2"
[[ -d "$apk_dir" ]] || die 'Gradle APK output directory is missing'
[[ ! -e "$output" && ! -L "$output" ]] || die 'staging output already exists'
for tool in aapt apksigner python3; do
  command -v "$tool" >/dev/null || die "required tool not in PATH: $tool"
done

temp=$(mktemp)
trap 'rm -f -- "$temp"' EXIT
find "$apk_dir" -type f -path '*/release/*' -name '*.apk' -print0 > "$temp" ||
  die 'could not enumerate release APKs'
mapfile -d '' -t candidates < "$temp"
[[ "${#candidates[@]}" == 1 ]] || die 'expected exactly one Gradle release APK'
apk="${candidates[0]}"
[[ "$apk" == *-release-unsigned.apk ]] || die 'Gradle output filename is not a release-unsigned APK'

badging=$(LC_ALL=C aapt dump badging "$apk") || die 'could not read APK metadata'
package=$(awk '/^package: / { print $2, $3, $4 }' <<<"$badging")
[[ "$package" == "name='dev.anirev.desktop' versionCode='4007' versionName='0.4.7'" ]] ||
  die 'expected Android package dev.anirev.desktop version 0.4.7 (4007)'
abi=$(awk '/^native-code:/ { if (NF != 2) exit 1; print $2 }' <<<"$badging") ||
  die 'expected only arm64-v8a native code'
[[ "$abi" == "'arm64-v8a'" ]] || die 'expected only arm64-v8a native code'

if LC_ALL=C apksigner verify "$apk" >/dev/null 2>&1; then
  die 'APK already has a valid signature; refusing to stage'
fi

# A failing verify alone would also accept a damaged or invalidly signed file.
# Require a sound APK ZIP with no signature entries or APK signing-block marker.
python3 - "$apk" <<'PY'
import re
import sys
import zipfile

with open(sys.argv[1], "rb") as fp:
    with zipfile.ZipFile(fp) as apk:
        names = apk.namelist()
        if len(set(names)) != len(names) or apk.testzip() is not None:
            sys.exit("Unsigned Android artifact: invalid or ambiguous ZIP")
        if "AndroidManifest.xml" not in names or "lib/arm64-v8a/libanirev_desktop_lib.so" not in names:
            sys.exit("Unsigned Android artifact: AndroidManifest or AniRev ARM64 native library is missing")
        other_abis = [p for p in names if p.startswith("lib/") and not p.endswith("/") and
                      not p.startswith("lib/arm64-v8a/")]
        if other_abis:
            sys.exit("Unsigned Android artifact: archive contains a non-ARM64 library")
        if any(re.fullmatch(r"META-INF/(?:MANIFEST\.MF|SIG-[^/]+|[^/]+\.(?:SF|RSA|DSA|EC))", p, re.I) for p in names):
            sys.exit("Unsigned Android artifact: archive contains v1 signature entries")
        if apk.start_dir >= 16:
            fp.seek(apk.start_dir - 16)
            if fp.read(16) == b"APK Sig Block 42":
                sys.exit("Unsigned Android artifact: archive contains an APK signing block")
PY

mkdir -p -- "$(dirname -- "$output")"
cp -- "$apk" "$output"
printf '%s\n' 'Verified one unsigned dev.anirev.desktop 0.4.7 ARM64 APK for local signing only.'

