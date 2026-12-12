// MingChat: short messages and screenshots between the Mac and the phone, from the menu bar.
//
// It relays through ntfy (ntfy.sh by default) on one private topic, the same one the `phone` command uses. Since
// v0.2 every message is end-to-end encrypted (seal.rs, format "mc1"): the relay carries only ciphertext, and the
// phone side is MingChat for the phone (phone/), paired with the key by link or QR code. Since v0.3 a plain-text
// message is refused: it isn't shown and doesn't notify. Plain-text ones already in the history (from before
// v0.2) still show, marked "not encrypted"; for those, the `computer` tag or the title "From Mac" says which side
// sent them.
//
// Rust owns the network and the history so the listener keeps running while the panel is hidden; the panel
// (src/App.tsx) only renders what it's sent and calls the commands below.

use std::{
    fs,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use base64::Engine;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Rect, WindowEvent,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::Notify;

mod hub;
mod seal;

/// The Four Ounces hub (kratner/fourounces-hub): while it runs, MingChat's own icon is hidden and the panel opens
/// under the hub's icon instead.
static HUB: Mutex<Option<Option<hub::Anchor>>> = Mutex::new(None);

fn hub_rect() -> Option<Rect> {
    let a = (*HUB.lock().unwrap())??;
    Some(Rect {
        position: tauri::Position::Physical(PhysicalPosition::new(a.x as i32, a.y as i32)),
        size: tauri::Size::Physical(tauri::PhysicalSize::new(a.w as u32, a.h as u32)),
    })
}

fn start_hub(app: &AppHandle) {
    let (a, b) = (app.clone(), app.clone());
    hub::start(
        "live.fourounces.mingchat",
        "MingChat",
        vec![("open", "Open MingChat    ⌃⌥M".into()), ("about", "About MingChat".into()), ("-", String::new()), ("quit", "Quit MingChat".into())],
        move |on| {
            *HUB.lock().unwrap() = if on { Some(None) } else { None };
            let h = a.clone();
            let _ = a.run_on_main_thread(move || {
                if let Some(t) = h.tray_by_id(TRAY) {
                    let _ = t.set_visible(!on);
                }
            });
        },
        move |cmd| {
            if let Some(anchor) = cmd.anchor {
                if let Some(slot) = HUB.lock().unwrap().as_mut() {
                    *slot = Some(anchor);
                }
            }
            match cmd.action.as_str() {
                "open" => toggle(&b, hub_rect()),
                "about" => about(&b, hub_rect()),
                "quit" => b.exit(0),
                _ => {}
            }
        },
    );
}

const PANEL: &str = "main";
const TRAY: &str = "mingchat";
const MAC_TAG: &str = "computer";
const MAC_TITLE: &str = "From Mac";
const MAX_HISTORY: usize = 500;
const HOTKEY: &str = "Ctrl+Alt+M";

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Attachment {
    pub name: String,
    pub mime: Option<String>,
    /// Local copy under the app's data folder (media/), shown through the asset protocol.
    pub file: Option<String>,
    /// ntfy's URL; ntfy.sh keeps attachments only a few hours, so the local copy is what lasts.
    pub url: Option<String>,
    /// The file at `url` is encrypted (mc1.bin); the local copy is the unlocked file.
    #[serde(default)]
    pub sealed: bool,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Msg {
    pub id: String,
    pub time: i64,
    pub out: bool,
    pub text: String,
    pub attachment: Option<Attachment>,
    /// Came as plain text, not encrypted (before v0.2, or a sender without the key).
    #[serde(default)]
    pub plain: bool,
    /// Encrypted, but not with our key (or changed on the way): there's nothing to show.
    #[serde(default)]
    pub locked: bool,
}

#[derive(Clone, Serialize, Deserialize)]
struct Config {
    server: String,
    topic: String,
    /// The mc1 key shared with the phone (seal.rs). Made on first run of v0.2.
    #[serde(default)]
    key: String,
}

#[derive(Default, Serialize, Deserialize)]
struct History {
    msgs: Vec<Msg>,
}

#[derive(Default)]
struct Inner {
    msgs: Vec<Msg>,
    unread: u32,
    connected: bool,
    hidden_at: Option<Instant>,
}

struct Chat {
    inner: Mutex<Inner>,
    config: Mutex<Config>,
    /// Wakes the listener so it reconnects with a new server or topic.
    reconnect: Arc<Notify>,
    client: reqwest::Client,
}

// ---------- ntfy messages ----------

#[derive(Deserialize, Debug)]
struct NtfyAttachment {
    // ntfy also sends name and type, but for an encrypted file those are mc1.bin; the real ones are in the envelope.
    url: Option<String>,
}

#[derive(Deserialize, Debug)]
struct NtfyMsg {
    id: String,
    time: i64,
    event: String,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    attachment: Option<NtfyAttachment>,
}

fn is_from_mac(m: &NtfyMsg) -> bool {
    m.tags.iter().any(|t| t == MAC_TAG) || m.title.as_deref() == Some(MAC_TITLE)
}

/// An ntfy message → the thread's message, unlocked with `key`. A plain-text message is refused (None): since
/// v0.3 everything MingChat and the `phone` command send is encrypted, so plain text is from something else.
fn decode(m: &NtfyMsg, key: &str) -> Option<Msg> {
    let raw = m.message.clone().unwrap_or_default();
    let mut msg = Msg { id: m.id.clone(), time: m.time, out: is_from_mac(m), text: String::new(), attachment: None, plain: false, locked: false };
    if seal::is_sealed(&raw) {
        match seal::open(key, &raw) {
            Ok(e) => {
                msg.out = e.is_from_computer();
                msg.text = e.text;
                msg.attachment = m.attachment.as_ref().map(|a| Attachment {
                    name: e.name.clone().unwrap_or_else(|| "file".into()),
                    mime: e.mime.clone(),
                    file: None,
                    url: a.url.clone(),
                    sealed: true,
                });
            }
            Err(_) => msg.locked = true,
        }
        return Some(msg);
    }
    None
}

/// A file type from the name, for the envelope (the phone shows pictures inline by it).
fn mime_of(name: &str) -> Option<String> {
    let ext = name.rsplit('.').next()?.to_ascii_lowercase();
    let m = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" => "image/heic",
        "pdf" => "application/pdf",
        "txt" | "md" => "text/plain",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        _ => return None,
    };
    Some(m.into())
}

pub fn first_link(text: &str) -> Option<String> {
    text.split_whitespace()
        .find(|w| w.starts_with("https://") || w.starts_with("http://"))
        .map(|w| w.trim_end_matches(|c: char| matches!(c, ')' | '>' | '"' | '\'' | ',' | '.')).to_string())
}

// ---------- files ----------

fn data_dir(app: &AppHandle) -> PathBuf {
    let dir = app.path().app_data_dir().expect("app data dir");
    let _ = fs::create_dir_all(dir.join("media"));
    dir
}

fn safe_name(name: &str) -> String {
    let n: String = name.chars().map(|c| if c.is_alphanumeric() || ".-_".contains(c) { c } else { '_' }).collect();
    if n.is_empty() { "file".into() } else { n }
}

fn media_path(app: &AppHandle, id: &str, name: &str) -> PathBuf {
    data_dir(app).join("media").join(format!("{id}-{}", safe_name(name)))
}

fn load_config(app: &AppHandle) -> Config {
    let path = data_dir(app).join("config.json");
    let mut c: Config = match fs::read_to_string(&path).map_err(|_| ()).and_then(|s| serde_json::from_str(&s).map_err(|_| ())) {
        Ok(c) => c,
        Err(()) => {
            // First run: share the `phone` command's topic if this Mac has one, else make a new private one.
            let home = std::env::var("HOME").unwrap_or_default();
            let topic = fs::read_to_string(format!("{home}/.config/phone/topic"))
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(new_topic);
            Config { server: "https://ntfy.sh".into(), topic, key: String::new() }
        }
    };
    if seal::key_problem(&c.key).is_some() {
        // First run of v0.2 (or a damaged key): a new key, so the phone needs pairing.
        c.key = seal::new_key();
        let _ = fs::write(&path, serde_json::to_string_pretty(&c).unwrap());
    }
    share_key_with_phone_command(&c);
    c
}

/// The `phone` command encrypts with the same key, kept in ~/.config/phone/key, when its topic is ours.
fn share_key_with_phone_command(c: &Config) {
    let Ok(home) = std::env::var("HOME") else { return };
    let dir = std::path::Path::new(&home).join(".config/phone");
    if fs::read_to_string(dir.join("topic")).map(|t| t.trim() == c.topic).unwrap_or(false) {
        let _ = write_private(&dir.join("key"), &format!("{}\n", c.key));
    }
}

/// Writes a file only this user can read (the key is a secret).
fn write_private(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    if fs::read_to_string(path).map(|s| s == text).unwrap_or(false) {
        return Ok(());
    }
    fs::write(path, text)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

/// A fresh private topic: "ming-" + 20 random letters and digits from the OS's random source (about 103 bits).
fn new_topic() -> String {
    const ABC: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
    let mut out = String::from("ming-");
    while out.len() < 25 {
        let mut buf = [0u8; 32];
        getrandom::fill(&mut buf).expect("the OS random source");
        // 252 = 7 × 36: drop bytes above it so every character is equally likely.
        for b in buf.into_iter().filter(|b| *b < 252) {
            if out.len() < 25 {
                out.push(ABC[(b % 36) as usize] as char);
            }
        }
    }
    out
}

/// Why a topic can't be used, or None. The topic is the only key (anyone who knows it can read and post), so
/// short or repetitive names are refused; anything someone else might also pick would share their channel.
fn topic_problem(topic: &str) -> Option<String> {
    if !topic.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Some("the topic can only use letters, digits, - and _".into());
    }
    if topic.len() < 16 {
        return Some("the topic needs 16 or more characters: anyone who guesses it can read your messages".into());
    }
    let distinct: std::collections::HashSet<char> = topic.to_ascii_lowercase().chars().collect();
    if distinct.len() < 8 {
        return Some("the topic is too easy to guess: use more different characters, or New random topic".into());
    }
    None
}

/// The `phone` command (~/.local/bin/phone) keeps its topic in ~/.config/phone/topic, and MingChat starts from it.
/// When the topic changes here, change it there too, so both keep reaching the phone. Only when that file exists
/// and still holds the old topic: a file pointing somewhere else on purpose is left alone. Returns whether it wrote.
fn follow_topic(path: &std::path::Path, old: &str, new: &str) -> std::io::Result<bool> {
    let Ok(current) = fs::read_to_string(path) else { return Ok(false) };
    if current.trim() != old || old == new {
        return Ok(false);
    }
    fs::write(path, format!("{new}\n"))?;
    Ok(true)
}

#[tauri::command]
fn random_topic() -> String {
    new_topic()
}

#[tauri::command]
fn random_key() -> String {
    seal::new_key()
}

/// The pairing link as a QR code (SVG), for the phone's camera.
#[tauri::command]
fn pair_qr(link: String) -> Result<String, String> {
    let code = qrcode::QrCode::with_error_correction_level(link.as_bytes(), qrcode::EcLevel::M).map_err(|e| e.to_string())?;
    Ok(code
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(200, 200)
        .dark_color(qrcode::render::svg::Color("#000000"))
        .light_color(qrcode::render::svg::Color("#ffffff"))
        .build())
}

fn load_history(app: &AppHandle) -> Vec<Msg> {
    fs::read_to_string(data_dir(app).join("history.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<History>(&s).ok())
        .map(|h| h.msgs)
        .unwrap_or_default()
}

fn save_history(app: &AppHandle, msgs: &[Msg]) {
    let h = History { msgs: msgs.to_vec() };
    let path = data_dir(app).join("history.json");
    let tmp = path.with_extension("json.tmp");
    if fs::write(&tmp, serde_json::to_string(&h).unwrap()).is_ok() {
        let _ = fs::rename(tmp, path);
    }
}

// ---------- the thread ----------

#[derive(Clone, Serialize)]
struct Status {
    connected: bool,
    unread: u32,
}

/// Adds a message (or fills in a local file for one already there). Returns true if it was new.
fn add(app: &AppHandle, msg: Msg) -> bool {
    let chat = app.state::<Chat>();
    let mut inner = chat.inner.lock().unwrap();
    if let Some(existing) = inner.msgs.iter_mut().find(|m| m.id == msg.id) {
        // The echo of something we sent: keep our local file.
        if existing.attachment.as_ref().and_then(|a| a.file.as_ref()).is_none() && msg.attachment.is_some() {
            existing.attachment = msg.attachment.clone();
            let _ = app.emit("chat:message", existing.clone());
        }
        return false;
    }
    inner.msgs.push(msg.clone());
    inner.msgs.sort_by_key(|m| m.time);
    let overflow = inner.msgs.len().saturating_sub(MAX_HISTORY);
    inner.msgs.drain(..overflow);
    save_history(app, &inner.msgs);
    drop(inner);
    let _ = app.emit("chat:message", msg);
    true
}

fn set_status(app: &AppHandle, connected: Option<bool>, unread: Option<u32>) {
    let chat = app.state::<Chat>();
    let mut inner = chat.inner.lock().unwrap();
    if let Some(c) = connected {
        inner.connected = c;
    }
    if let Some(u) = unread {
        inner.unread = u;
    }
    let status = Status { connected: inner.connected, unread: inner.unread };
    drop(inner);
    if let Some(tray) = app.tray_by_id(TRAY) {
        // The unread count sits beside the menu-bar icon; nothing when it's zero.
        let _ = tray.set_title(if status.unread > 0 { Some(status.unread.to_string()) } else { None });
        let _ = tray.set_tooltip(Some(if status.connected { "MingChat" } else { "MingChat (offline)" }));
    }
    let _ = app.emit("chat:status", status);
}

fn panel_open(app: &AppHandle) -> bool {
    app.get_webview_window(PANEL).map(|w| w.is_visible().unwrap_or(false)).unwrap_or(false)
}

async fn download(app: &AppHandle, msg: &mut Msg) {
    let Some(att) = msg.attachment.as_mut() else { return };
    let Some(url) = att.url.clone() else { return };
    let path = media_path(app, &msg.id, &att.name);
    if !path.exists() {
        let client = app.state::<Chat>().client.clone();
        let Ok(resp) = client.get(&url).send().await.and_then(|r| r.error_for_status()) else { return };
        let Ok(bytes) = resp.bytes().await else { return };
        let bytes = if att.sealed {
            let key = app.state::<Chat>().config.lock().unwrap().key.clone();
            match seal::open_file(&key, &bytes) {
                Ok(b) => b,
                Err(_) => return,
            }
        } else {
            bytes.to_vec()
        };
        if fs::write(&path, &bytes).is_err() {
            return;
        }
    }
    att.file = Some(path.to_string_lossy().into_owned());
}

async fn on_line(app: &AppHandle, line: &[u8]) {
    let Ok(m) = serde_json::from_slice::<NtfyMsg>(line) else { return };
    if m.event != "message" {
        return;
    }
    let key = app.state::<Chat>().config.lock().unwrap().key.clone();
    let Some(mut msg) = decode(&m, &key) else { return };
    let known = {
        let chat = app.state::<Chat>();
        let inner = chat.inner.lock().unwrap();
        inner.msgs.iter().any(|x| x.id == msg.id)
    };
    if known {
        return;
    }
    download(app, &mut msg).await;
    let incoming = !msg.out;
    let body = if msg.locked {
        "🔒 A message this computer can't unlock. Pair your phone again (⚙︎ → Pair a phone).".to_string()
    } else if !msg.text.is_empty() {
        msg.text.clone()
    } else {
        msg.attachment.as_ref().map(|a| format!("📎 {}", a.name)).unwrap_or_default()
    };
    if add(app, msg) && incoming {
        if !panel_open(app) {
            let unread = app.state::<Chat>().inner.lock().unwrap().unread + 1;
            set_status(app, None, Some(unread));
        }
        let _ = app.notification().builder().title("MingChat").body(body).show();
    }
}

/// Holds one streaming connection to `<server>/<topic>/json` open, reconnecting with backoff. ntfy sends a
/// keepalive every 45 s, so 100 s of silence means the connection is dead.
fn start_listener(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut backoff = 1u64;
        loop {
            let (cfg, reconnect, client, since) = {
                let chat = app.state::<Chat>();
                let inner = chat.inner.lock().unwrap();
                let since = inner.msgs.last().map(|m| m.id.clone()).unwrap_or_else(|| "12h".into());
                (chat.config.lock().unwrap().clone(), chat.reconnect.clone(), chat.client.clone(), since)
            };
            let url = format!("{}/{}/json?since={}", cfg.server.trim_end_matches('/'), cfg.topic, since);
            let resp = tokio::select! {
                r = client.get(&url).send() => r,
                _ = reconnect.notified() => { backoff = 1; continue; }
            };
            if let Ok(resp) = resp.and_then(|r| r.error_for_status()) {
                set_status(&app, Some(true), None);
                backoff = 1;
                let mut stream = resp.bytes_stream();
                let mut buf: Vec<u8> = Vec::new();
                loop {
                    let next = tokio::select! {
                        n = tokio::time::timeout(Duration::from_secs(100), stream.next()) => n,
                        _ = reconnect.notified() => break,
                    };
                    match next {
                        Ok(Some(Ok(bytes))) => {
                            buf.extend_from_slice(&bytes);
                            while let Some(pos) = buf.iter().position(|&c| c == b'\n') {
                                let line: Vec<u8> = buf.drain(..=pos).collect();
                                on_line(&app, &line).await;
                            }
                        }
                        _ => break,
                    }
                }
            }
            set_status(&app, Some(false), None);
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(backoff)) => {}
                _ = reconnect.notified() => {}
            }
            backoff = (backoff * 2).min(30);
        }
    });
}

