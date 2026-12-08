#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DEFAULT_ASSETS_DIR = resolve(__dirname, '..', 'assets')

const WHITELABEL_APP_NAME = 'VoboDeskCore'
const WHITELABEL_DISPLAY_NAME = 'VoboDesk Core'
const WHITELABEL_ORG = 'top.7niao'
const WHITELABEL_BUNDLE_ID = 'top.7niao.vobodesk.core'
const WHITELABEL_URI_SCHEME = 'vobodeskcore'
const WHITELABEL_WIN_EXE = 'vobodesk-core.exe'
const WHITELABEL_WIN_BINARY_NAME = 'vobodesk-core'

function assertFileExists(filePath, label) {
  let isFile = false
  try {
    isFile = statSync(filePath).isFile()
  } catch {
    isFile = false
  }
  if (!isFile) {
    throw new Error(`Missing required ${label}: ${filePath}`)
  }
}

function readUtf8Normalized(filePath, relPath) {
  assertFileExists(filePath, `upstream source file (${relPath})`)
  const raw = readFileSync(filePath, 'utf8')
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  return {
    raw,
    eol,
    normalized: eol === '\r\n' ? raw.replace(/\r\n/g, '\n') : raw,
  }
}

function writeUtf8WithEol(filePath, content, eol) {
  const out = eol === '\r\n' ? content.replace(/\n/g, '\r\n') : content
  writeFileSync(filePath, out, 'utf8')
}

function applyTransforms(srcDir, relPath, transforms, modifiedFiles) {
  const fullPath = join(srcDir, relPath)
  const { raw, eol, normalized } = readUtf8Normalized(fullPath, relPath)
  let current = normalized

  for (const step of transforms) {
    if (step.isPatched(current)) {
      continue
    }
    const applied = step.apply(current)
    if (applied !== null) {
      if (!step.isPatched(applied)) {
        throw new Error(`Post-patch check failed in ${relPath} (${step.name})`)
      }
      current = applied
      continue
    }
    throw new Error(
      `Anchor mismatch in ${relPath} (${step.name}): neither unpatched anchor nor patched state matched`,
    )
  }

  const output = eol === '\r\n' ? current.replace(/\n/g, '\r\n') : current
  if (output !== raw) {
    writeUtf8WithEol(fullPath, current, eol)
    modifiedFiles.push(relPath)
  }
}

function exactReplaceTransform(name, from, to) {
  return {
    name,
    isPatched: (content) => content.includes(to) && !content.includes(from),
    apply: (content) => (content.includes(from) ? content.split(from).join(to) : null),
  }
}

function regexReplaceTransform(name, pattern, replacement, isPatched) {
  return {
    name,
    isPatched,
    apply: (content) => {
      const re = new RegExp(pattern.source, pattern.flags)
      if (!re.test(content)) {
        return null
      }
      const next = content.replace(new RegExp(pattern.source, pattern.flags), replacement)
      return next
    },
  }
}

