# AniRev Android unsigned build input

This is a non-release GitHub Actions lane for the reviewed website-icon Android candidate. It never signs, installs or publishes an APK and does not receive Android or desktop signing secrets. The Android package remains `dev.anirev.desktop`, version `0.4.7` (version code `4007`), ARM64 only.

In Actions, choose **Release AniRev Clients → Run workflow → build/native-website-icon-unsigned**. Check the source commit against the approved commit before starting. Do not select a tag, the default branch, or the normal icon branch for this lane. Only the unsigned job should run. It uploads one temporary **android-arm64-unsigned-<commit>** artifact retained for one day. This repository is public; signed-in GitHub readers may download the unsigned artifact during that time. Never include a key, certificate credentials, or private app data in this run. Compare the SHA-256 printed in the job summary before local signing; the unsigned file is not installable.

On an already configured build computer, the equivalent unsigned recipe is Tauri CLI 2.13.1 (Node 22), JDK 17, Android SDK 37.0 / Build Tools 37.0.0, NDK 27.2.12479018 and Rust target aarch64-linux-android. Run the existing Tauri Android initialization, run `node scripts/generate-icons.mjs --android` from `apps/desktop`, then build with `npx --yes @tauri-apps/cli@2.13.1 android build --apk --target aarch64 --split-per-abi`. The unmodified Gradle APK must pass the staging verifier before being handed to the key owner. The release key and its passwords stay on the signing computer.

These settings pin the expected package, version and ABI, but do not claim a bit-for-bit reproducible build.