// ---------- sending ----------

fn topic_url(app: &AppHandle) -> String {
    let cfg = app.state::<Chat>().config.lock().unwrap().clone();
    format!("{}/{}", cfg.server.trim_end_matches('/'), cfg.topic)
}

async fn publish(app: &AppHandle, req: reqwest::RequestBuilder) -> Result<NtfyMsg, String> {
    let resp = req
        .header("Title", MAC_TITLE)
        .header("Tags", MAC_TAG)
        .send()
        .await
        .map_err(|e| format!("couldn't reach the relay: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("the relay said {code}: {}", body.trim()));
    }
    let _ = app;
    resp.json::<NtfyMsg>().await.map_err(|e| format!("odd reply from the relay: {e}"))
}

/// ntfy keeps a message up to 4096 bytes and turns a longer one into a file; a sealed message longer than this is
/// sent as an encrypted message.txt instead, so it stays readable.
const MAX_SEALED: usize = 4000;
/// Captions ride in the Message header, so keep them well inside ntfy's limit too.
const MAX_CAPTION: usize = 1000;

fn key_of(app: &AppHandle) -> String {
    app.state::<Chat>().config.lock().unwrap().key.clone()
}

#[tauri::command]
async fn send_text(app: AppHandle, text: String) -> Result<Msg, String> {
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("nothing to send".into());
    }
    let sealed = seal::seal(&key_of(&app), &seal::Envelope::from_computer(text.clone()))?;
    if sealed.len() > MAX_SEALED {
        let mut msg = send_data(&app, "message.txt".into(), text.clone().into_bytes(), Some("Long message, in the file".into())).await?;
        msg.text = text;
        return Ok(msg);
    }
    // No Click header: the link is inside the encrypted message, and the phone app opens it from there.
    let client = app.state::<Chat>().client.clone();
    let m = publish(&app, client.post(topic_url(&app)).body(sealed)).await?;
    let msg = Msg { id: m.id, time: m.time, out: true, text, attachment: None, plain: false, locked: false };
    add(&app, msg.clone());
    Ok(msg)
}

