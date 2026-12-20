# Native release boundaries

- Development: use `npm run dev` from `apps/desktop`. Its explicit dev-only Tauri config grants only local development bridge permissions. Never pass that config to a release command.
- Release launcher can still open a compatible custom server, but only the exact official HTTPS origin has the production bridge. The packaged launcher has separate local-only health access and a restrictive CSP; remote pages require their own server headers.
- Companion requires the new website to send short-lived, header-mode tickets. Old on-disk companion settings are removed on startup. A new connection after a disconnect needs a new ticket from the authenticated WebView.
- Manual branch dispatch creates CI-only unsigned files. It does not publish or receive private signing material. Do not distribute unsigned artifacts.
- A tag push builds with a read-only token and no signing credentials. That run can sign only in the `native-release-signing` environment; restrict that environment to the reviewed release tags and authorized review in repository settings before approving a real release. Desktop signatures bind the app version and the release tag must match. A separate publish job alone gets release-write authority and consumes only the signed job's output.
- Existing direct-install Android users must keep the original signing identity for normal upgrades. If a deliberately new permanent Android signer is used, upgrade in place is unavailable; inform users before release. Never generate a fallback release signer.

## Dependency follow-up from the locked build

- [RUSTSEC-2026-0543](https://rustsec.org/advisories/RUSTSEC-2026-0543.html) is a maintenance advisory for transitive chrono; there is no patched chrono release for this notice. Track replacement in the dependent upstream crates.
- [RUSTSEC-2026-0293](https://rustsec.org/advisories/RUSTSEC-2026-0293.html) flags transitive ringbuf 0.4.8. The inspected librqbit-utp 0.7.0 integration constrains the ring buffer to bytes with no destructor; update to the upstream-compatible fixed line when it is available. Do not blanket-ignore the advisory or treat this as a clean native scan.
