#!/usr/bin/env bash
set -euo pipefail

scripts_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
signer="$scripts_dir/sign-android-apk.sh"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/bin" "$work/apk/arm64/release" "$work/apk/arm64/debug"

export MOCK_CERT='public certificate fixture, not a private key'
export MOCK_CALLS="$work/calls"
export PATH="$work/bin:$PATH"

cat > "$work/bin/keytool" <<'STUB'
#!/usr/bin/env bash
set -eu
printf '%s\n' 'keytool' >> "$MOCK_CALLS"
[[ "$1" == -exportcert && "$4" == -storepass:env && "$5" == ANDROID_KEYSTORE_PASSWORD && "$6" == -alias ]]
[[ "${MOCK_BAD_KEYSTORE:-0}" == 0 ]] || exit 1
printf '%s' "$MOCK_CERT"
STUB

cat > "$work/bin/aapt" <<'STUB'
#!/usr/bin/env bash
set -eu
[[ "$1" == dump && "$2" == badging ]]
printf "package: name='%s' versionCode='4007'\n" "${MOCK_PACKAGE:-dev.anirev.desktop}"
printf 'native-code: %s\n' "${MOCK_ABIS:-"'arm64-v8a'"}"
STUB

cat > "$work/bin/zipalign" <<'STUB'
#!/usr/bin/env bash
set -eu
[[ "$1 $2 $3" == '-f -p 4' ]]
cp -- "$4" "$5"
STUB

cat > "$work/bin/apksigner" <<'STUB'
#!/usr/bin/env bash
set -eu
printf '%s %s\n' 'apksigner' "$1" >> "$MOCK_CALLS"
case "$1" in
  sign)
    [[ "$6" == --ks-pass && "$7" == env:ANDROID_KEYSTORE_PASSWORD ]]
    [[ "$8" == --key-pass && "$9" == env:ANDROID_KEY_PASSWORD && "${10}" == --out ]]
    [[ "${MOCK_BAD_KEY_PASSWORD:-0}" == 0 ]] || exit 1
    cp -- "${12}" "${11}"
    ;;
  verify)
    [[ "$2" == --print-certs && -f "$3" ]]
    [[ "${MOCK_BAD_APK_SIGNATURE:-0}" == 0 ]] || exit 1
    printf 'Signer #1 certificate SHA-256 digest: %s\n' "${MOCK_SIGNER_PIN:-$MOCK_PIN}"
    if [[ "${MOCK_SECOND_SIGNER:-0}" == 1 ]]; then
      printf 'Signer #2 certificate SHA-256 digest: %s\n' "$MOCK_PIN"
    fi
    ;;
  *) exit 2 ;;
esac
STUB
chmod +x "$work/bin/"*

apk_dir="$work/apk"
raw_apk="$apk_dir/arm64/release/app-arm64-release-unsigned.apk"
signed_apk="$apk_dir/signed/AniRev-android-arm64.apk"
printf 'release-fixture' > "$raw_apk"
printf 'debug-fixture' > "$apk_dir/arm64/debug/app-arm64-debug.apk"
MOCK_PIN=$(printf '%s' "$MOCK_CERT" | sha256sum)
export MOCK_PIN="${MOCK_PIN%% *}"
export ANDROID_SIGNING_CERT_SHA256="${MOCK_PIN^^}"
export ANDROID_KEYSTORE_BASE64='dGVzdC1maXh0dXJl'
export ANDROID_KEYSTORE_PASSWORD='synthetic-keystore-password'
export ANDROID_KEY_ALIAS='synthetic-alias'
export ANDROID_KEY_PASSWORD='synthetic-key-password'
printf -v other_pin '%064d' 0

expect_failure() {
  local error="$1"; shift
  if "$@" > "$work/error" 2>&1; then
    printf 'Expected failure: %s\n' "$error" >&2
    exit 1
  fi
  grep -Fq -- "$error" "$work/error"
  [[ ! -e "$signed_apk" ]]
}

assert_no_sign_attempt() {
  if grep -Fq 'apksigner sign' "$MOCK_CALLS"; then
    printf '%s\n' 'Signing ran before the release gate passed.' >&2
    exit 1
  fi
}

for field in ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS \
  ANDROID_KEY_PASSWORD ANDROID_SIGNING_CERT_SHA256; do
  expect_failure "$field must be configured" env -u "$field" bash "$signer" --check-config
done
[[ ! -e "$MOCK_CALLS" ]]
expect_failure 'exactly 64 hexadecimal digits' env ANDROID_SIGNING_CERT_SHA256=invalid bash "$signer" --check-config
expect_failure 'not valid base64' env ANDROID_KEYSTORE_BASE64='!' bash "$signer" --check-config
expect_failure 'could not export configured alias certificate' env MOCK_BAD_KEYSTORE=1 bash "$signer" --check-config
expect_failure 'does not match the pinned release signer' env ANDROID_SIGNING_CERT_SHA256="$other_pin" bash "$signer" --check-config
bash "$signer" --check-config
assert_no_sign_attempt

mv -- "$raw_apk" "$work/stashed-raw.apk"
expect_failure 'exactly one Gradle release APK' bash "$signer" --sign "$apk_dir" "$signed_apk"
mv -- "$work/stashed-raw.apk" "$raw_apk"
cp -- "$raw_apk" "$apk_dir/arm64/release/second-release.apk"
expect_failure 'exactly one Gradle release APK' bash "$signer" --sign "$apk_dir" "$signed_apk"
rm -- "$apk_dir/arm64/release/second-release.apk"
expect_failure 'release APK package ID is not dev.anirev.desktop' env MOCK_PACKAGE='dev.anirev.unexpected' bash "$signer" --sign "$apk_dir" "$signed_apk"
expect_failure 'only arm64-v8a native code' env MOCK_ABIS="'x86_64'" bash "$signer" --sign "$apk_dir" "$signed_apk"
expect_failure 'only arm64-v8a native code' env MOCK_ABIS="'arm64-v8a' 'x86_64'" bash "$signer" --sign "$apk_dir" "$signed_apk"
assert_no_sign_attempt
expect_failure 'could not sign release APK' env MOCK_BAD_KEY_PASSWORD=1 bash "$signer" --sign "$apk_dir" "$signed_apk"
expect_failure 'failed signature verification' env MOCK_BAD_APK_SIGNATURE=1 bash "$signer" --sign "$apk_dir" "$signed_apk"
expect_failure 'exactly one signer matching' env MOCK_SIGNER_PIN="$other_pin" bash "$signer" --sign "$apk_dir" "$signed_apk"
expect_failure 'exactly one signer matching' env MOCK_SECOND_SIGNER=1 bash "$signer" --sign "$apk_dir" "$signed_apk"
bash "$signer" --sign "$apk_dir" "$signed_apk"
cmp -- "$raw_apk" "$signed_apk"
printf '%s\n' 'Android signing gate tests passed.'