function replaceRustDeskInTranslationValues(content) {
  return content.replace(
    /(\(\s*"(?:\\.|[^"\\])*"\s*,\s*")((?:\\.|[^"\\])*)("\s*\))/g,
    (_full, prefix, value, suffix) => {
      const nextValue = value
        .replace(/https:\/\/rustdesk\.com[^\s"\\]*/g, '')
        .replace(/RustDesk/g, 'VoboDesk')
      return `${prefix}${nextValue}${suffix}`
    },
  )
}

function hasAnyRustDeskTranslationValue(content) {
  const matches = content.matchAll(/\(\s*"(?:\\.|[^"\\])*"\s*,\s*"((?:\\.|[^"\\])*)"\s*\)/g)
  for (const m of matches) {
    if (m[1].includes('RustDesk') || m[1].includes('rustdesk.com')) {
      return true
    }
  }
  return false
}

function copyAssetIfChanged(srcAsset, destPath, relDest, modifiedFiles) {
  assertFileExists(srcAsset, 'whitelabel icon asset')
  const srcBytes = readFileSync(srcAsset)
  mkdirSync(dirname(destPath), { recursive: true })
  if (existsSync(destPath)) {
    const destBytes = readFileSync(destPath)
    if (srcBytes.equals(destBytes)) {
      return
    }
  }
  copyFileSync(srcAsset, destPath)
  modifiedFiles.push(relDest)
}

const PASSWORD_PATCH_ANCHOR = `        } else if args[0] == "--password" {
            if is_cli_setting_change_disabled() {
                println!("Settings are disabled!");
                return None;
            }
            if config::Config::is_disable_change_permanent_password() {
                println!("Changing permanent password is disabled!");
                return None;
            }
            if args.len() == 2 {
                if crate::platform::is_installed() && is_root() {
                    if let Err(err) = crate::ipc::set_permanent_password(args[1].to_owned()) {
                        println!("{err}");
                    } else {
                        println!("Done!");
                    }
                } else {
                    println!("Installation and administrative privileges required!");
                }
            }
            return None;
        } else if args[0] == "--set-unlock-pin" {`

const PASSWORD_PATCH_REPLACEMENT = `        } else if args[0] == "--password" || args[0] == "--set-password-from-env" {
            let env_password = std::env::var("VOBODESK_SET_PASSWORD").ok();
            if env_password.is_some() {
                std::env::remove_var("VOBODESK_SET_PASSWORD");
            }
            if is_cli_setting_change_disabled() {
                return Some(CoreMainAction::ExitFailure(hbb_common::anyhow::anyhow!(
                    "Settings are disabled!"
                )));
            }
            if config::Config::is_disable_change_permanent_password() {
                return Some(CoreMainAction::ExitFailure(hbb_common::anyhow::anyhow!(
                    "Changing permanent password is disabled!"
                )));
            }
            if let Some(pwd) = env_password.filter(|v| !v.is_empty()) {
                match vobodesk_apply_permanent_password(pwd) {
                    Ok(()) => {
                        println!("Done!");
                        return None;
                    }
                    Err(err) => {
                        return Some(CoreMainAction::ExitFailure(err));
                    }
                }
            }
            if args[0] == "--set-password-from-env" {
                return Some(CoreMainAction::ExitFailure(hbb_common::anyhow::anyhow!(
                    "VOBODESK_SET_PASSWORD is not set or empty"
                )));
            }
            if args.len() == 2 {
                if crate::platform::is_installed() && is_root() {
                    if let Err(err) = crate::ipc::set_permanent_password(args[1].to_owned()) {
                        println!("{err}");
                    } else {
                        println!("Done!");
                    }
                } else {
                    println!("Installation and administrative privileges required!");
                }
                return None;
            }
            return Some(CoreMainAction::ExitFailure(hbb_common::anyhow::anyhow!(
                "VOBODESK_SET_PASSWORD is required when invoking --password without argument"
            )));
        } else if args[0] == "--set-unlock-pin" {`

const CONNECT_FN_ANCHOR = `#[cfg(feature = "flutter")]
fn core_main_invoke_new_connection(mut args: std::env::Args) -> Option<Vec<String>> {
    let mut authority = None;
    let mut id = None;
    let mut param_array = vec![];
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--connect" | "--play" | "--file-transfer" | "--view-camera" | "--port-forward"
            | "--terminal" | "--terminal-admin" | "--rdp" => {
                authority = Some((&arg.to_string()[2..]).to_owned());
                id = args.next();
            }
            "--password" => {
                if let Some(password) = args.next() {
                    param_array.push(format!("password={password}"));
                }
            }
            "--relay" => {
                param_array.push(format!("relay=true"));
            }
            "--request-approval" => {
                param_array.push("request-approval=true".to_owned());
            }
            // inner
            "--switch_uuid" => {
                if let Some(switch_uuid) = args.next() {
                    param_array.push(format!("switch_uuid={switch_uuid}"));
                }
            }
            _ => {}
        }
    }
    let mut uni_links = Default::default();
    if let Some(authority) = authority {
        if let Some(mut id) = id {
            let app_name = crate::get_app_name();
            let ext = format!(".{}", app_name.to_lowercase());
            if id.ends_with(&ext) {
                id = id.replace(&ext, "");
            }
            let params = param_array.join("&");
            let params_flag = if params.is_empty() { "" } else { "?" };
            uni_links = format!(
                "{}{}/{}{}{}",
                crate::get_uri_prefix(),
                authority,
                id,
                params_flag,
                params
            );
        }
    }
    if uni_links.is_empty() {
        return None;
    }

    #[cfg(target_os = "linux")]
    return try_send_by_dbus(uni_links);

    #[cfg(windows)]
    {
        use winapi::um::winuser::WM_USER;
        let res = crate::platform::send_message_to_hnwd(
            &crate::platform::FLUTTER_RUNNER_WIN32_WINDOW_CLASS,
            &crate::get_app_name(),
            (WM_USER + 2) as _, // referred from unilinks desktop pub
            uni_links.as_str(),
            false,
        );
        return if res { None } else { Some(Vec::new()) };
    }
    #[cfg(target_os = "macos")]
    {
        return if let Err(_) = crate::ipc::send_url_scheme(uni_links) {
            Some(Vec::new())
        } else {
            None
        };
    }
}`

const CONNECT_FN_ANCHOR_NO_COMMENT = CONNECT_FN_ANCHOR.replace('            // inner\n', '')

const CONNECT_FN_REPLACEMENT = `static VOBODESK_CONNECT_PASSWORD_SLOT: std::sync::Mutex<Option<String>> =
    std::sync::Mutex::new(None);

pub fn take_vobodesk_connect_password() -> Option<String> {
    VOBODESK_CONNECT_PASSWORD_SLOT
        .lock()
        .ok()
        .and_then(|mut slot| slot.take())
        .filter(|value| !value.is_empty())
}

fn vobodesk_percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn vobodesk_apply_permanent_password(password: String) -> hbb_common::ResultType<()> {
    match crate::ipc::set_permanent_password(password.clone()) {
        Ok(()) => Ok(()),
        Err(ipc_err) => {
            if ipc_err.to_string().contains("rejected by daemon") {
                return Err(ipc_err);
            }
            if crate::check_process("--server", false) {
                for _ in 0..4 {
                    std::thread::sleep(std::time::Duration::from_millis(120));
                    match crate::ipc::set_permanent_password(password.clone()) {
                        Ok(()) => return Ok(()),
                        Err(retry_err) if retry_err.to_string().contains("rejected by daemon") => {
                            return Err(retry_err);
                        }
                        Err(_) => {}
                    }
                }
                return Err(ipc_err);
            }
            if crate::trusted_devices::config::set_password(&password)? {
                Ok(())
            } else {
                Err(hbb_common::anyhow::anyhow!(
                    "Failed to persist permanent password locally"
                ))
            }
        }
    }
}

#[cfg(feature = "flutter")]
fn core_main_invoke_new_connection(mut args: std::env::Args) -> Option<Vec<String>> {
    let raw_connect_password = std::env::var("VOBODESK_CONNECT_PASSWORD").ok();
    if raw_connect_password.is_some() {
        std::env::remove_var("VOBODESK_CONNECT_PASSWORD");
    }
    let env_connect_password = raw_connect_password.filter(|v| !v.is_empty());
    let mut authority = None;
    let mut id = None;
    let mut param_array = vec![];
    let mut has_cli_password = false;
    let mut request_approval = false;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--connect" | "--play" | "--file-transfer" | "--view-camera" | "--port-forward"
            | "--terminal" | "--terminal-admin" | "--rdp" => {
                authority = Some((&arg.to_string()[2..]).to_owned());
                id = args.next();
            }
            "--password" => {
                if let Some(password) = args.next() {
                    has_cli_password = true;
                    param_array.push(format!("password={}", vobodesk_percent_encode(&password)));
                }
            }
            "--relay" => {
                param_array.push(format!("relay=true"));
            }
            "--request-approval" => {
                request_approval = true;
                param_array.push("request-approval=true".to_owned());
            }
            // inner
            "--switch_uuid" => {
                if let Some(switch_uuid) = args.next() {
                    param_array.push(format!("switch_uuid={switch_uuid}"));
                }
            }
            _ => {}
        }
    }
    let mut launch_args: Vec<String> = Vec::new();
    if !has_cli_password && !request_approval {
        if let Some(pwd) = env_connect_password {
            param_array.push(format!("password={}", vobodesk_percent_encode(&pwd)));
            if let Ok(mut slot) = VOBODESK_CONNECT_PASSWORD_SLOT.lock() {
                *slot = Some(pwd.clone());
            }
            launch_args.push("--password".to_owned());
            launch_args.push(pwd);
        }
    }
    let mut uni_links = Default::default();
    if let Some(authority) = authority {
        if let Some(mut id) = id {
            let app_name = crate::get_app_name();
            let ext = format!(".{}", app_name.to_lowercase());
            if id.ends_with(&ext) {
                id = id.replace(&ext, "");
            }
            let params = param_array.join("&");
            let params_flag = if params.is_empty() { "" } else { "?" };
            uni_links = format!(
                "{}{}/{}{}{}",
                crate::get_uri_prefix(),
                authority,
                id,
                params_flag,
                params
            );
        }
    }
    if uni_links.is_empty() {
        let _ = take_vobodesk_connect_password();
        return None;
    }

    #[cfg(target_os = "linux")]
    {
        let res = try_send_by_dbus(uni_links);
        if res.is_none() {
            let _ = take_vobodesk_connect_password();
            return None;
        }
        return Some(launch_args);
    }

    #[cfg(windows)]
    {
        use winapi::um::winuser::WM_USER;
        let res = crate::platform::send_message_to_hnwd(
            &crate::platform::FLUTTER_RUNNER_WIN32_WINDOW_CLASS,
            &crate::get_app_name(),
            (WM_USER + 2) as _, // referred from unilinks desktop pub
            uni_links.as_str(),
            false,
        );
        if res {
            let _ = take_vobodesk_connect_password();
            return None;
        }
        let _ = take_vobodesk_connect_password();
        return Some(launch_args);
    }
    #[cfg(target_os = "macos")]
    {
        return if let Err(_) = crate::ipc::send_url_scheme(uni_links) {
            Some(launch_args)
        } else {
            let _ = take_vobodesk_connect_password();
            None
        };
    }
}`

function verifyPostPatchAssertions(srcDir) {
  const configRs = readUtf8Normalized(join(srcDir, 'libs/hbb_common/src/config.rs'), 'libs/hbb_common/src/config.rs').normalized
  if (!configRs.includes('RwLock::new("top.7niao".to_owned())')) {
    throw new Error('Assertion failed: ORG was not set to top.7niao in config.rs')
  }
  if (!configRs.includes('RwLock::new("VoboDeskCore".to_owned())')) {
    throw new Error('Assertion failed: APP_NAME was not set to VoboDeskCore in config.rs')
  }
  if (configRs.includes('com.carriez') || configRs.includes('rs-ny.rustdesk.com')) {
    throw new Error('Assertion failed: upstream domain/org remnants still present in config.rs')
  }
  if (!configRs.includes('pub const RS_PUB_KEY: &str = "";')) {
    throw new Error('Assertion failed: RS_PUB_KEY must be cleared in config.rs')
  }
  const prodServerMatch = /PROD_RENDEZVOUS_SERVER:\s*RwLock<String>\s*=\s*RwLock::new\("([^"]*)"/.exec(configRs)
  if (prodServerMatch && prodServerMatch[1] !== '') {
    throw new Error('Assertion failed: PROD_RENDEZVOUS_SERVER must remain empty in zero-secret build')
  }

  const pbxproj = readUtf8Normalized(
    join(srcDir, 'flutter/macos/Runner.xcodeproj/project.pbxproj'),
    'flutter/macos/Runner.xcodeproj/project.pbxproj',
  ).normalized
  if (!pbxproj.includes(`PRODUCT_BUNDLE_IDENTIFIER = ${WHITELABEL_BUNDLE_ID};`)) {
    throw new Error('Assertion failed: macOS bundle identifier missing in project.pbxproj')
  }
  if (pbxproj.includes('com.carriez')) {
    throw new Error('Assertion failed: upstream bundle identifier still present in project.pbxproj')
  }
}

/**
 * Deterministically and idempotently applies VoboDeskCore white-label patches to an upstream RustDesk checkout.
 */
export async function applyWhitelabel(srcDir, options = {}) {
  if (!srcDir || typeof srcDir !== 'string') {
    throw new Error('srcDir must be a non-empty directory path')
  }
  const resolvedSrc = resolve(srcDir)
  const resolvedAssets = resolve(options.assetsDir || DEFAULT_ASSETS_DIR)
  const modifiedFiles = []

  // 1. Identity, isolated config dirs, cleared default relay/public-key constants
  applyTransforms(
    resolvedSrc,
    'libs/hbb_common/src/config.rs',
    [
      exactReplaceTransform(
        'ORG',
        'pub static ref ORG: RwLock<String> = RwLock::new("com.carriez".to_owned());',
        `pub static ref ORG: RwLock<String> = RwLock::new("${WHITELABEL_ORG}".to_owned());`,
      ),
      exactReplaceTransform(
        'APP_NAME',
        'pub static ref APP_NAME: RwLock<String> = RwLock::new("RustDesk".to_owned());',
        `pub static ref APP_NAME: RwLock<String> = RwLock::new("${WHITELABEL_APP_NAME}".to_owned());`,
      ),
      exactReplaceTransform(
        'LINK_DOCS_HOME',
        'pub const LINK_DOCS_HOME: &str = "https://rustdesk.com/docs/en/";',
        'pub const LINK_DOCS_HOME: &str = "";',
      ),
      exactReplaceTransform(
        'LINK_DOCS_X11_REQUIRED',
        'pub const LINK_DOCS_X11_REQUIRED: &str = "https://rustdesk.com/docs/en/manual/linux/#x11-required";',
        'pub const LINK_DOCS_X11_REQUIRED: &str = "";',
      ),
      exactReplaceTransform(
        'RENDEZVOUS_SERVERS',
        'pub const RENDEZVOUS_SERVERS: &[&str] = &["rs-ny.rustdesk.com"];',
        'pub const RENDEZVOUS_SERVERS: &[&str] = &[""];',
      ),
      regexReplaceTransform(
        'RS_PUB_KEY',
        /^pub const RS_PUB_KEY: &str = "[^"]+";$/m,
        'pub const RS_PUB_KEY: &str = "";',
        (c) => /^pub const RS_PUB_KEY: &str = "";$/m.test(c),
      ),
    ],
    modifiedFiles,
  )

  // 2. CLI env password patches (`--connect` VOBODESK_CONNECT_PASSWORD & `--password` VOBODESK_SET_PASSWORD)
  applyTransforms(
    resolvedSrc,
    'src/core_main.rs',
    [
      exactReplaceTransform(
        'password-env-injection',
        PASSWORD_PATCH_ANCHOR,
        PASSWORD_PATCH_REPLACEMENT,
      ),
      {
        name: 'connect-env-injection',
        isPatched: (c) =>
          c.includes('VOBODESK_CONNECT_PASSWORD_SLOT') &&
          c.includes('std::env::remove_var("VOBODESK_CONNECT_PASSWORD")') &&
          c.includes('vobodesk_apply_permanent_password') &&
          c.includes('let _ = take_vobodesk_connect_password();\n        return Some(launch_args);'),
        apply: (c) => {
          if (c.includes(CONNECT_FN_ANCHOR)) {
            return c.split(CONNECT_FN_ANCHOR).join(CONNECT_FN_REPLACEMENT)
          }
          if (c.includes(CONNECT_FN_ANCHOR_NO_COMMENT)) {
            return c.split(CONNECT_FN_ANCHOR_NO_COMMENT).join(CONNECT_FN_REPLACEMENT)
          }
          return null
        },
      },
    ],
    modifiedFiles,
  )

  // 3. Windows non-zero exit propagation on CoreMainAction::ExitFailure
  applyTransforms(
    resolvedSrc,
    'src/flutter.rs',
    [
      {
        name: 'windows-exit-failure-nonzero',
        isPatched: (c) =>
          c.includes('Some(crate::core_main::CoreMainAction::ExitFailure(err)) => {\n                log::error!("Command failed: {err}");\n                eprintln!("Command failed: {err}");\n                std::process::exit(1);'),
        apply: (c) => {
          const anchor =
            '            Some(crate::core_main::CoreMainAction::ExitFailure(err)) => {\n                log::error!("Command failed: {err}");\n            }'
          const replacement =
            '            Some(crate::core_main::CoreMainAction::ExitFailure(err)) => {\n                log::error!("Command failed: {err}");\n                eprintln!("Command failed: {err}");\n                std::process::exit(1);\n            }'
          if (c.includes(anchor)) {
            return c.replace(anchor, replacement)
          }
          return null
        },
      },
    ],
    modifiedFiles,
  )

  // 4. FFI one-time connect password slot bridge for macOS Flutter launch
  applyTransforms(
    resolvedSrc,
    'src/flutter_ffi.rs',
    [
      exactReplaceTransform(
        'main_get_env-vobodesk-connect-password',
        `pub fn main_get_env(key: String) -> SyncReturn<String> {\n    SyncReturn(std::env::var(key).unwrap_or_default())\n}`,
        `pub fn main_get_env(key: String) -> SyncReturn<String> {\n    if key == "VOBODESK_CONNECT_PASSWORD" {\n        return SyncReturn(crate::core_main::take_vobodesk_connect_password().unwrap_or_default());\n    }\n    SyncReturn(std::env::var(key).unwrap_or_default())\n}`,
      ),
    ],
    modifiedFiles,
  )

  // 5. Dart URI launcher & remove powered_by_me link
  applyTransforms(
    resolvedSrc,
    'flutter/lib/common.dart',
    [
      exactReplaceTransform(
        'handleUriLink-env-connect-password',
        `  if (loginMethod == 'request-approval') {\n    password = null;\n  }\n  if (type != null && id != null) {`,
        `  if (loginMethod == 'request-approval') {\n    password = null;\n  } else if (password == null && type != null && id != null) {\n    try {\n      final envPassword = bind.mainGetEnv(key: 'VOBODESK_CONNECT_PASSWORD');\n      if (envPassword.isNotEmpty) {\n        password = envPassword;\n      }\n    } catch (_) {}\n  }\n  if (type != null && id != null) {`,
      ),
      {
        name: 'disable-loadPowered',
        isPatched: (c) =>
          c.includes('Widget loadPowered(BuildContext context) {\n  return const SizedBox.shrink();\n}') &&
          !c.includes("launchUrl(Uri.parse('https://rustdesk.com'))"),
        apply: (c) => {
          const re = /Widget loadPowered\(BuildContext context\) \{[\s\S]*?\n\}\n/
          if (!re.test(c)) {
            return null
          }
          return c.replace(
            re,
            'Widget loadPowered(BuildContext context) {\n  return const SizedBox.shrink();\n}\n',
          )
        },
      },
    ],
    modifiedFiles,
  )

  // 6. Chinese & English i18n de-branding
  applyTransforms(
    resolvedSrc,
    'src/lang/cn.rs',
    [
      exactReplaceTransform(
        'cn-verify-password',
        '("verify_rustdesk_password_tip", "验证 RustDesk 密码")',
        '("verify_rustdesk_password_tip", "验证 VoboDesk 访问密码")',
      ),
      exactReplaceTransform(
        'cn-about',
        '("About RustDesk", "关于 RustDesk")',
        '("About RustDesk", "关于 VoboDesk Core")',
      ),
      exactReplaceTransform(
        'cn-request-access',
        '("Request access to your device", "请求访问你的设备")',
        '("Request access to your device", "远程协助请求")',
      ),
      exactReplaceTransform(
        'cn-accept',
        '("Accept", "接受")',
        '("Accept", "允许")',
      ),
      {
        name: 'cn-remaining-values',
        isPatched: (c) => !hasAnyRustDeskTranslationValue(c),
        apply: (c) => {
          const next = replaceRustDeskInTranslationValues(c)
          return next !== c ? next : null
        },
      },
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'src/lang/en.rs',
    [
      exactReplaceTransform(
        'en-verify-password',
        '("verify_rustdesk_password_tip", "Verify RustDesk password")',
        '("verify_rustdesk_password_tip", "Verify VoboDesk access password")',
      ),
      {
        name: 'en-extra-whitelabel-overrides',
        isPatched: (c) =>
          c.includes('("About RustDesk", "About VoboDesk Core")') &&
          c.includes('("Request access to your device", "Remote assistance request")'),
        apply: (c) => {
          const anchor = '("powered_by_me", "Powered by RustDesk"),'
          if (!c.includes(anchor)) {
            return null
          }
          const extra = [
            '("powered_by_me", "Powered by VoboDesk"),',
            '        ("About RustDesk", "About VoboDesk Core"),',
            '        ("Show RustDesk", "Show VoboDesk"),',
            '        ("Keep RustDesk background service", "Keep VoboDesk background service"),',
            '        ("RustDesk storage", "VoboDesk storage"),',
            '        ("Request access to your device", "Remote assistance request"),',
          ].join('\n')
          return c.replace(anchor, extra)
        },
      },
      {
        name: 'en-remaining-values',
        isPatched: (c) => !hasAnyRustDeskTranslationValue(c),
        apply: (c) => {
          const next = replaceRustDeskInTranslationValues(c)
          return next !== c ? next : null
        },
      },
    ],
    modifiedFiles,
  )

  // 7. Flutter desktop UI & incoming CM window de-branding
  applyTransforms(
    resolvedSrc,
    'flutter/lib/desktop/pages/server_page.dart',
    [
      exactReplaceTransform(
        'cm-reject-button-label',
        "                onClick: handleDisconnect,\n                text: 'Cancel',",
        "                onClick: handleDisconnect,\n                text: 'Dismiss',",
      ),
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'flutter/lib/desktop/widgets/tabbar_widget.dart',
    [
      exactReplaceTransform(
        'tabbar-title',
        '                            child: const Text(\n                              "RustDesk",',
        `                            child: const Text(\n                              "${WHITELABEL_DISPLAY_NAME}",`,
      ),
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'flutter/lib/desktop/pages/desktop_setting_page.dart',
    [
      {
        name: 'settings-about-debrand',
        isPatched: (c) =>
          c.includes('VoboDesk Core · $license') &&
          !c.includes('https://rustdesk.com') &&
          !c.includes('Purslane Tech'),
        apply: (c) => {
          const linkStyleAnchor = '      const linkStyle = TextStyle(decoration: TextDecoration.underline);\n'
          const blockRe =
            /              InkWell\([\s\S]*?'https:\/\/rustdesk\.com\/privacy\.html'[\s\S]*?Purslane Tech[\s\S]*?\n              \)\.marginSymmetric\(vertical: 4\.0\)/
          if (!blockRe.test(c)) {
            return null
          }
          let next = c.replace(linkStyleAnchor, '')
          next = next.replace(
            blockRe,
            "              SelectionArea(\n                  child: Text('VoboDesk Core · $license')\n                      .marginSymmetric(vertical: 4.0))",
          )
          return next
        },
      },
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'flutter/lib/desktop/pages/desktop_home_page.dart',
    [
      {
        name: 'home-disable-upstream-update-card-and-links',
        isPatched: (c) =>
          !c.includes('https://rustdesk.com') &&
          !c.includes('github.com/rustdesk/rustdesk'),
        apply: (c) => {
          const anchor =
            "    if (!bind.isCustomClient() &&\n        updateUrl.isNotEmpty &&\n        !isCardClosed &&\n        bind.mainUriPrefixSync().contains('rustdesk')) {"
          if (!c.includes(anchor)) {
            return null
          }
          return c
            .replace(anchor, '    if (false && !bind.isCustomClient() && updateUrl.isNotEmpty && !isCardClosed) {')
            .replace(/https:\/\/rustdesk\.com\/download/g, '')
            .replace(/https:\/\/rustdesk\.com\/docs\/[^\s'"]+/g, '')
            .replace(/https:\/\/github\.com\/rustdesk\/rustdesk\/releases\/tag\/\$\{bind\.mainGetNewVersion\(\)\}/g, '')
        },
      },
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'flutter/lib/desktop/pages/install_page.dart',
    [
      {
        name: 'install-page-remove-upstream-privacy-url',
        isPatched: (c) => !c.includes('https://rustdesk.com/privacy.html'),
        apply: (c) => {
          if (!c.includes('https://rustdesk.com/privacy.html')) {
            return null
          }
          return c
            .replace(/onTap: \(\) => launchUrlString\(\s*'https:\/\/rustdesk\.com\/privacy\.html'\),/g, 'onTap: () {},')
            .replace(/message: 'https:\/\/rustdesk\.com\/privacy\.html',/g, "message: '',")
        },
      },
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'flutter/lib/desktop/pages/connection_page.dart',
    [
      {
        name: 'connection-page-remove-pricing-url',
        isPatched: (c) => !c.includes('https://rustdesk.com/pricing'),
        apply: (c) => {
          const re = /void onUsePublicServerGuide\(\) \{[\s\S]*?\n  \}/
          if (!re.test(c)) {
            return null
          }
          return c.replace(re, 'void onUsePublicServerGuide() {}')
        },
      },
    ],
    modifiedFiles,
  )

  // 8. macOS & Windows bundle identifiers, names, and platform helpers
  applyTransforms(
    resolvedSrc,
    'flutter/macos/Runner/Configs/AppInfo.xcconfig',
    [
      exactReplaceTransform(
        'macos-product-name',
        'PRODUCT_NAME = RustDesk',
        `PRODUCT_NAME = ${WHITELABEL_APP_NAME}`,
      ),
      exactReplaceTransform(
        'macos-bundle-id',
        'PRODUCT_BUNDLE_IDENTIFIER = com.carriez.flutterHbb',
        `PRODUCT_BUNDLE_IDENTIFIER = ${WHITELABEL_BUNDLE_ID}`,
      ),
      regexReplaceTransform(
        'macos-copyright',
        /^PRODUCT_COPYRIGHT = .*$/m,
        'PRODUCT_COPYRIGHT = Copyright © 2026 VoboDesk. All rights reserved.',
        (c) => /^PRODUCT_COPYRIGHT = Copyright © 2026 VoboDesk\. All rights reserved\.$/m.test(c),
      ),
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'flutter/macos/Runner.xcodeproj/project.pbxproj',
    [
      exactReplaceTransform(
        'pbxproj-bundle-id',
        'PRODUCT_BUNDLE_IDENTIFIER = com.carriez.rustdesk;',
        `PRODUCT_BUNDLE_IDENTIFIER = ${WHITELABEL_BUNDLE_ID};`,
      ),
      exactReplaceTransform(
        'pbxproj-app-name',
        'RustDesk.app',
        `${WHITELABEL_APP_NAME}.app`,
      ),
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'flutter/macos/Runner/Info.plist',
    [
      {
        name: 'info-plist-display-name',
        isPatched: (c) =>
          c.includes('<key>CFBundleDisplayName</key>') &&
          c.includes(`<string>${WHITELABEL_DISPLAY_NAME}</string>`),
        apply: (c) => {
          const anchor = '\t<key>CFBundleName</key>\n\t<string>$(PRODUCT_NAME)</string>'
          if (!c.includes(anchor)) {
            return null
          }
          return c.replace(
            anchor,
            `${anchor}\n\t<key>CFBundleDisplayName</key>\n\t<string>${WHITELABEL_DISPLAY_NAME}</string>`,
          )
        },
      },
      exactReplaceTransform(
        'info-plist-url-name',
        '<string>com.carriez.rustdesk</string>',
        `<string>${WHITELABEL_BUNDLE_ID}</string>`,
      ),
      exactReplaceTransform(
        'info-plist-url-scheme',
        '<string>rustdesk</string>',
        `<string>${WHITELABEL_URI_SCHEME}</string>`,
      ),
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'flutter/macos/Runner/Base.lproj/MainMenu.xib',
    [
      exactReplaceTransform(
        'mainmenu-custom-module',
        'customModule="RustDesk"',
        `customModule="${WHITELABEL_APP_NAME}"`,
      ),
      exactReplaceTransform(
        'mainmenu-app-name',
        'APP_NAME',
        WHITELABEL_DISPLAY_NAME,
      ),
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'src/manual_update.rs',
    [
      exactReplaceTransform(
        'manual-update-bundle-id',
        'const PUBLIC_MACOS_BUNDLE_ID: &str = "com.carriez.rustdesk";',
        `const PUBLIC_MACOS_BUNDLE_ID: &str = "${WHITELABEL_BUNDLE_ID}";`,
      ),
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'src/platform/macos.rs',
    [
      exactReplaceTransform(
        'macos-rs-bundle-id',
        '"com.carriez.rustdesk"',
        `"${WHITELABEL_BUNDLE_ID}"`,
      ),
      exactReplaceTransform(
        'macos-rs-launchd-prefix',
        'com.carriez.{}_',
        `${WHITELABEL_ORG}.{}_`,
      ),
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'flutter/windows/CMakeLists.txt',
    [
      exactReplaceTransform(
        'windows-cmake-project',
        'project(rustdesk LANGUAGES CXX)',
        'project(vobodesk_core LANGUAGES CXX)',
      ),
      exactReplaceTransform(
        'windows-binary-name',
        'set(BINARY_NAME "rustdesk")',
        `set(BINARY_NAME "${WHITELABEL_WIN_BINARY_NAME}")`,
      ),
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'flutter/windows/runner/Runner.rc',
    [
      exactReplaceTransform(
        'win-rc-company',
        '"CompanyName", "Purslane Tech Pte. Ltd."',
        '"CompanyName", "VoboDesk"',
      ),
      exactReplaceTransform(
        'win-rc-desc',
        '"FileDescription", "RustDesk Remote Desktop"',
        `"FileDescription", "${WHITELABEL_DISPLAY_NAME}"`,
      ),
      exactReplaceTransform(
        'win-rc-internal-name',
        '"InternalName", "rustdesk"',
        `"InternalName", "${WHITELABEL_WIN_BINARY_NAME}"`,
      ),
      exactReplaceTransform(
        'win-rc-copyright',
        '"LegalCopyright", "Copyright © 2026 Purslane Tech Pte. Ltd. All rights reserved."',
        '"LegalCopyright", "Copyright © 2026 VoboDesk. All rights reserved."',
      ),
      exactReplaceTransform(
        'win-rc-orig-filename',
        '"OriginalFilename", "rustdesk.exe"',
        `"OriginalFilename", "${WHITELABEL_WIN_EXE}"`,
      ),
      exactReplaceTransform(
        'win-rc-product-name',
        '"ProductName", "RustDesk"',
        `"ProductName", "${WHITELABEL_DISPLAY_NAME}"`,
      ),
    ],
    modifiedFiles,
  )

  applyTransforms(
    resolvedSrc,
    'build.py',
    [
      exactReplaceTransform(
        'build-py-macos-app-name',
        'RustDesk.app',
        `${WHITELABEL_APP_NAME}.app`,
      ),
    ],
    modifiedFiles,
  )

  // 9. Replace icons across macOS, Windows, and Flutter runtime assets
  const iconCopies = [
    ['icon.icns', 'flutter/macos/Runner/AppIcon.icns'],
    ['icon.ico', 'flutter/windows/runner/resources/app_icon.ico'],
    ['icon.ico', 'res/icon.ico'],
    ['icon.ico', 'res/tray-icon.ico'],
    ['icon.png', 'res/icon.png'],
    ['icon.png', 'res/mac-icon.png'],
    ['icon.png', 'flutter/assets/icon.png'],
    ['icon.png', 'flutter/assets/logo.png'],
    ['icon.png', 'flutter/assets/logo_light.png'],
    ['icon.png', 'flutter/assets/logo_dark.png'],
  ]

  for (const [assetName, relDest] of iconCopies) {
    copyAssetIfChanged(
      join(resolvedAssets, assetName),
      join(resolvedSrc, relDest),
      relDest,
      modifiedFiles,
    )
  }

  verifyPostPatchAssertions(resolvedSrc)

  return { modifiedFiles }
}

function parseCliArgs(argv) {
  const opts = { src: '', assets: '', help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      opts.help = true
    } else if (arg === '--src') {
      const next = argv[++i]
      if (!next || next.startsWith('--')) {
        throw new Error('--src requires a directory argument')
      }
      opts.src = next
    } else if (arg === '--assets') {
      const next = argv[++i]
      if (!next || next.startsWith('--')) {
        throw new Error('--assets requires a directory argument')
      }
      opts.assets = next
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return opts
}

function printUsage() {
  console.log('Usage: node scripts/apply-whitelabel.mjs --src <rustdesk-src-dir> [--assets <assets-dir>]')
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2))
  if (opts.help) {
    printUsage()
    return
  }
  if (!opts.src) {
    printUsage()
    console.error('Error: --src is required.')
    process.exit(1)
  }
  const result = await applyWhitelabel(opts.src, opts.assets ? { assetsDir: opts.assets } : undefined)
  console.log(
    `[apply-whitelabel] Completed cleanly (${result.modifiedFiles.length} file(s) updated).`,
  )
}

function isExecutedDirectly() {
  if (!process.argv[1]) {
    return false
  }
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err) {
      return false
    }
    throw err
  }
}

if (isExecutedDirectly()) {
  runCli().catch((err) => {
    console.error(`[apply-whitelabel] ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
}
