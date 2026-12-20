#!/usr/bin/env bash
set -euo pipefail

die() {
  printf 'Android release signing: %s\n' "$*" >&2
  exit 1
}

case "${1-}" in
  --check-config) [[ $# == 1 ]] || die 'usage: --check-config' ;;
  --sign) [[ $# == 3 ]] || die 'usage: --sign APK_OUTPUT_DIRECTORY SIGNED_APK' ;;
  *) die 'usage: --check-config or --sign APK_OUTPUT_DIRECTORY SIGNED_APK' ;;
esac

for name in ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS \
  ANDROID_KEY_PASSWORD ANDROID_SIGNING_CERT_SHA256; do
  [[ -n "${!name-}" ]] || die "$name must be configured"
done
expected="${ANDROID_SIGNING_CERT_SHA256,,}"
[[ "$expected" =~ ^[0-9a-f]{64}$ ]] ||
  die 'ANDROID_SIGNING_CERT_SHA256 must contain exactly 64 hexadecimal digits'

umask 077
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
keystore="$tmp/release.keystore"
certificate="$tmp/release.der"

if ! printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$keystore" 2>/dev/null; then
  die 'configured keystore is not valid base64'
fi
if ! keytool -exportcert -keystore "$keystore" \
  -storepass:env ANDROID_KEYSTORE_PASSWORD -alias "$ANDROID_KEY_ALIAS" \
  > "$certificate" 2>/dev/null; then
  die 'could not export configured alias certificate; check the keystore, password and alias'
fi
[[ -s "$certificate" ]] || die 'configured alias certificate is empty'
digest=$(sha256sum -- "$certificate")
[[ "${digest%% *}" == "$expected" ]] ||
  die 'configured alias certificate does not match the pinned release signer'

if [[ "$1" == --check-config ]]; then
  printf '%s\n' 'Android signing configuration matches the pinned release certificate.'
  exit 0
fi

apk_dir="$2"
signed_apk="$3"
[[ -d "$apk_dir" ]] || die 'Gradle APK output directory is missing'
[[ ! -e "$signed_apk" && ! -L "$signed_apk" ]] || die 'output APK already exists'

find "$apk_dir" -type f -path '*/release/*' -name '*.apk' -print0 > "$tmp/candidates" ||
  die 'could not enumerate release APKs'
mapfile -d '' -t candidates < "$tmp/candidates"
[[ "${#candidates[@]}" == 1 ]] || die 'expected exactly one Gradle release APK'
raw_apk="${candidates[0]}"
if ! aapt dump badging "$raw_apk" > "$tmp/badging" 2>/dev/null; then
  die 'could not read release APK metadata'
fi
package_field=$(awk '/^package: / { print $2 }' "$tmp/badging")
[[ "$package_field" == "name='dev.anirev.desktop'" ]] || die 'release APK package ID is not dev.anirev.desktop'
abis=$(awk '/^native-code:/ { if (NF != 2) exit 1; print $2 }' "$tmp/badging") ||
  die 'expected release APK with only arm64-v8a native code'
[[ "$abis" == "'arm64-v8a'" ]] || die 'expected release APK with only arm64-v8a native code'

aligned_apk="$tmp/aligned.apk"
verified_apk="$tmp/signed.apk"
zipalign -f -p 4 "$raw_apk" "$aligned_apk" >/dev/null 2>&1 ||
  die 'could not align release APK'
apksigner sign --ks "$keystore" --ks-key-alias "$ANDROID_KEY_ALIAS" \
  --ks-pass env:ANDROID_KEYSTORE_PASSWORD --key-pass env:ANDROID_KEY_PASSWORD \
  --out "$verified_apk" "$aligned_apk" >/dev/null 2>&1 ||
  die 'could not sign release APK; check the configured key password'
if ! report=$(LC_ALL=C apksigner verify --print-certs "$verified_apk" 2>/dev/null); then
  die 'signed APK failed signature verification'
fi
signed_cert=$(awk '/^Signer #[0-9]+ certificate SHA-256 digest:/ { print tolower($NF) }' <<<"$report")
[[ "$signed_cert" == "$expected" ]] ||
  die 'signed APK must have exactly one signer matching the pinned release certificate'

mkdir -p -- "$(dirname -- "$signed_apk")"
mv -- "$verified_apk" "$signed_apk"
printf '%s\n' 'Android ARM64 APK signed and verified against the pinned release certificate.'
