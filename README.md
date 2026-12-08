# VoboDesk Core Builder

Public, zero-secret build template and deterministic patcher for **VoboDesk Core** (`VoboDeskCore`), the embedded remote-desktop core packaged with VoboDesk.

## License & Upstream Attribution

- **License:** [GNU Affero General Public License v3.0 (AGPL-3.0)](https://www.gnu.org/licenses/agpl-3.0.html)
- **Upstream Project:** [RustDesk](https://github.com/rustdesk/rustdesk)
- **Pinned Upstream Version:** `1.5.4` (commit `244a2dc3e66453747902824b618f5a73dfd17d80`, `libs/hbb_common` `4aa4ed26519b15ede45ca3fa5b955c687b4cd3ae`), recorded in [`upstream.json`](./upstream.json).

In accordance with AGPL-3.0, this repository publishes the exact source-level modifications applied to the pinned upstream release and reproduces all build workflows transparently via GitHub Actions.

## Zero-Secret Design

This repository contains **zero private infrastructure configuration**, **zero server domains or IP addresses**, **zero public/private keys**, and **zero account credentials**.

Default public rendezvous server constants are cleared during patching (`RENDEZVOUS_SERVERS = &[""]`, `RS_PUB_KEY = ""`). At runtime, the host VoboDesk desktop application writes isolated local configuration (`VoboDeskCore2.toml`) dynamically.

## Summary of Modifications (`scripts/apply-whitelabel.mjs`)

1. **Identity & Configuration Isolation**
   - `APP_NAME` → `"VoboDeskCore"`, display name `VoboDesk Core`
   - macOS Bundle ID → `top.7niao.vobodesk.core` (`VoboDeskCore.app`)
   - Windows executable → `vobodesk-core.exe`
   - Isolated config directories (never collides with upstream user config):
     - macOS: `~/Library/Preferences/top.7niao.VoboDeskCore/VoboDeskCore2.toml`
     - Windows: `%APPDATA%\VoboDeskCore\config\VoboDeskCore2.toml`
2. **Branding, Icons & Dialog Copy**
   - Replaces macOS `.icns`, Windows `.ico`, and PNG app/tray icons from [`assets/`](./assets/)
   - Updates Chinese and English translations and UI dialogs (`"Verify VoboDesk access password"` / `"验证 VoboDesk 访问密码"`, de-branded incoming request window)
   - Disables external upstream website/update links
3. **Environment-Variable Credential Passing**
   - `--connect <peerId>`: reads `VOBODESK_CONNECT_PASSWORD` if set, immediately calls `std::env::remove_var("VOBODESK_CONNECT_PASSWORD")`, and passes the credential in-memory without exposing passwords in process argv
   - `--password` (and `--set-password-from-env`): reads `VOBODESK_SET_PASSWORD` if set, immediately calls `std::env::remove_var("VOBODESK_SET_PASSWORD")`, applies the permanent password via local user `--server` IPC (or directly to local isolated config when no daemon is running), and exits non-zero on failure

## Local Usage

```bash
# Clone pinned upstream RustDesk release
git clone --depth 1 --branch 1.5.4 --recurse-submodules https://github.com/rustdesk/rustdesk.git /tmp/rustdesk-src

# Apply deterministic white-label patches (idempotent; fails loudly on anchor drift)
node scripts/apply-whitelabel.mjs --src /tmp/rustdesk-src
```

## CI Build & Release Artifacts

[`.github/workflows/build-vobodesk-core.yml`](./.github/workflows/build-vobodesk-core.yml) builds both target platforms via GitHub Actions:

- `macos-26` (`arm64`) → `VoboDeskCore-macos-arm64.tar.gz` (containing `VoboDeskCore.app/Contents/MacOS/VoboDeskCore`)
- `windows-2022` (`x64`) → `VoboDeskCore-windows-x64.zip` (containing `vobodesk-core.exe`, runtime DLLs, and `data/`)
- Release aggregation → generates `core-manifest.json` with SHA-256 digests and publishes all artifacts to a GitHub Release.