async fn send_data(app: &AppHandle, name: String, bytes: Vec<u8>, caption: Option<String>) -> Result<Msg, String> {
    let name = safe_name(&name);
    let key = key_of(app);
    let caption: String = caption.unwrap_or_default().trim().chars().take(MAX_CAPTION).collect();
    let envelope = seal::Envelope { name: Some(name.clone()), mime: mime_of(&name), ..seal::Envelope::from_computer(caption.clone()) };
    let client = app.state::<Chat>().client.clone();
    let req = client
        .put(topic_url(app))
        .header("Filename", seal::FILE_NAME)
        .header("Message", seal::seal(&key, &envelope)?)
        .body(seal::seal_file(&key, &bytes)?);
    let m = publish(app, req).await?;
    let path = media_path(app, &m.id, &name);
    let _ = fs::write(&path, &bytes);
    let msg = Msg {
        id: m.id.clone(),
        time: m.time,
        out: true,
        text: caption,
        attachment: Some(Attachment {
            name,
            mime: envelope.mime,
            file: Some(path.to_string_lossy().into_owned()),
            url: m.attachment.as_ref().and_then(|a| a.url.clone()),
            sealed: true,
        }),
        plain: false,
        locked: false,
    };
    add(app, msg.clone());
    Ok(msg)
}

#[tauri::command]
async fn send_file(app: AppHandle, path: String, caption: Option<String>) -> Result<Msg, String> {
    let bytes = fs::read(&path).map_err(|e| format!("couldn't read {path}: {e}"))?;
    let name = PathBuf::from(&path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or("file".into());
    send_data(&app, name, bytes, caption).await
}

#[tauri::command]
async fn send_bytes(app: AppHandle, name: String, data: String, caption: Option<String>) -> Result<Msg, String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    send_data(&app, name, bytes, caption).await
}

// ---------- panel commands ----------

#[derive(Serialize)]
struct Snapshot {
    msgs: Vec<Msg>,
    connected: bool,
    server: String,
    topic: String,
    key: String,
    hotkey: &'static str,
    detached: bool,
}

#[tauri::command]
fn snapshot(app: AppHandle) -> Snapshot {
    let chat = app.state::<Chat>();
    let inner = chat.inner.lock().unwrap();
    let cfg = chat.config.lock().unwrap();
    Snapshot {
        msgs: inner.msgs.clone(),
        connected: inner.connected,
        server: cfg.server.clone(),
        topic: cfg.topic.clone(),
        key: cfg.key.clone(),
        hotkey: HOTKEY,
        detached: DETACHED.load(Ordering::SeqCst),
    }
}

#[tauri::command]
fn set_config(app: AppHandle, server: String, topic: String, key: String) -> Result<(), String> {
    let server = server.trim().trim_end_matches('/').to_string();
    let topic = topic.trim().to_string();
    if !(server.starts_with("https://") || server.starts_with("http://")) {
        return Err("the server must start with https://".into());
    }
    if let Some(problem) = topic_problem(&topic) {
        return Err(problem);
    }
    let key = key.trim().to_string();
    if let Some(problem) = seal::key_problem(&key) {
        return Err(problem);
    }
    let old_topic = app.state::<Chat>().config.lock().unwrap().topic.clone();
    let c = Config { server, topic, key };
    fs::write(data_dir(&app).join("config.json"), serde_json::to_string_pretty(&c).unwrap()).map_err(|e| e.to_string())?;
    if let Ok(home) = std::env::var("HOME") {
        let _ = follow_topic(&std::path::Path::new(&home).join(".config/phone/topic"), &old_topic, &c.topic);
    }
    share_key_with_phone_command(&c);
    let chat = app.state::<Chat>();
    *chat.config.lock().unwrap() = c;
    chat.reconnect.notify_waiters();
    Ok(())
}

#[tauri::command]
fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("not a web link".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_media(app: AppHandle, path: String) -> Result<(), String> {
    let media = data_dir(&app).join("media");
    if !PathBuf::from(&path).starts_with(&media) {
        return Err("not a MingChat file".into());
    }
    app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn hide_panel(app: AppHandle) {
    hide(&app);
}

// ---------- the menu-bar panel, or a window of its own ----------

/// Detached: the panel has become an ordinary window (title bar, resizable, Dock icon) that stays open
/// when you click elsewhere. The choice and the window's frame are remembered in window.json.
static DETACHED: AtomicBool = AtomicBool::new(false);
static SAVE_GEN: AtomicU64 = AtomicU64::new(0);

#[derive(Serialize, Deserialize, Default, Clone, Copy)]
struct Frame {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

#[derive(Serialize, Deserialize, Default)]
struct WinPrefs {
    detached: bool,
    frame: Option<Frame>,
}

fn prefs_path(app: &AppHandle) -> PathBuf {
    data_dir(app).join("window.json")
}
fn load_prefs(app: &AppHandle) -> WinPrefs {
    fs::read(prefs_path(app)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn save_prefs(app: &AppHandle, f: impl FnOnce(&mut WinPrefs)) {
    let mut p = load_prefs(app);
    f(&mut p);
    if let Ok(b) = serde_json::to_vec(&p) {
        let _ = fs::write(prefs_path(app), b);
    }
}

/// Remember where the detached window is, a moment after it stops moving or resizing.
fn save_frame_soon(app: &AppHandle) {
    let seq = SAVE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(600)).await;
        if SAVE_GEN.load(Ordering::SeqCst) != seq || !DETACHED.load(Ordering::SeqCst) {
            return;
        }
        let Some(w) = app.get_webview_window(PANEL) else { return };
        // Minimized, Windows reports the window at -32000,-32000 with no size: never remember that.
        if w.is_minimized().unwrap_or(false) {
            return;
        }
        if let (Ok(pos), Ok(size)) = (w.outer_position(), w.inner_size()) {
            let frame = Frame { x: pos.x, y: pos.y, w: size.width, h: size.height };
            if frame_usable(&w, frame) {
                save_prefs(&app, |p| p.frame = Some(frame));
            }
        }
    });
}

/// A remembered frame is used only if it has a size and its top-left part is on a screen that's still there, so a
/// frame saved while minimized (Windows: -32000,-32000, 0x0) or on an unplugged monitor can't open the window
/// out of sight.
fn frame_usable(w: &tauri::WebviewWindow, f: Frame) -> bool {
    if f.w < 200 || f.h < 200 {
        return false;
    }
    let (cx, cy) = (f.x + 100, f.y + 40); // a point inside the title bar
    w.available_monitors().unwrap_or_default().iter().any(|m| {
        let (p, s) = (m.position(), m.size());
        cx >= p.x && cy >= p.y && cx < p.x + s.width as i32 && cy < p.y + s.height as i32
    })
}

fn set_mode(app: &AppHandle, detached: bool) {
    let Some(w) = app.get_webview_window(PANEL) else { return };
    DETACHED.store(detached, Ordering::SeqCst);
    if detached {
        let _ = w.set_always_on_top(false);
        let _ = w.set_decorations(true);
        let _ = w.set_resizable(true);
        let _ = w.set_min_size(Some(LogicalSize::new(320.0, 380.0)));
        match load_prefs(app).frame.filter(|f| frame_usable(&w, *f)) {
            Some(f) => {
                let _ = w.set_size(PhysicalSize::new(f.w, f.h));
                let _ = w.set_position(PhysicalPosition::new(f.x, f.y));
            }
            None => {
                let _ = w.set_size(LogicalSize::new(440.0, 640.0));
                let _ = w.center();
            }
        }
        #[cfg(target_os = "macos")]
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
        let _ = w.show();
        let _ = w.set_focus();
        set_status(app, None, Some(0));
    } else {
        let _ = w.hide();
        let _ = w.set_min_size(None::<LogicalSize<f64>>);
        let _ = w.set_resizable(false);
        let _ = w.set_decorations(false);
        let _ = w.set_size(LogicalSize::new(360.0, 520.0));
        let _ = w.set_always_on_top(true);
        #[cfg(target_os = "macos")]
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
        app.state::<Chat>().inner.lock().unwrap().hidden_at = Some(Instant::now());
    }
    save_prefs(app, |p| p.detached = detached);
    let _ = app.emit("chat:mode", detached);
    if detached {
        let _ = app.emit("chat:shown", ());
    }
}

#[tauri::command]
fn set_detached(app: AppHandle, detached: bool) {
    set_mode(&app, detached);
}

fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(PANEL) {
        let _ = w.hide();
        app.state::<Chat>().inner.lock().unwrap().hidden_at = Some(Instant::now());
    }
}

/// About MingChat: opens the panel (if it isn't open) on its About view, which shows the running version.
fn about(app: &AppHandle, rect: Option<Rect>) {
    let open = app.get_webview_window(PANEL).map(|w| w.is_visible().unwrap_or(false)).unwrap_or(false);
    if !open {
        toggle(app, rect);
    }
    let _ = app.emit("chat:about", ());
}

/// Opens the panel if it isn't open (never shuts it): for launching MingChat when it's already running, and for the
/// first run. Under the Four Ounces hub MingChat has no icon of its own, so launching it again from the Start menu
/// or Finder would otherwise look like nothing happened.
fn show_panel(app: &AppHandle) {
    let open = app
        .get_webview_window(PANEL)
        .map(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
        .unwrap_or(false);
    if !open {
        toggle(app, None);
    }
}

/// Opens the panel just under the menu-bar icon (or toggles it shut).
fn toggle(app: &AppHandle, rect: Option<Rect>) {
    let Some(w) = app.get_webview_window(PANEL) else { return };
    if DETACHED.load(Ordering::SeqCst) {
        // a window of its own: the icon or the hotkey brings it to the front
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        set_status(app, None, Some(0));
        let _ = app.emit("chat:shown", ());
        return;
    }
    if w.is_visible().unwrap_or(false) {
        hide(app);
        return;
    }
    // Left detached last time: open as the window again.
    if load_prefs(app).detached {
        set_mode(app, true);
        return;
    }
    // Clicking the icon while the panel is open first blurs (and hides) it; don't reopen on that same click.
    let just_hidden = app.state::<Chat>().inner.lock().unwrap().hidden_at.map(|t| t.elapsed() < Duration::from_millis(250));
    if just_hidden == Some(true) {
        return;
    }
    let hub_on = HUB.lock().unwrap().is_some();
    let rect = rect.or_else(|| if hub_on { hub_rect() } else { app.tray_by_id(TRAY).and_then(|t| t.rect().ok().flatten()) });
    if let Some(rect) = rect {
        let scale = w.scale_factor().unwrap_or(1.0);
        let pos = rect.position.to_physical::<f64>(scale);
        let size = rect.size.to_physical::<f64>(scale);
        let (width, height) =
            w.outer_size().map(|s| (s.width as f64, s.height as f64)).unwrap_or((360.0 * scale, 520.0 * scale));
        let gap = 4.0 * scale;
        let mut x = pos.x + size.width / 2.0 - width / 2.0;
        // macOS: the icon is in the menu bar at the top, so the panel drops below it.
        let mut y = pos.y + size.height + gap;
        if let Ok(Some(m)) = w.monitor_from_point(pos.x, pos.y) {
            // The work area leaves out the menu bar and the Windows taskbar.
            let area = m.work_area();
            let (ax, ay) = (area.position.x as f64, area.position.y as f64);
            let (aw, ah) = (area.size.width as f64, area.size.height as f64);
            let left = ax + 8.0 * scale;
            let right = ax + aw - width - 8.0 * scale;
            x = x.clamp(left, right.max(left));
            // Windows: the taskbar (and its icon) is usually at the bottom, so open above the icon instead.
            if y + height > ay + ah {
                y = pos.y - height - gap;
            }
            let bottom = ay + ah - height - 8.0 * scale;
            y = y.clamp(ay, bottom.max(ay));
        }
        let _ = w.set_position(PhysicalPosition::new(x, y));
    } else {
        let _ = w.center();
    }
    let _ = w.show();
    let _ = w.set_focus();
    set_status(app, None, Some(0));
    let _ = app.emit("chat:shown", ());
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", &format!("Open MingChat    {}", "⌃⌥M"), true, None::<&str>)?;
    let about_item = MenuItem::with_id(app, "about", "About MingChat", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit MingChat", true, Some("CmdOrCtrl+Q"))?;
    let menu = Menu::with_items(app, &[&open, &about_item, &PredefinedMenuItem::separator(app)?, &quit])?;
    TrayIconBuilder::with_id(TRAY)
        // macOS draws the template (black + alpha) in the menu bar's own colour. Elsewhere the image is shown as is,
        // and black vanished on the dark Windows taskbar, so use the gold accent there.
        .icon(tauri::image::Image::from_bytes(if cfg!(target_os = "macos") {
            include_bytes!("../icons/tray-template.png").as_slice()
        } else {
            include_bytes!("../icons/tray-windows.png").as_slice()
        })?)
        .icon_as_template(cfg!(target_os = "macos"))
        .tooltip("MingChat")
        .menu(&menu)
        // Left-click opens the panel; right-click (or ctrl-click) shows Open / Quit.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => toggle(app, None),
            "about" => about(app, None),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event
            {
                toggle(tray.app_handle(), Some(rect));
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // One MingChat at a time (Windows, Linux): launching it again opens the running one's panel. On the Mac the
        // system does this itself and sends Reopen (below).
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_panel(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle(app, None);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            snapshot, send_text, send_file, send_bytes, set_config, random_topic, random_key, pair_qr, open_link, open_media, hide_panel, set_detached
        ])
        .setup(|app| {
            // A menu-bar app: no Dock icon, no app menu.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let handle = app.handle().clone();
            let first_run = !data_dir(&handle).join("config.json").exists();
            let client = reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .user_agent(concat!("MingChat/", env!("CARGO_PKG_VERSION")))
                .build()?;
            app.manage(Chat {
                inner: Mutex::new(Inner { msgs: load_history(&handle), ..Default::default() }),
                config: Mutex::new(load_config(&handle)),
                reconnect: Arc::new(Notify::new()),
                client,
            });
            build_tray(&handle)?;
            start_hub(&handle);
            if let Err(e) = app.global_shortcut().register(HOTKEY) {
                eprintln!("MingChat: couldn't register {HOTKEY}: {e}");
            }
            if first_run {
                // Just installed: show the panel (after the hub has had a moment to connect) so there's something
                // to see, and the Pair a phone button.
                let h = handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(1500)).await;
                    let _ = h.clone().run_on_main_thread(move || show_panel(&h));
                });
            }
            start_listener(handle);
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // A popover: clicking anywhere else puts it away.
            WindowEvent::Focused(f) if window.label() == PANEL => {
                eprintln!("MingChat: panel focused={f}");
                if !*f && !DETACHED.load(Ordering::SeqCst) {
                    hide(window.app_handle());
                }
            }
            WindowEvent::Moved(_) | WindowEvent::Resized(_) if DETACHED.load(Ordering::SeqCst) => {
                save_frame_soon(window.app_handle());
            }
            // Closing the detached window puts MingChat back in the menu bar.
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if DETACHED.load(Ordering::SeqCst) {
                    set_mode(window.app_handle(), false);
                } else {
                    hide(window.app_handle());
                }
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while building MingChat")
        .run(|_app, _event| {
            // macOS: opening MingChat from Finder, Spotlight or Launchpad while it runs.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show_panel(_app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(s: &str) -> NtfyMsg {
        serde_json::from_str(s).unwrap()
    }

    #[test]
    fn plain_text_is_refused() {
        // v0.3: nothing unencrypted gets into the thread, whoever sent it and however it's tagged.
        let k = seal::new_key();
        for line in [
            r#"{"id":"a","time":1,"event":"message","message":"hi","tags":["computer"]}"#,
            r#"{"id":"b","time":1,"event":"message","message":"hi","title":"From Mac"}"#,
            r#"{"id":"c","time":1,"event":"message","message":"hi"}"#,
            r#"{"id":"d","time":1,"event":"message","message":"You received a file: shot.png",
               "attachment":{"name":"shot.png","type":"image/png","url":"https://ntfy.sh/file/d.png"}}"#,
        ] {
            assert!(decode(&parse(line), &k).is_none(), "{line}");
        }
    }

    #[test]
    fn a_locked_message_falls_back_to_the_relays_tag_for_direction() {
        let body = seal::seal(&seal::new_key(), &seal::Envelope::from_computer("x".into())).unwrap();
        let line = serde_json::json!({"id":"g","time":1,"event":"message","message":body,"tags":["computer"]}).to_string();
        let msg = decode(&parse(&line), &seal::new_key()).unwrap();
        assert!(msg.locked && msg.out);
    }

    #[test]
    fn sealed_messages_unlock_with_our_key_only() {
        let k = seal::new_key();
        let mut e = seal::Envelope { v: 1, from: "phone".into(), text: "see https://a.b/c".into(), name: None, mime: None };
        let body = seal::seal(&k, &e).unwrap();
        // The relay's tag doesn't decide direction for a sealed message: the envelope does.
        let line = serde_json::json!({"id":"e","time":2,"event":"message","message":body,"tags":["computer"]}).to_string();
        let msg = decode(&parse(&line), &k).unwrap();
        assert!(!msg.out && !msg.plain && !msg.locked);
        assert_eq!(msg.text, "see https://a.b/c");
        let other = decode(&parse(&line), &seal::new_key()).unwrap();
        assert!(other.locked && other.text.is_empty());
        // A file: the real name and type come from the envelope, not ntfy's mc1.bin.
        e.name = Some("shot.png".into());
        e.mime = Some("image/png".into());
        e.text = String::new();
        let line = serde_json::json!({"id":"f","time":3,"event":"message","message":seal::seal(&k, &e).unwrap(),
            "attachment":{"name":"mc1.bin","type":"application/octet-stream","url":"https://ntfy.sh/file/f.bin"}}).to_string();
        let att = decode(&parse(&line), &k).unwrap().attachment.unwrap();
        assert_eq!((att.name.as_str(), att.mime.as_deref(), att.sealed), ("shot.png", Some("image/png"), true));
        assert_eq!(mime_of("a.JPG").as_deref(), Some("image/jpeg"));
        assert_eq!(mime_of("noext"), None);
    }

    #[test]
    fn old_history_without_the_new_fields_still_loads() {
        let h: History = serde_json::from_str(r#"{"msgs":[{"id":"a","time":1,"out":true,"text":"hi",
            "attachment":{"name":"x.png","mime":"image/png","file":null,"url":null}}]}"#).unwrap();
        assert!(!h.msgs[0].plain && !h.msgs[0].attachment.as_ref().unwrap().sealed);
        let c: Config = serde_json::from_str(r#"{"server":"https://ntfy.sh","topic":"ming-abc"}"#).unwrap();
        assert!(seal::key_problem(&c.key).is_some());
    }

    #[test]
    fn first_link_trims_punctuation() {
        assert_eq!(first_link("see https://a.b/c)."), Some("https://a.b/c".into()));
        assert_eq!(first_link("go to https://fourounces.live/, then"), Some("https://fourounces.live/".into()));
        assert_eq!(first_link("no link here"), None);
    }

    #[test]
    fn names_are_made_safe() {
        assert_eq!(safe_name("a b/../c.png"), "a_b_.._c.png");
        assert_eq!(safe_name(""), "file");
        assert_eq!(new_topic().len(), 25);
    }

    #[test]
    fn topics_are_random_and_checked() {
        let a = new_topic();
        assert!(a.starts_with("ming-") && a[5..].chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
        assert_ne!(a, new_topic());
        assert_eq!(topic_problem(&a), None);
        assert!(topic_problem("keith123").is_some());
        assert!(topic_problem("aaaaaaaaaaaaaaaaaaaa").is_some());
        assert!(topic_problem("has spaces in it here").is_some());
        assert_eq!(topic_problem("k7Rq-x2mPz9_bW4n"), None);
    }

    #[test]
    fn phone_topic_file_follows_only_when_it_matched() {
        let dir = std::env::temp_dir().join(format!("mingchat-test-{}", new_topic()));
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("topic");
        assert!(!follow_topic(&f, "ming-old", "ming-new").unwrap()); // no file: nothing written
        assert!(!f.exists());
        fs::write(&f, "ming-old\n").unwrap();
        assert!(follow_topic(&f, "ming-old", "ming-new").unwrap());
        assert_eq!(fs::read_to_string(&f).unwrap(), "ming-new\n");
        fs::write(&f, "elsewhere\n").unwrap();
        assert!(!follow_topic(&f, "ming-new", "ming-newer").unwrap()); // pointed elsewhere: left alone
        assert_eq!(fs::read_to_string(&f).unwrap(), "elsewhere\n");
        fs::remove_dir_all(&dir).unwrap();
    }
}
