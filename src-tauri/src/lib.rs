use serde::{Deserialize, Serialize};
use discord_rich_presence::activity::{Activity, ActivityType, Assets, StatusDisplayType, Timestamps};
use discord_rich_presence::{DiscordIpc, DiscordIpcClient};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::webview::{Cookie, NewWindowResponse};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
#[derive(Serialize)]
struct AppInfo {
    version: String,
    platform: String,
    arch: String,
    data_dir: String,
}

#[derive(Serialize, Deserialize)]
struct LocalTrack {
    path: String,
    file_name: String,
    title: String,
    extension: String,
    size: u64,
}

#[derive(Serialize, Deserialize, Clone)]
struct YtTrack {
    id: String,
    title: String,
    uploader: String,
    duration: f64,
    thumb: String,
}

#[derive(Serialize)]
struct YtPlaylist {
    id: String,
    title: String,
    uploader: String,
    tracks: Vec<YtTrack>,
}

const AUDIO_EXTENSIONS: [&str; 9] = [
    "mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "aiff", "webm",
];

/// Containers YouTube (via yt-dlp) may hand us. Muxed mp4/webm still play their
/// audio track fine in the webview, so they count as cached media.
const CACHE_MEDIA_EXTENSIONS: [&str; 6] = ["m4a", "webm", "mp4", "mp3", "opus", "mkv"];

fn state_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("cannot resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("cannot create app data dir: {e}"))?;
    Ok(dir.join("library-state.json"))
}

/// Basic facts about the running build. Used by the About panel and diagnostics.
#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    let data_dir = app
        .path()
        .app_data_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    AppInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        data_dir,
    }
}

fn humanize(stem: &str) -> String {
    stem.replace(['_', '-', '.'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn collect_audio(dir: &Path, out: &mut Vec<LocalTrack>, depth: u8) {
    if depth > 6 || out.len() >= 2000 {
        return;
    }
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_audio(&path, out, depth + 1);
            continue;
        }
        let extension = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if !AUDIO_EXTENSIONS.contains(&extension.as_str()) {
            continue;
        }
        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let title = path
            .file_stem()
            .map(|s| humanize(&s.to_string_lossy()))
            .unwrap_or_else(|| file_name.clone());
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        out.push(LocalTrack {
            path: path.to_string_lossy().to_string(),
            file_name,
            title,
            extension,
            size,
        });
    }
}

/// Walks a folder and returns playable audio files. Reads the file system, not tags,
/// so it stays fast on large directories. Nested folders are followed up to six levels.
#[tauri::command]
async fn scan_music_folder(path: String) -> Result<Vec<LocalTrack>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&path);
        if !root.is_dir() {
            return Err(format!("not a directory: {path}"));
        }
        let mut tracks = Vec::new();
        collect_audio(&root, &mut tracks, 0);
        tracks.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
        Ok(tracks)
    })
    .await
    .map_err(|e| format!("scan task failed: {e}"))?
}

#[tauri::command]
async fn load_state(app: AppHandle) -> Result<Option<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = state_file(&app)?;
        if !file.exists() {
            return Ok(None);
        }
        let raw = fs::read_to_string(&file).map_err(|e| format!("cannot read state: {e}"))?;
        let parsed: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| format!("cannot parse state: {e}"))?;
        Ok(Some(parsed))
    })
    .await
    .map_err(|e| format!("read task failed: {e}"))?
}

#[tauri::command]
async fn save_state(app: AppHandle, state: serde_json::Value) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = state_file(&app)?;
        let raw =
            serde_json::to_string_pretty(&state).map_err(|e| format!("cannot encode state: {e}"))?;
        fs::write(&file, raw).map_err(|e| format!("cannot write state: {e}"))?;
        Ok(())
    })
    .await
    .map_err(|e| format!("write task failed: {e}"))?
}

/* ---------- discord rich presence ---------- */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscordPresence {
    title: String,
    artist: String,
    album: Option<String>,
    cover: Option<String>,
    position: f64,
    duration: f64,
    playing: bool,
}

#[derive(Serialize)]
struct DiscordStatus {
    connected: bool,
    error: Option<String>,
}

struct DiscordInner {
    app_id: String,
    client: Option<DiscordIpcClient>,
}

impl Default for DiscordInner {
    fn default() -> Self {
        Self {
            app_id: String::new(),
            client: None,
        }
    }
}

#[derive(Clone, Default)]
struct DiscordState {
    inner: Arc<Mutex<DiscordInner>>,
}

fn clip(value: &str, max: usize) -> String {
    let value = value.trim();
    if value.chars().count() <= max {
        value.to_string()
    } else {
        value.chars().take(max).collect()
    }
}

/// Opens the local Discord IPC pipe and completes the handshake ourselves, so a
/// rejected Application ID comes back as a readable error instead of a dead pipe.
fn connect_discord(app_id: &str) -> Result<DiscordIpcClient, String> {
    let mut client = DiscordIpcClient::new(app_id);
    client
        .connect_ipc()
        .map_err(|error| format!("Discord IPC: {error}"))?;
    client
        .send(serde_json::json!({ "v": 1, "client_id": app_id }), 0)
        .map_err(|error| format!("Discord handshake: {error}"))?;
    match client.recv() {
        Ok((2, value)) => {
            let message = value
                .get("message")
                .and_then(|message| message.as_str())
                .unwrap_or("connection rejected");
            Err(format!("Discord rejected: {message}"))
        }
        Ok(_) => Ok(client),
        Err(error) => Err(format!("Discord handshake: {error}")),
    }
}

fn close_discord(inner: &mut DiscordInner) {
    if let Some(mut client) = inner.client.take() {
        let _ = client.clear_activity();
        let _ = client.close();
    }
    inner.app_id.clear();
}

fn ensure_discord(inner: &mut DiscordInner, app_id: &str) -> Result<(), String> {
    if inner.client.is_some() && inner.app_id == app_id {
        return Ok(());
    }
    close_discord(inner);
    inner.client = Some(connect_discord(app_id)?);
    inner.app_id = app_id.to_string();
    Ok(())
}

fn build_activity(presence: &DiscordPresence) -> Activity<'static> {
    let mut activity = Activity::new()
        .name("Magnetic")
        .activity_type(ActivityType::Listening)
        .status_display_type(StatusDisplayType::Details)
        .details(clip(&presence.title, 128))
        .state(clip(&presence.artist, 128));

    let cover = presence
        .cover
        .as_deref()
        .map(str::trim)
        .filter(|url| url.starts_with("https://") && url.len() <= 256);
    if let Some(cover) = cover {
        let mut assets = Assets::new().large_image(cover.to_string());
        if let Some(album) = presence
            .album
            .as_deref()
            .map(str::trim)
            .filter(|album| !album.is_empty())
        {
            assets = assets.large_text(clip(album, 128));
        }
        activity = activity.assets(assets);
    }

    if presence.playing && presence.duration > 0.5 {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|time| time.as_secs() as i64)
            .unwrap_or(0);
        let duration = presence.duration.round().max(1.0) as i64;
        let position = presence.position.clamp(0.0, presence.duration).round() as i64;
        let start = now.saturating_sub(position);
        activity = activity.timestamps(Timestamps::new().start(start).end(start + duration));
    }

    activity
}

fn apply_presence(
    inner: &mut DiscordInner,
    app_id: &str,
    presence: Option<DiscordPresence>,
) -> DiscordStatus {
    let app_id = app_id.trim();
    if app_id.is_empty() {
        close_discord(inner);
        return DiscordStatus {
            connected: false,
            error: None,
        };
    }

    if let Err(error) = ensure_discord(inner, app_id) {
        return DiscordStatus {
            connected: false,
            error: Some(error),
        };
    }

    let Some(presence) = presence else {
        let client = inner.client.as_mut().expect("discord client was just ensured");
        return match client.clear_activity() {
            Ok(()) => DiscordStatus {
                connected: true,
                error: None,
            },
            Err(error) => {
                close_discord(inner);
                DiscordStatus {
                    connected: false,
                    error: Some(error.to_string()),
                }
            }
        };
    };

    let activity = build_activity(&presence);
    let client = inner.client.as_mut().expect("discord client was just ensured");
    match client.set_activity(activity.clone()) {
        Ok(()) => DiscordStatus {
            connected: true,
            error: None,
        },
        Err(first_error) => {
            // Discord may have restarted between updates: reconnect once and retry.
            close_discord(inner);
            match ensure_discord(inner, app_id) {
                Ok(()) => {
                    let client = inner.client.as_mut().expect("discord client was just ensured");
                    match client.set_activity(activity) {
                        Ok(()) => DiscordStatus {
                            connected: true,
                            error: None,
                        },
                        Err(error) => {
                            close_discord(inner);
                            DiscordStatus {
                                connected: false,
                                error: Some(error.to_string()),
                            }
                        }
                    }
                }
                Err(error) => DiscordStatus {
                    connected: false,
                    error: Some(format!("{first_error}; {error}")),
                },
            }
        }
    }
}

/// Pushes the current track to Discord. A `None` presence clears the activity and
/// closes the pipe, so the status disappears as soon as playback stops.
#[tauri::command]
async fn discord_presence(
    state: tauri::State<'_, DiscordState>,
    app_id: String,
    presence: Option<DiscordPresence>,
) -> Result<DiscordStatus, String> {
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = inner
            .lock()
            .map_err(|_| "discord state is unavailable".to_string())?;
        Ok(apply_presence(&mut guard, &app_id, presence))
    })
    .await
    .map_err(|error| format!("discord task failed: {error}"))?
}


// ---------------------------------------------------------------------------
// YouTube playlists, fetched with the yt-dlp binary the user already has.
// yt-dlp is resolved from PATH first, then a few common install locations.
// ---------------------------------------------------------------------------

fn candidate_ytdlp() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    if let Ok(profile) = std::env::var("USERPROFILE") {
        out.push(PathBuf::from(&profile).join("AppData/Local/Programs/yt-dlp/yt-dlp.exe"));
        out.push(PathBuf::from(&profile).join(".local/bin/yt-dlp.exe"));
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        out.push(PathBuf::from(&local).join("Microsoft/WinGet/Links/yt-dlp.exe"));
        out.push(PathBuf::from(&local).join("Programs/yt-dlp/yt-dlp.exe"));
    }
    // yt-dlp installed by pip for the current user lands here, off the PATH.
    if let Ok(appdata) = std::env::var("APPDATA") {
        for version in ["Python314", "Python313", "Python312", "Python311"] {
            out.push(PathBuf::from(&appdata).join("Python").join(version).join("Scripts/yt-dlp.exe"));
        }
    }
    if let Ok(entries) = fs::read_dir("C:\\") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name.starts_with("python") {
                out.push(entry.path().join("Scripts/yt-dlp.exe"));
                out.push(entry.path().join("Scripts/yt-dlp"));
            }
        }
    }
    out
}

fn ytdlp() -> Result<String, String> {
    if let Ok(path) = std::env::var("YTDLP_PATH") {
        if Path::new(&path).is_file() {
            return Ok(path);
        }
    }
    for name in ["yt-dlp", "yt-dlp.exe"] {
        if Command::new(name)
            .arg("--version")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
        {
            return Ok(name.to_string());
        }
    }
    for candidate in candidate_ytdlp() {
        if candidate.is_file() {
            return Ok(candidate.to_string_lossy().to_string());
        }
    }
    Err("yt-dlp не найден. Установите его: pip install -U yt-dlp".to_string())
}

fn yt_thumb(id: &str) -> String {
    format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg")
}

fn yt_last_error(stderr: &str, fallback: &str) -> String {
    stderr
        .lines()
        .rev()
        .find(|line| line.contains("ERROR") || line.contains("error"))
        .map(|line| line.trim().to_string())
        .unwrap_or_else(|| fallback.to_string())
}

/// Reads a YouTube playlist (or a single video) and returns its tracks, without
/// downloading anything. Uses `yt-dlp --flat-playlist -J`.
#[tauri::command]
async fn resolve_youtube_playlist(url: String) -> Result<YtPlaylist, String> {
    tauri::async_runtime::spawn_blocking(move || resolve_youtube_playlist_blocking(url, None))
        .await
        .map_err(|e| format!("resolve task failed: {e}"))?
}

/// Blocking body of `resolve_youtube_playlist`. `cookies` is a cookies.txt path
/// for gated or private playlists.
fn resolve_youtube_playlist_blocking(url: String, cookies: Option<&str>) -> Result<YtPlaylist, String> {
    let source = url.trim().to_string();
    if source.is_empty() {
        return Err("Пустая ссылка".to_string());
    }
    let bin = ytdlp()?;
    let mut command = Command::new(&bin);
    command.args([
        "--flat-playlist",
        "--dump-single-json",
        "--no-warnings",
        "--skip-download",
        "--ignore-errors",
    ]);
    if let Some(path) = cookies {
        command.arg("--cookies").arg(path);
    }
    let output = command
        .arg(&source)
        .output()
        .map_err(|e| format!("не удалось запустить yt-dlp: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(yt_last_error(&stderr, "не удалось разобрать ссылку"));
    }
    let json: serde_json::Value =
        serde_json::from_slice(&output.stdout).map_err(|e| format!("не удалось разобрать ответ: {e}"))?;
    parse_youtube_json(&json)
}

/// Turns a yt-dlp JSON document (a playlist, a mix, or a single video) into our shape.
fn parse_youtube_json(json: &serde_json::Value) -> Result<YtPlaylist, String> {
    let uploader = json
        .get("uploader")
        .or_else(|| json.get("channel"))
        .and_then(|v| v.as_str())
        .unwrap_or("YouTube")
        .to_string();

    let entries: Vec<&serde_json::Value> = match json.get("entries").and_then(|e| e.as_array()) {
        Some(list) => list.iter().collect(),
        None => vec![json],
    };

    let mut tracks: Vec<YtTrack> = Vec::new();
    for entry in entries {
        if entry.is_null() {
            continue;
        }
        let id = entry.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if id.is_empty() {
            continue;
        }
        let title = entry
            .get("title")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("Трек {id}"));
        let track_uploader = entry
            .get("uploader")
            .or_else(|| entry.get("channel"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| uploader.clone());
        let duration = entry.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
        tracks.push(YtTrack {
            id: id.clone(),
            title,
            uploader: track_uploader,
            duration,
            thumb: yt_thumb(&id),
        });
    }

    if tracks.is_empty() {
        return Err("В ссылке не нашлось треков".to_string());
    }

    let title = json
        .get("title")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "Плейлист с YouTube".to_string());
    let playlist_id = json
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("yt{}", tracks[0].id));

    Ok(YtPlaylist {
        id: playlist_id,
        title,
        uploader,
        tracks,
    })
}

fn is_cached_media(name: &str) -> bool {
    let lower = name.to_lowercase();
    CACHE_MEDIA_EXTENSIONS
        .iter()
        .any(|ext| lower.ends_with(&format!(".{ext}")))
}

fn find_cached_audio(dir: &Path, video_id: &str) -> Option<String> {
    let entries = fs::read_dir(dir).ok()?;
    let prefix = format!("{video_id}.");
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(&prefix) && is_cached_media(&name) {
            return Some(entry.path().to_string_lossy().to_string());
        }
    }
    None
}

// ---------------------------------------------------------------------------
// Cache. Downloaded audio lives under a hard size budget; the oldest tracks are
// evicted automatically, so listening never fills the disk. (VK tracks are not
// downloaded at all — they stream — so they take no space here.)
// ---------------------------------------------------------------------------

fn media_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("cannot resolve app data dir: {e}"))?
        .join("youtube");
    fs::create_dir_all(&dir).map_err(|e| format!("cannot create cache dir: {e}"))?;
    Ok(dir)
}

/// Media files in the cache, ordered oldest-modified first.
fn cached_media(dir: &Path) -> Vec<(PathBuf, u64, std::time::SystemTime)> {
    let mut files: Vec<(PathBuf, u64, std::time::SystemTime)> = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else { return files };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_cached_media(&name) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let when = meta
            .modified()
            .or_else(|_| meta.accessed())
            .unwrap_or(std::time::UNIX_EPOCH);
        files.push((entry.path(), meta.len(), when));
    }
    files.sort_by_key(|(_, _, when)| *when);
    files
}

#[derive(Serialize)]
struct CacheInfo {
    bytes: u64,
    count: u64,
    limit_bytes: u64,
}

fn cache_snapshot(dir: &Path, limit_bytes: u64) -> CacheInfo {
    let files = cached_media(dir);
    CacheInfo {
        bytes: files.iter().map(|(_, size, _)| size).sum(),
        count: files.len() as u64,
        limit_bytes,
    }
}

/// Deletes the oldest tracks until the cache is at or below `limit_bytes`.
fn enforce_limit(dir: &Path, limit_bytes: u64) {
    if limit_bytes == 0 {
        return;
    }
    let files = cached_media(dir);
    let mut total: u64 = files.iter().map(|(_, size, _)| size).sum();
    for (path, size, _) in files.iter() {
        if total <= limit_bytes {
            break;
        }
        // A file still open by the player cannot be removed on Windows: skip it.
        if fs::remove_file(path).is_ok() {
            total = total.saturating_sub(*size);
        }
    }
}

#[tauri::command]
async fn cache_info(app: AppHandle, limit_mb: u64) -> Result<CacheInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = media_dir(&app)?;
        Ok(cache_snapshot(&dir, limit_mb.saturating_mul(1024 * 1024)))
    })
    .await
    .map_err(|e| format!("cache task failed: {e}"))?
}

#[tauri::command]
async fn clear_cache(app: AppHandle) -> Result<CacheInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = media_dir(&app)?;
        for (path, _, _) in cached_media(&dir) {
            let _ = fs::remove_file(path);
        }
        Ok(cache_snapshot(&dir, 0))
    })
    .await
    .map_err(|e| format!("cache task failed: {e}"))?
}

/// Turns a raw yt-dlp failure into something a listener can act on.
fn friendly_download_error(raw: &str) -> String {
    let lower = raw.to_lowercase();
    if lower.contains("not a bot") || lower.contains("sign in") || lower.contains("cookies") {
        "YouTube требует вход для этого трека. Укажите cookies.txt в настройках: Настройки → YouTube.".to_string()
    } else if lower.contains("unavailable") || lower.contains("private video") || lower.contains("removed") {
        "Это видео больше недоступно на YouTube.".to_string()
    } else {
        raw.trim().trim_start_matches("ERROR:").trim().to_string()
    }
}

/// A JavaScript runtime yt-dlp uses to solve YouTube's nsig challenge. Deno is
/// yt-dlp's first choice, but Node is usually already installed on the machine.
fn js_runtime() -> Option<String> {
    for name in ["deno", "node"] {
        if Command::new(name)
            .arg("--version")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
        {
            return Some(name.to_string());
        }
    }
    None
}

/// yt-dlp flags that let it solve YouTube's signature challenge. Without a JS
/// runtime the current yt-dlp finds no playable formats on signed-in requests.
fn solver_args(runtime: &Option<String>) -> Vec<String> {
    match runtime {
        Some(runtime) => vec![
            "--js-runtimes".to_string(),
            runtime.clone(),
            "--remote-components".to_string(),
            "ejs:github".to_string(),
        ],
        None => Vec::new(),
    }
}

/// Runs yt-dlp once with a given player client, format selector and extra args.
fn download_with(
    bin: &str,
    dir: &Path,
    video_id: &str,
    client: Option<&str>,
    format: &str,
    extra: &[String],
) -> Result<String, String> {
    let template = dir.join(format!("{video_id}.%(ext)s"));
    let watch_url = format!("https://www.youtube.com/watch?v={video_id}");
    let mut command = Command::new(bin);
    command
        .arg("-f")
        .arg(format)
        .arg("--no-playlist")
        .arg("--no-warnings")
        .arg("--no-progress");
    if let Some(client) = client {
        command
            .arg("--extractor-args")
            .arg(format!("youtube:player_client={client}"));
    }
    command.args(extra);
    let output = command
        .arg("-o")
        .arg(template.as_os_str())
        .arg(&watch_url)
        .output()
        .map_err(|e| format!("не удалось запустить yt-dlp: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(yt_last_error(&stderr, "не удалось скачать трек"));
    }
    find_cached_audio(dir, video_id).ok_or_else(|| "не удалось найти скачанный файл".to_string())
}

/// Asks yt-dlp for the direct, playable media url of a video (`-g`), without
/// downloading it. Uses the same client/format ladder as the downloader.
fn yt_direct_url(bin: &str, video_id: &str, cookies: Option<&str>) -> Result<String, String> {
    let runtime = js_runtime();
    let mut attempts: Vec<(Option<&str>, &str, Vec<String>)> = Vec::new();
    if let Some(path) = cookies {
        let mut extra = vec!["--cookies".to_string(), path.to_string()];
        extra.extend(solver_args(&runtime));
        attempts.push((None, "bestaudio/best", extra));
    }
    attempts.push((
        Some("android"),
        "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best",
        Vec::new(),
    ));
    attempts.push((Some("android"), "bestaudio/best", Vec::new()));
    if cookies.is_none() {
        attempts.push((None, "bestaudio/best", solver_args(&runtime)));
    }

    let mut last_error = "не удалось получить ссылку на поток".to_string();
    for (client, format, extra) in &attempts {
        match yt_url_once(bin, video_id, *client, format, extra) {
            Ok(url) => return Ok(url),
            Err(error) => last_error = error,
        }
    }
    Err(friendly_download_error(&last_error))
}

/// One `yt-dlp -g` run: prints the direct url instead of saving the file.
fn yt_url_once(
    bin: &str,
    video_id: &str,
    client: Option<&str>,
    format: &str,
    extra: &[String],
) -> Result<String, String> {
    let watch_url = format!("https://www.youtube.com/watch?v={video_id}");
    let mut command = Command::new(bin);
    command
        .arg("-g")
        .arg("-f")
        .arg(format)
        .arg("--no-playlist")
        .arg("--no-warnings");
    if let Some(client) = client {
        command
            .arg("--extractor-args")
            .arg(format!("youtube:player_client={client}"));
    }
    command.args(extra);
    let output = command
        .arg(&watch_url)
        .output()
        .map_err(|e| format!("не удалось запустить yt-dlp: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(yt_last_error(&stderr, "не удалось получить ссылку на поток"));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    stdout
        .lines()
        .rev()
        .find(|line| line.starts_with("http"))
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .ok_or_else(|| "yt-dlp не вернул ссылку".to_string())
}

/// Downloads the audio for a video into the app cache and returns its local path.
/// Cached files are reused, so a track is fetched only once. A saved sign-in with
/// a JS runtime is the reliable path; the android client needs no cookies and
/// still dodges the sign-in wall on many videos.
#[tauri::command]
async fn youtube_audio(
    app: AppHandle,
    video_id: String,
    cookies: Option<String>,
    limit_mb: Option<u64>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = youtube_audio_blocking(&app, video_id, cookies)?;
        // Keep the cache within budget after every fetch.
        if let Ok(dir) = media_dir(&app) {
            enforce_limit(&dir, limit_mb.unwrap_or(0).saturating_mul(1024 * 1024));
        }
        Ok(path)
    })
    .await
    .map_err(|e| format!("download task failed: {e}"))?
}

/// Blocking body of `youtube_audio`; kept off the main thread so the UI stays live.
fn youtube_audio_blocking(app: &AppHandle, video_id: String, cookies: Option<String>) -> Result<String, String> {
    if video_id.trim().is_empty() {
        return Err("Пустой идентификатор видео".to_string());
    }
    let bin = ytdlp()?;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("cannot resolve app data dir: {e}"))?
        .join("youtube");
    fs::create_dir_all(&dir).map_err(|e| format!("cannot create cache dir: {e}"))?;

    if let Some(found) = find_cached_audio(&dir, &video_id) {
        return Ok(found);
    }

    let runtime = js_runtime();
    let cookie = cookies.filter(|value| !value.trim().is_empty());

    let mut attempts: Vec<(Option<&str>, &str, Vec<String>)> = Vec::new();
    // Signed in: the default client with a JS runtime is what works today. (The
    // android client is skipped by yt-dlp whenever cookies are supplied.)
    if let Some(path) = cookie.as_deref() {
        let mut extra = vec!["--cookies".to_string(), path.to_string()];
        extra.extend(solver_args(&runtime));
        attempts.push((None, "bestaudio/best", extra));
    }
    // No cookies needed here; dodge the sign-in wall for most videos.
    attempts.push((Some("android"), "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best", Vec::new()));
    attempts.push((Some("android"), "bestaudio/best", Vec::new()));
    // Still nothing, and no sign-in saved: the default client plus the solver.
    if cookie.is_none() {
        attempts.push((None, "bestaudio/best", solver_args(&runtime)));
    }

    let mut last_error = "не удалось скачать трек".to_string();
    for (client, format, extra) in &attempts {
        match download_with(&bin, &dir, &video_id, *client, format, extra) {
            Ok(path) => return Ok(path),
            Err(error) => last_error = error,
        }
    }
    Err(friendly_download_error(&last_error))
}

// ---------------------------------------------------------------------------
// Sign in. Google blocks scripted logins, so the supported "account login" is
// cookies. Rather than making the listener export a cookies.txt, Magnetic opens a
// real YouTube sign-in window and reads its cookies back (Tauri exposes them,
// HttpOnly included), then writes the file yt-dlp expects.
// ---------------------------------------------------------------------------

const LOGIN_LABEL: &str = "youtube-login";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const LOGIN_URL: &str =
    "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F";

/// YouTube and Google own the cookies a signed-in session needs.
fn is_auth_domain(domain: &str) -> bool {
    let d = domain.trim_start_matches('.').to_ascii_lowercase();
    d == "youtube.com"
        || d.ends_with(".youtube.com")
        || d == "google.com"
        || d.ends_with(".google.com")
}

/// A signed-in YouTube session always carries one of these on its own domain.
/// Google-only cookies are not enough: yt-dlp needs the youtube.com session.
fn is_logged_in(cookies: &[Cookie<'static>]) -> bool {
    cookies.iter().any(|c| {
        !c.value().is_empty()
            && c.domain().is_some_and(|d| {
                let d = d.trim_start_matches('.').to_ascii_lowercase();
                d == "youtube.com" || d.ends_with(".youtube.com")
            })
            && matches!(c.name(), "LOGIN_INFO" | "SID" | "__Secure-1PSID" | "__Secure-3PSID")
    })
}

/// Renders the YouTube / Google cookies as a Netscape cookies.txt for yt-dlp.
fn netscape_cookies(cookies: &[Cookie<'static>]) -> String {
    let mut out = String::from("# Netscape HTTP Cookie File\n# Saved by Magnetic. Do not edit.\n");
    for c in cookies {
        let Some(domain) = c.domain() else { continue };
        if !is_auth_domain(domain) || c.value().is_empty() {
            continue;
        }
        // `cookie` strips the leading dot from `domain()`. Put it back for the
        // registrable domains sign-in uses, so the cookie reaches www.youtube.com
        // and not only the bare host.
        let (domain_col, subdomains) = if domain == "youtube.com" || domain == "google.com" {
            (format!(".{domain}"), "TRUE")
        } else {
            (domain.to_string(), "FALSE")
        };
        let path = c.path().unwrap_or("/");
        let secure = if c.secure().unwrap_or(false) { "TRUE" } else { "FALSE" };
        let expiry = c
            .expires_datetime()
            .map(|t| t.unix_timestamp().to_string())
            .unwrap_or_default();
        out.push_str(&format!(
            "{domain_col}\t{subdomains}\t{path}\t{secure}\t{expiry}\t{}\t{}\n",
            c.name(),
            c.value()
        ));
    }
    out
}

fn youtube_cookies_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("cannot resolve app data dir: {e}"))?
        .join("youtube");
    fs::create_dir_all(&dir).map_err(|e| format!("cannot create cache dir: {e}"))?;
    Ok(dir.join("cookies.txt"))
}

/// Blocking poll for the sign-in cookies. Must run off the main thread: on
/// Windows `cookies()` deadlocks in synchronous commands and event handlers.
fn poll_login(app: &AppHandle, label: &str) -> Result<Vec<Cookie<'static>>, String> {
    let deadline = Instant::now() + LOGIN_TIMEOUT;
    while Instant::now() < deadline {
        let Some(window) = app.get_webview_window(label) else {
            return Err("Окно входа закрыто".to_string());
        };
        if let Ok(cookies) = window.cookies() {
            if is_logged_in(&cookies) {
                return Ok(cookies);
            }
        }
        std::thread::sleep(Duration::from_millis(800));
    }
    Err("Вход не завершён за 15 минут".to_string())
}

/// Opens a YouTube sign-in window. Resolves with the cookies.txt path once the
/// listener is signed in, or an error if the window is closed / times out.
#[tauri::command]
async fn youtube_login(app: AppHandle) -> Result<String, String> {
    if app.get_webview_window(LOGIN_LABEL).is_some() {
        return Err("Окно входа уже открыто".to_string());
    }
    let url = LOGIN_URL.parse::<tauri::Url>().map_err(|_| "неверный адрес входа".to_string())?;
    let _window = WebviewWindowBuilder::new(&app, LOGIN_LABEL, WebviewUrl::External(url))
        .title("Вход в YouTube — Magnetic")
        .inner_size(500.0, 720.0)
        .center()
        .build()
        .map_err(|e| format!("не удалось открыть окно входа: {e}"))?;

    let poll_app = app.clone();
    let label = LOGIN_LABEL.to_string();
    let result = tauri::async_runtime::spawn_blocking(move || poll_login(&poll_app, &label))
        .await
        .map_err(|e| format!("ошибка ожидания входа: {e}"))?;

    if let Some(window) = app.get_webview_window(LOGIN_LABEL) {
        let _ = window.destroy();
    }

    let cookies = result?;
    let path = youtube_cookies_path(&app)?;
    fs::write(&path, netscape_cookies(&cookies)).map_err(|e| format!("не удалось сохранить cookies: {e}"))?;
    // Drop any cached YouTube data window so the next sync reloads the library
    // page inside the freshly signed-in session.
    if let Some(window) = app.get_webview_window(YT_DATA_LABEL) {
        let _ = window.destroy();
    }
    Ok(path.to_string_lossy().to_string())
}

/// Forgets the saved YouTube sign-in.
#[tauri::command]
fn youtube_logout(app: AppHandle) -> Result<(), String> {
    let path = youtube_cookies_path(&app)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("не удалось удалить cookies: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// YouTube library. The signed-in user's playlists are read from the rendered
// "Playlists" library page inside a hidden webview that shares the app's
// WebView2 profile (the same session the sign-in window established). Reading
// the rendered page sidesteps YouTube's InnerTube authorization, which rejects
// plain cookie requests from outside a page. Each playlist is then resolved
// into tracks by yt-dlp.
// ---------------------------------------------------------------------------

const YT_DATA_LABEL: &str = "youtube-data";

/// Library page. The extra params make YouTube skip its consent interstitial,
/// which otherwise replaces the page inside the webview.
const YT_LIBRARY_URL: &str = "https://www.youtube.com/feed/playlists?bpctr=9999999999&has_verified=1";

/// Runs a script inside the hidden youtube.com window, opened at the library page.
fn yt_run_script(app: &AppHandle, script: &str) -> Result<String, String> {
    let window = ensure_bridge_window(app, YT_DATA_LABEL, YT_LIBRARY_URL, "YouTube")?;
    // Virtualized grids need a real viewport to lay out their items, so keep the
    // window shown but parked off-screen while the page is scraped.
    let _ = window.set_position(tauri::PhysicalPosition::new(-4000, -4000));
    let _ = window.show();
    run_bridge_script(&window, script)
}

/// Scrapes the rendered playlist grid. The grid loads asynchronously and keeps
/// growing as it scrolls, so the script waits and scrolls before collecting.
const YT_MY_SCRIPT: &str = r#"
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(2500);
for (let i = 0; i < 4; i++) {
  window.scrollTo(0, document.body.scrollHeight);
  await sleep(1200);
}
const anchors = Array.from(document.querySelectorAll('a[href*="list="]'));
const out = [];
const seen = new Set();
for (const a of anchors) {
  const m = (a.getAttribute("href") || "").match(/[?&]list=([A-Za-z0-9_-]+)/);
  if (!m) continue;
  const id = m[1];
  if (!/^(PL|UU|LL|FL|OLAK)[A-Za-z0-9_-]*$/.test(id) || seen.has(id)) continue;
  seen.add(id);
  const title = (a.getAttribute("title") || a.getAttribute("aria-label") || a.textContent || "").trim();
  out.push({ id: id, title: title });
}
const signedOut = !!document.querySelector('a[href*="ServiceLogin"], a[href*="accounts.google.com/ServiceLogin"]');
return JSON.stringify({ title: document.title, signedOut: signedOut, total: anchors.length, items: out });
"#;

/// Pulls every playlist of the signed-in YouTube account into the library.
#[tauri::command]
async fn youtube_my_playlists(app: AppHandle, cookies: Option<String>) -> Result<Vec<YtPlaylist>, String> {
    let cookie = cookies.map(|c| c.trim().to_string()).filter(|c| !c.is_empty());
    tauri::async_runtime::spawn_blocking(move || {
        let raw = yt_run_script(&app, YT_MY_SCRIPT)?;
        let value: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| format!("не удалось разобрать ответ: {e}"))?;
        eprintln!(
            "[yt] page='{}' signedOut={} links={}",
            value.get("title").and_then(|v| v.as_str()).unwrap_or(""),
            value.get("signedOut").and_then(|v| v.as_bool()).unwrap_or(false),
            value.get("total").and_then(|v| v.as_u64()).unwrap_or(0),
        );
        let list = value
            .get("items")
            .and_then(|v| v.as_array())
            .ok_or_else(|| "не удалось прочитать список плейлистов".to_string())?;
        eprintln!("[yt] playlists found: {}", list.len());
        if list.is_empty() {
            return if value.get("signedOut").and_then(|v| v.as_bool()).unwrap_or(false) {
                Err("Войдите в аккаунт YouTube и повторите.".to_string())
            } else {
                Err("В аккаунте YouTube не найдено плейлистов.".to_string())
            };
        }
        let mut out = Vec::new();
        for item in list {
            let Some(id) = item.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                continue;
            };
            let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("");
            let url = format!("https://www.youtube.com/playlist?list={id}");
            match resolve_youtube_playlist_blocking(url, cookie.as_deref()) {
                Ok(mut playlist) => {
                    if !title.is_empty() {
                        playlist.title = title.to_string();
                    }
                    out.push(playlist);
                }
                Err(error) => eprintln!("[yt] cannot resolve playlist {id}: {error}"),
            }
        }
        if out.is_empty() {
            return Err("Плейлисты найдены, но ни один не удалось прочитать (нужен yt-dlp).".to_string());
        }
        Ok(out)
    })
    .await
    .map_err(|e| format!("youtube task failed: {e}"))?
}

// ---------------------------------------------------------------------------
// Yandex Music. Playlist metadata is read through the hidden in-app window so
// the listener's own session is used; audio is resolved there too, then cached
// under the same size budget as every other source.
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct YaTrack {
    id: String,
    title: String,
    artist: String,
    duration: f64,
    /// album id: the stream url is built from this pair, not from the playlist page
    album_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    thumb: Option<String>,
}

#[derive(Serialize)]
struct YaPlaylist {
    id: String,
    title: String,
    owner: String,
    /// the original playlist url, kept for display and re-imports
    url: String,
    tracks: Vec<YaTrack>,
}

fn is_ya_url(url: &str) -> bool {
    let Ok(parsed) = tauri::Url::parse(url) else { return false };
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    host.contains("music.yandex")
}

/// Browser user agent used for direct CDN requests.
const YA_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

fn ya_id(v: &serde_json::Value) -> Option<String> {
    match v {
        serde_json::Value::String(s) if !s.is_empty() => Some(s.clone()),
        serde_json::Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Maps a user-facing playlist link to the SPA API url that resolves it.
fn ya_api_playlist_url(link: &str) -> Result<String, String> {
    if !is_ya_url(link) {
        return Err("Это не похоже на ссылку Яндекс Музыки".to_string());
    }
    let parsed = tauri::Url::parse(link.trim()).map_err(|_| "Неверная ссылка".to_string())?;
    let segments: Vec<&str> = parsed
        .path()
        .trim_matches('/')
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    // the old numeric form: /users/{login}/playlists/{kind}
    if let Some(pos) = segments.iter().position(|s| *s == "playlists") {
        if pos >= 2 && segments[pos - 2] == "users" {
            if let Some(kind) = segments.get(pos + 1) {
                if kind.chars().all(|c| c.is_ascii_digit()) {
                    return Ok(format!(
                        "https://api.music.yandex.ru/users/{}/playlists/{kind}?resumeStream=false&richTracks=false",
                        segments[pos - 1]
                    ));
                }
            }
        }
    }
    // the new uuid form: /playlists/lk.…-…
    if let Some(pos) = segments.iter().position(|s| *s == "playlists") {
        if let Some(last) = segments.get(pos + 1) {
            return Ok(format!(
                "https://api.music.yandex.ru/playlist/{last}?resumeStream=false&richTracks=false"
            ));
        }
    }
    Err("Не понял ссылку. Пример: https://music.yandex.ru/playlists/lk.…".to_string())
}

/// The bridge script that resolves one playlist: playlist metadata plus track
/// details (title, artists, durations, albums, covers) in the listener's session.
fn ya_resolve_script(api_url: &str) -> String {
    format!(
        r#"
const API = "https://api.music.yandex.ru";
const H = {{ "X-Yandex-Music-Client": "YandexMusic/1.0", "Accept-Language": "ru" }};
const p = await (await fetch({api}, {{ credentials: "include", headers: H }})).json();
const pl = p.result;
if (!pl || !pl.title) throw new Error("плейлист не найден");
const ids = (pl.tracks ?? []).filter((t) => t.id && t.albumId).map((t) => t.id + ":" + t.albumId);
const details = [];
for (let i = 0; i < ids.length; i += 400) {{
  const r = await (await fetch(API + "/tracks", {{
    method: "POST",
    credentials: "include",
    headers: {{ ...H, "Content-Type": "application/x-www-form-urlencoded" }},
    body: "track-ids=" + encodeURIComponent(ids.slice(i, i + 400).join(",")),
  }})).json();
  details.push(...(r.result ?? []));
}}
const cover = String((pl.cover && pl.cover.uri) || pl.ogImage || "").replace("%%", "300x300");
return JSON.stringify({{
  kind: String(pl.kind ?? ""),
  uuid: String(pl.playlistUuid ?? ""),
  title: pl.title,
  owner: (pl.owner && (pl.owner.name || pl.owner.login)) || "Яндекс Музыка",
  cover: cover ? "https://" + cover : "",
  tracks: details.map((t) => ({{
    id: String(t.id),
    title: t.title || "Трек",
    artist: (t.artists ?? []).map((a) => a.name).join(", "),
    duration: (t.durationMs ?? 0) / 1000,
    albumId: String((t.albums && t.albums[0] && t.albums[0].id) ?? ""),
    thumb: t.coverUri ? "https://" + t.coverUri.replace("%%", "200x200") : "",
  }})),
}});
"#,
        api = serde_json::to_string(api_url).unwrap()
    )
}

/// Turns the bridge's JSON answer into our playlist shape.
fn ya_playlist_from_bridge(raw: &str, source_url: &str) -> Result<YaPlaylist, String> {
    let value: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("не удалось разобрать ответ Яндекса: {e}"))?;
    let tracks = value
        .get("tracks")
        .and_then(|t| t.as_array())
        .cloned()
        .unwrap_or_default();
    if tracks.is_empty() {
        return Err("В плейлисте не нашлось треков. Возможно, нужен вход в Яндекс Музыку.".to_string());
    }
    let mut out = Vec::new();
    for track in tracks {
        let id = ya_id(track.get("id").unwrap_or(&serde_json::Value::Null)).unwrap_or_default();
        if id.is_empty() {
            continue;
        }
        let album_id = ya_id(track.get("albumId").unwrap_or(&serde_json::Value::Null));
        out.push(YaTrack {
            id,
            title: track.get("title").and_then(|v| v.as_str()).unwrap_or("Трек").to_string(),
            artist: track.get("artist").and_then(|v| v.as_str()).unwrap_or("Яндекс Музыка").to_string(),
            duration: track.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0),
            album_id,
            thumb: track
                .get("thumb")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string()),
        });
    }
    if out.is_empty() {
        return Err("В плейлисте не нашлось треков. Возможно, нужен вход в Яндекс Музыку.".to_string());
    }
    Ok(YaPlaylist {
        id: value
            .get("uuid")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| {
                value
                    .get("kind")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty() && *s != "0")
                    .map(|s| s.to_string())
            })
            .unwrap_or_else(|| format!("ya{}", out[0].id)),
        title: value.get("title").and_then(|v| v.as_str()).unwrap_or("Плейлист Яндекс Музыки").to_string(),
        owner: value.get("owner").and_then(|v| v.as_str()).unwrap_or("Яндекс Музыка").to_string(),
        url: source_url.to_string(),
        tracks: out,
    })
}

/// Reads a Yandex Music playlist (any url format) without downloading anything.
/// Data is fetched inside the hidden Yandex window, so the session and the
/// fingerprint are exactly the ones the listener logged in with.
#[tauri::command]
async fn resolve_yandex_playlist(app: AppHandle, url: String, _cookies: Option<String>) -> Result<YaPlaylist, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let api_url = ya_api_playlist_url(&url)?;
        let raw = ya_run_script(&app, &ya_resolve_script(&api_url))?;
        ya_playlist_from_bridge(&raw, url.trim())
    })
    .await
    .map_err(|e| format!("resolve task failed: {e}"))?
}

// Yandex only serves the full file to an authorized API client. A plain cookie
// session (which the hidden window holds) is capped at a 30-second preview, so
// the listener's `Session_id` is exchanged for an OAuth token and every stream
// request is authorized with `Authorization: OAuth <token>`.
const YA_CLIENT_ID: &str = "23cabbbdc6cd418abb4b39c32c41195d";
const YA_CLIENT_SECRET: &str = "53bc75238f0c4d08a118e51fe9203300";
/// Yandex signs the CDN path as md5(salt + path-without-leading-slash + s).
const YA_MD5_SALT: &str = "XGRlBW9FXlekgbPrRHuSiA";

/// Reads the listener's Yandex `Session_id` from the hidden window, which shares
/// the app's WebView2 profile and therefore sees the cookies the sign-in wrote.
fn ya_session_id(app: &AppHandle) -> Result<String, String> {
    let window = ensure_bridge_window(app, YA_DATA_LABEL, "https://music.yandex.ru/", "Яндекс Музыка")?;
    let cookies = window.cookies().map_err(|e| format!("не удалось прочитать сессию: {e}"))?;
    cookies
        .into_iter()
        .find(|c| {
            c.name() == "Session_id"
                && !c.value().is_empty()
                && c.domain().is_some_and(|d| {
                    let d = d.trim_start_matches('.').to_ascii_lowercase();
                    d == "yandex.ru" || d.ends_with(".yandex.ru")
                })
        })
        .map(|c| c.value().to_string())
        .ok_or_else(|| "нет входа в Яндекс Музыку".to_string())
}

fn ya_token_cache() -> &'static Mutex<Option<String>> {
    static CACHE: OnceLock<Mutex<Option<String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

/// Exchanges the web session for an API access token and caches it. Only the
/// token unlocks the whole track; without it Yandex serves a preview.
fn ya_oauth_token(app: &AppHandle, refresh: bool) -> Result<String, String> {
    let cache = ya_token_cache();
    if !refresh {
        if let Some(token) = cache.lock().unwrap().clone() {
            return Ok(token);
        }
    }
    let session = ya_session_id(app)?;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("http: {e}"))?;
    let response = client
        .post("https://oauth.yandex.ru/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .header("Cookie", format!("Session_id={session}"))
        .body(format!(
            "grant_type=sessionid&client_id={YA_CLIENT_ID}&client_secret={YA_CLIENT_SECRET}&host=oauth.yandex.ru"
        ))
        .send()
        .map_err(|e| format!("не удалось получить доступ Яндекса: {e}"))?;
    let body = response.text().map_err(|e| e.to_string())?;
    let token = serde_json::from_str::<serde_json::Value>(&body)
        .ok()
        .and_then(|value| value.get("access_token").and_then(|v| v.as_str()).map(str::to_string))
        .filter(|token| !token.is_empty())
        .ok_or_else(|| format!("Яндекс не выдал доступ: {}", body.chars().take(160).collect::<String>()))?;
    *cache.lock().unwrap() = Some(token.clone());
    Ok(token)
}

/// Asks Yandex for the download variants, authorized by the token. Only variants
/// with `preview == false` are whole files; the highest bitrate among them wins.
fn ya_full_variant(
    client: &reqwest::blocking::Client,
    token: &str,
    album_id: &str,
    track_id: &str,
) -> Result<serde_json::Value, String> {
    let response = client
        .get(format!("https://api.music.yandex.ru/tracks/{track_id}:{album_id}/download-info"))
        .header("Authorization", format!("OAuth {token}"))
        .send()
        .map_err(|e| format!("Яндекс отклонил запрос потока: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Яндекс отклонил запрос потока (HTTP {})", response.status().as_u16()));
    }
    let body: serde_json::Value = response.json().map_err(|e| format!("не удалось разобрать ответ: {e}"))?;
    let variants = body.get("result").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let mut full: Vec<serde_json::Value> = variants
        .into_iter()
        .filter(|variant| !variant.get("preview").and_then(|p| p.as_bool()).unwrap_or(false))
        .collect();
    full.sort_by_key(|variant| std::cmp::Reverse(variant.get("bitrateInKbps").and_then(|b| b.as_i64()).unwrap_or(0)));
    full.into_iter().next().ok_or_else(|| "нет полной версии трека".to_string())
}

/// Turns a download variant into the signed CDN url the player can stream.
fn ya_cdn_url(
    client: &reqwest::blocking::Client,
    token: &str,
    variant: &serde_json::Value,
    track_id: &str,
) -> Result<String, String> {
    let download_url = variant
        .get("downloadInfoUrl")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "нет адреса потока".to_string())?;
    let response = client
        .get(format!("{download_url}&format=json"))
        .header("Authorization", format!("OAuth {token}"))
        .send()
        .map_err(|e| format!("Яндекс не отдал адрес потока: {e}"))?;
    let meta: serde_json::Value = response.json().map_err(|e| format!("не удалось разобрать ответ: {e}"))?;
    let host = meta.get("host").and_then(|v| v.as_str()).ok_or_else(|| "нет хоста".to_string())?;
    let path = meta.get("path").and_then(|v| v.as_str()).ok_or_else(|| "нет пути".to_string())?;
    let ts = meta.get("ts").and_then(|v| v.as_str()).unwrap_or("");
    let s = meta.get("s").and_then(|v| v.as_str()).unwrap_or("");
    // Using Yandex's exact signing recipe is what makes the CDN accept the
    // stream; any other combination is rejected as a forged request.
    let signed = format!("{YA_MD5_SALT}{}{s}", path.strip_prefix('/').unwrap_or(path));
    let hash = format!("{:x}", md5::compute(signed));
    Ok(format!("https://{host}/get-mp3/{hash}/{ts}{path}?track-id={track_id}"))
}

/// Resolves the signed, direct CDN url of a Yandex track through the authorized
/// API route, so the whole file is streamed from the CDN instead of a preview.
fn ya_direct_url(app: &AppHandle, album_id: &str, track_id: &str) -> Result<String, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("http: {e}"))?;
    let token = ya_oauth_token(app, false)?;
    match ya_full_variant(&client, &token, album_id, track_id) {
        Ok(variant) => ya_cdn_url(&client, &token, &variant, track_id),
        Err(first) => {
            // A cached token can go stale; mint a fresh one once before failing.
            let fresh = ya_oauth_token(app, true)?;
            match ya_full_variant(&client, &fresh, album_id, track_id) {
                Ok(variant) => ya_cdn_url(&client, &fresh, &variant, track_id),
                Err(_) => Err(first),
            }
        }
    }
}

/// Downloads one Yandex Music track into the shared size-budgeted cache and
/// returns its local path. The signed stream url is resolved inside the hidden
/// Yandex window; the file itself comes from the CDN (it serves plain clients).
#[tauri::command]
async fn yandex_audio(
    app: AppHandle,
    album_id: String,
    track_id: String,
    _cookies: Option<String>,
    limit_mb: Option<u64>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if album_id.trim().is_empty() {
            return Err("Нет данных для воспроизведения трека".to_string());
        }
        let dir = media_dir(&app)?;
        let key = format!("ya-{track_id}");
        if let Some(found) = find_cached_audio(&dir, &key) {
            return Ok(found);
        }
        let direct = ya_direct_url(&app, &album_id, &track_id)?;

        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|e| e.to_string())?;
        let bytes = client
            .get(&direct)
            .header("User-Agent", YA_UA)
            .send()
            .map_err(|e| format!("не удалось скачать трек: {e}"))?
            .error_for_status()
            .map_err(|e| format!("Яндекс вернул ошибку: {e}"))?
            .bytes()
            .map_err(|e| format!("не удалось прочитать трек: {e}"))?;
        let dest = dir.join(format!("{key}.mp3"));
        fs::write(&dest, &bytes).map_err(|e| format!("не удалось сохранить трек: {e}"))?;
        enforce_limit(&dir, limit_mb.unwrap_or(0).saturating_mul(1024 * 1024));
        Ok(dest.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("download task failed: {e}"))?
}

/* ---------- track lyrics ---------- */

#[derive(Serialize, Clone)]
struct TrackLyrics {
    text: String,
    synced: bool,
}

/// Lyrics are looked up on LRCLIB, which is open, keyless and often carries
/// time-synced LRC for the same tracks the listener imports. Answers are cached
/// for the session, including "not found", so a track is only asked about once.
static LYRICS_CACHE: OnceLock<Mutex<HashMap<String, Option<TrackLyrics>>>> = OnceLock::new();

fn lyrics_cache() -> &'static Mutex<HashMap<String, Option<TrackLyrics>>> {
    LYRICS_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn norm_text(value: &str) -> String {
    value
        .to_lowercase()
        .replace('ё', "е")
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// YouTube uploaders are named "Artist - Topic"; the lyrics databases are not.
fn clean_artist_name(value: &str) -> String {
    let mut name = value.trim().to_string();
    for suffix in [" - Topic", " – Topic", " - topic"] {
        if name.ends_with(suffix) {
            name.truncate(name.len() - suffix.len());
        }
    }
    name.trim().to_string()
}

/// Multi-artist credits ("A, B & C") usually live under the first name online.
fn first_artist(value: &str) -> String {
    let cut = value.split([',', ';', '&']).next().unwrap_or(value);
    cut.split(" feat. ").next().unwrap_or(cut).trim().to_string()
}

/// Drops the noise that streaming credits carry but lyrics databases do not:
/// "(prod. by …)", "[Remix]", " - Slowed + Reverb", "feat. …".
fn clean_title(value: &str) -> String {
    let mut text = value.trim().to_string();
    if let Some(pos) = text.find(['(', '[']) {
        text.truncate(pos);
    }
    let lower = text.to_lowercase();
    for sep in [" - ", " – "] {
        if let Some(pos) = lower.rfind(sep) {
            let tail = &lower[pos + sep.len()..];
            if ["remix", "slowed", "sped", "bass", "prod", "instrumental", "version", "edit", "live"]
                .iter()
                .any(|key| tail.contains(key))
            {
                text.truncate(pos);
            }
        }
    }
    let lower = text.to_lowercase();
    if let Some(pos) = [" feat. ", " ft. ", " при уч. "]
        .iter()
        .filter_map(|needle| lower.find(needle))
        .min()
    {
        text.truncate(pos);
    }
    text.trim().trim_matches('-').trim().to_string()
}

fn has_cyrillic(value: &str) -> bool {
    value
        .chars()
        .any(|c| ('а'..='я').contains(&c) || ('А'..='Я').contains(&c) || c == 'ё' || c == 'Ё')
}

/// Simple ru→lat transliteration, used only as a last-ditch search query for
/// tracks whose database entry is written in Latin letters.
fn translit(value: &str) -> String {
    let table: &[(char, &str)] = &[
        ('а', "a"), ('б', "b"), ('в', "v"), ('г', "g"), ('д', "d"), ('е', "e"), ('ё', "e"),
        ('ж', "zh"), ('з', "z"), ('и', "i"), ('й', "y"), ('к', "k"), ('л', "l"), ('м', "m"),
        ('н', "n"), ('о', "o"), ('п', "p"), ('р', "r"), ('с', "s"), ('т', "t"), ('у', "u"),
        ('ф', "f"), ('х', "kh"), ('ц', "ts"), ('ч', "ch"), ('ш', "sh"), ('щ', "shch"),
        ('ъ', ""), ('ы', "y"), ('ь', ""), ('э', "e"), ('ю', "yu"), ('я', "ya"),
    ];
    value
        .chars()
        .map(|c| {
            let lower = c.to_lowercase().next().unwrap_or(c);
            match table.iter().find(|(ch, _)| *ch == lower).map(|(_, latin)| *latin) {
                Some(latin) => {
                    if c.is_uppercase() {
                        let mut chars = latin.chars();
                        match chars.next() {
                            Some(first) => {
                                let mut out = first.to_uppercase().to_string();
                                out.push_str(chars.as_str());
                                out
                            }
                            None => String::new(),
                        }
                    } else {
                        latin.to_string()
                    }
                }
                None => c.to_string(),
            }
        })
        .collect()
}

enum LyricsMatch {
    Found(TrackLyrics),
    Instrumental,
    None,
}

/// Picks the closest match from an LRCLIB search response: titles are compared
/// after cleaning, and when durations are known they must be within a few seconds.
fn pick_lyrics(candidates: &serde_json::Value, artist: &str, title: &str, duration: f64) -> LyricsMatch {
    let Some(items) = candidates.as_array() else {
        return LyricsMatch::None;
    };
    let want_title = norm_text(&clean_title(title));
    let want_artist = norm_text(&clean_artist_name(artist));
    let mut best: Option<(f64, &serde_json::Value)> = None;

    for item in items {
        let track = norm_text(&clean_title(
            item.get("trackName").and_then(|v| v.as_str()).unwrap_or(""),
        ));
        if !track.is_empty()
            && !want_title.is_empty()
            && track != want_title
            && !track.contains(&want_title)
            && !want_title.contains(&track)
        {
            continue;
        }
        let by = norm_text(&clean_artist_name(
            item.get("artistName").and_then(|v| v.as_str()).unwrap_or(""),
        ));
        let dur = item.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let dur_diff = if duration > 1.0 && dur > 1.0 { (dur - duration).abs() } else { 0.0 };
        if duration > 1.0 && dur > 1.0 && dur_diff > 12.0 {
            continue;
        }
        let mut score = dur_diff;
        if !by.is_empty()
            && !want_artist.is_empty()
            && by != want_artist
            && !by.contains(&want_artist)
            && !want_artist.contains(&by)
        {
            score += 30.0;
        }
        if best.is_none_or(|(current, _)| score < current) {
            best = Some((score, item));
        }
    }

    let Some((_, item)) = best else {
        return LyricsMatch::None;
    };
    if let Some(lrc) = item
        .get("syncedLyrics")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        return LyricsMatch::Found(TrackLyrics {
            text: lrc.to_string(),
            synced: true,
        });
    }
    if let Some(plain) = item
        .get("plainLyrics")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        return LyricsMatch::Found(TrackLyrics {
            text: plain.to_string(),
            synced: false,
        });
    }
    if item.get("instrumental").and_then(|v| v.as_bool()).unwrap_or(false) {
        return LyricsMatch::Instrumental;
    }
    LyricsMatch::None
}

fn lrclib_search(
    client: &reqwest::blocking::Client,
    params: &[(&str, &str)],
    artist: &str,
    title: &str,
    expected_duration: f64,
) -> LyricsMatch {
    let Ok(response) = client
        .get("https://lrclib.net/api/search")
        .query(params)
        .send()
    else {
        return LyricsMatch::None;
    };
    if !response.status().is_success() {
        return LyricsMatch::None;
    }
    let Ok(value) = response.json::<serde_json::Value>() else {
        return LyricsMatch::None;
    };
    pick_lyrics(&value, artist, title, expected_duration)
}

/// Looks up the lyrics for the playing track. Returns the text plus whether it
/// carries LRC timestamps, so the player can highlight the current line.
#[tauri::command]
async fn track_lyrics(
    artist: String,
    title: String,
    _album: Option<String>,
    duration: f64,
    force: Option<bool>,
) -> Result<TrackLyrics, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let key = format!(
            "{}|{}|{}",
            artist.to_lowercase(),
            title.to_lowercase(),
            duration.round() as i64
        );
        if !force.unwrap_or(false) {
            if let Some(cached) = lyrics_cache()
                .lock()
                .map_err(|_| "кэш текстов занят".to_string())?
                .get(&key)
                .cloned()
            {
                return cached.ok_or_else(|| "Текст не найден".to_string());
            }
        }

        let artist = clean_artist_name(&artist);
        let title = clean_title(&title);
        if title.is_empty() {
            return Err("Нет названия трека".to_string());
        }

        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent("Magnetic/0.1 (desktop music player)")
            .build()
            .map_err(|e| e.to_string())?;

        let mut instrumental = false;
        let mut attempt = |params: &[(&str, &str)], expected: f64| -> Option<TrackLyrics> {
            match lrclib_search(&client, params, &artist, &title, expected) {
                LyricsMatch::Found(lyrics) => Some(lyrics),
                LyricsMatch::Instrumental => {
                    instrumental = true;
                    None
                }
                LyricsMatch::None => None,
            }
        };

        let mut found = attempt(&[("artist_name", &artist), ("track_name", &title)], duration);
        if found.is_none() {
            // Different masters/edits of the same song are common: retry without
            // tying the match to the exact duration.
            found = attempt(&[("artist_name", &artist), ("track_name", &title)], 0.0);
        }
        let short_artist = first_artist(&artist);
        if found.is_none() && short_artist != artist {
            found = attempt(&[("artist_name", &short_artist), ("track_name", &title)], 0.0);
        }
        if found.is_none() {
            let query = format!("{artist} {title}");
            found = attempt(&[("q", &query)], 0.0);
        }
        if found.is_none() && (has_cyrillic(&artist) || has_cyrillic(&title)) {
            let query = format!("{} {}", translit(&artist), translit(&title));
            found = attempt(&[("q", &query)], 0.0);
        }

        lyrics_cache()
            .lock()
            .map_err(|_| "кэш текстов занят".to_string())?
            .insert(key, found.clone());

        match found {
            Some(lyrics) => Ok(lyrics),
            None if instrumental => Err("Инструментал".to_string()),
            None => Err("Текст не найден".to_string()),
        }
    })
    .await
    .map_err(|e| format!("lyrics task failed: {e}"))?
}

/* ---------- yandex search & my wave ---------- */

fn ya_track_from_json(track: &serde_json::Value) -> Option<YaTrack> {
    let id = ya_id(track.get("id")?)?;
    if id.is_empty() {
        return None;
    }
    let album_id = track
        .get("albums")
        .and_then(|v| v.as_array())
        .and_then(|list| list.first())
        .and_then(|album| album.get("id"))
        .and_then(ya_id);
    let artist = track
        .get("artists")
        .and_then(|v| v.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                .collect::<Vec<_>>()
                .join(", ")
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Яндекс Музыка".to_string());
    let thumb = track
        .get("coverUri")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|uri| format!("https://{}", uri.replace("%%", "400x400")));
    Some(YaTrack {
        id,
        title: track.get("title").and_then(|v| v.as_str()).unwrap_or("Трек").to_string(),
        artist,
        duration: track.get("durationMs").and_then(|v| v.as_f64()).unwrap_or(0.0) / 1000.0,
        album_id,
        thumb,
    })
}

fn ya_tracks_from_bridge(raw: &str) -> Result<Vec<YaTrack>, String> {
    let value: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("не удалось разобрать ответ Яндекса: {e}"))?;
    Ok(value
        .as_array()
        .map(|list| list.iter().filter_map(ya_track_from_json).collect())
        .unwrap_or_default())
}

/// A catalogue search executed inside the listener's Yandex session. When the
/// query names an artist, that artist's own tracks are placed at the very top —
/// otherwise Yandex's track matching returns loosely related songs first.
fn ya_search_script(query: &str) -> String {
    format!(
        r#"
const API = "https://api.music.yandex.ru";
const H = {{ "x-yandex-music-client": "YandexMusicWebNext/1.0.0", "x-requested-with": "XMLHttpRequest" }};
const q = {query};
const norm = (value) => (value || "").toLowerCase().replace(/[^0-9a-zа-яё]+/gi, "");
const needle = norm(q);
const search = await (await fetch(API + "/search?text=" + encodeURIComponent(q) + "&type=all&page=0&nocorrect=false", {{ credentials: "include", headers: H }})).json();
const result = search.result || {{}};
const seen = new Set();
const out = [];
const push = (track) => {{
  if (!track) return;
  const id = String(track.id || "");
  if (!id || seen.has(id)) return;
  seen.add(id);
  out.push(track);
}};
// If the query names an artist, its own tracks belong at the very top.
const artists = ((result.artists || {{}}).results) || [];
const artist = needle && artists.find((a) => {{
  const name = norm(a.name);
  return name && (name === needle || name.includes(needle) || needle.includes(name));
}});
if (artist && artist.id) {{
  try {{
    const at = await (await fetch(API + "/artists/" + artist.id + "/tracks?page=0&page-size=30", {{ credentials: "include", headers: H }})).json();
    for (const track of (((at.result || {{}}).tracks) || [])) push(track);
  }} catch (error) {{}}
}}
for (const track of (((result.tracks || {{}}).results) || [])) push(track);
return JSON.stringify(out.slice(0, 30));
"#,
        query = serde_json::to_string(query).unwrap()
    )
}

/// Collects a radio wave from the rotor. Each `/tracks` call returns the same
/// "now" batch until the station is advanced, so every batch is reported as
/// played (`trackFinished`) before the next one is requested — that is what
/// makes Yandex's wave endless. `batches` controls how many fresh batches to
/// stack. The station's character (familiar ↔ unfamiliar) is set first.
fn ya_wave_script(station: &str, diversity: Option<&str>, batches: u32, exclude: &[String]) -> String {
    let settings = diversity
        .map(|value| {
            format!(
                r#"
try {{
  await fetch(API + "/rotor/station/" + encodeURIComponent(station) + "/settings2", {{
    method: "POST",
    credentials: "include",
    headers: {{ ...H, "content-type": "application/json" }},
    body: JSON.stringify({{ diversity: {value} }}),
  }});
}} catch (error) {{}}
"#,
                value = serde_json::to_string(value).unwrap()
            )
        })
        .unwrap_or_default();
    format!(
        r#"
const API = "https://api.music.yandex.ru";
const H = {{ "x-yandex-music-client": "YandexMusicWebNext/1.0.0", "x-requested-with": "XMLHttpRequest" }};
const station = {station};
const batches = {batches};
const skip = new Set({exclude});
{settings}
const base = API + "/rotor/station/" + encodeURIComponent(station);
const seen = new Set();
const out = [];
for (let i = 0; i < batches; i++) {{
  const r = await (await fetch(base + "/tracks?settings2=true", {{ credentials: "include", headers: H }})).json();
  const seq = ((r.result || {{}}).sequence) || [];
  if (!seq.length) break;
  const batchId = (r.result || {{}}).batchId || null;
  const played = [];
  for (const item of seq) {{
    const t = item && item.track;
    if (!t) continue;
    const id = String(t.id || "");
    if (!id) continue;
    const seconds = Math.max(1, Math.round((t.durationMs || 180000) / 1000));
    played.push({{ trackId: id, totalPlayedSeconds: seconds }});
    if (seen.has(id) || skip.has(id)) continue;
    seen.add(id);
    out.push(t);
  }}
  // Report the batch as played so the station actually advances to new tracks.
  await Promise.all(played.map((f) => fetch(base + "/feedback", {{
    method: "POST",
    credentials: "include",
    headers: {{ ...H, "content-type": "application/json" }},
    body: JSON.stringify({{ type: "trackFinished", trackId: f.trackId, batchId, timestamp: new Date().toISOString(), totalPlayedSeconds: f.totalPlayedSeconds }}),
  }}).catch(() => {{}})));
}}
return JSON.stringify(out);
"#,
        station = serde_json::to_string(station).unwrap(),
        batches = batches,
        exclude = serde_json::to_string(exclude).unwrap(),
    )
}

/// Finds tracks across the whole Yandex catalogue, not just imported playlists.
#[tauri::command]
async fn yandex_search(app: AppHandle, query: String) -> Result<Vec<YaTrack>, String> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let raw = ya_run_script(&app, &ya_search_script(&query))?;
        ya_tracks_from_bridge(&raw)
    })
    .await
    .map_err(|e| format!("search task failed: {e}"))?
}

/// My Wave from Yandex; `seed` turns it into a radio around one track,
/// `diversity` picks the station's character ("discover", "favorite", …) and
/// `batches` how many 5-track batches to stack (each advances the station).
#[tauri::command]
async fn yandex_wave(
    app: AppHandle,
    seed: Option<String>,
    diversity: Option<String>,
    batches: Option<u32>,
    exclude: Option<Vec<String>>,
) -> Result<Vec<YaTrack>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let seed = seed
            .map(|id| id.trim().to_string())
            .filter(|id| !id.is_empty());
        let station = seed
            .map(|id| format!("track:{id}"))
            .unwrap_or_else(|| "user:onyourwave".to_string());
        let diversity = diversity
            .map(|value| value.trim().to_lowercase())
            .filter(|value| ["default", "discover", "favorite", "popular"].contains(&value.as_str()));
        let batches = batches.unwrap_or(2).clamp(1, 8);
        let exclude = exclude.unwrap_or_default();
        // A personal wave can change its character; a track station keeps its own.
        let script = ya_wave_script(
            &station,
            if station.starts_with("user:") { diversity.as_deref() } else { None },
            batches,
            &exclude,
        );
        let raw = ya_run_script(&app, &script)?;
        ya_tracks_from_bridge(&raw)
    })
    .await
    .map_err(|e| format!("wave task failed: {e}"))?
}

// Sign in. Same cookie capture as YouTube, pointed at Yandex Passport.

const YA_LOGIN_LABEL: &str = "yandex-login";
const YA_LOGIN_URL: &str =
    "https://passport.yandex.ru/auth?retpath=https%3A%2F%2Fmusic.yandex.ru%2F";

fn is_ya_auth_domain(domain: &str) -> bool {
    let d = domain.trim_start_matches('.').to_ascii_lowercase();
    d == "yandex.ru"
        || d.ends_with(".yandex.ru")
        || d == "yandex.net"
        || d.ends_with(".yandex.net")
        || d == "yandex.com"
        || d.ends_with(".yandex.com")
}

/// A signed-in Yandex session carries a Session_id on its own domains.
fn is_ya_logged_in(cookies: &[Cookie<'static>]) -> bool {
    cookies.iter().any(|c| {
        !c.value().is_empty()
            && c.domain().is_some_and(|d| {
                let d = d.trim_start_matches('.').to_ascii_lowercase();
                d == "yandex.ru" || d.ends_with(".yandex.ru") || d == "music.yandex.net" || d.ends_with(".music.yandex.net")
            })
            && matches!(c.name(), "Session_id" | "yandex_login")
    })
}

/// Netscape cookies.txt for yt-dlp, keeping only the domains a sign-in needs.
fn ya_netscape_cookies(cookies: &[Cookie<'static>]) -> String {
    let mut out = String::from("# Netscape HTTP Cookie File\n# Saved by Magnetic. Do not edit.\n");
    for c in cookies {
        let Some(domain) = c.domain() else { continue };
        if !is_ya_auth_domain(domain) || c.value().is_empty() {
            continue;
        }
        let bare = domain.trim_start_matches('.');
        let (domain_col, subdomains) = if bare == "yandex.ru" || bare == "yandex.net" {
            (format!(".{bare}"), "TRUE")
        } else {
            (domain.to_string(), "FALSE")
        };
        let path = c.path().unwrap_or("/");
        let secure = if c.secure().unwrap_or(false) { "TRUE" } else { "FALSE" };
        let expiry = c
            .expires_datetime()
            .map(|t| t.unix_timestamp().to_string())
            .unwrap_or_default();
        out.push_str(&format!(
            "{domain_col}\t{subdomains}\t{path}\t{secure}\t{expiry}\t{}\t{}\n",
            c.name(),
            c.value()
        ));
    }
    out
}

fn ya_cookies_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("cannot resolve app data dir: {e}"))?
        .join("yandex");
    fs::create_dir_all(&dir).map_err(|e| format!("cannot create cache dir: {e}"))?;
    Ok(dir.join("cookies.txt"))
}

// ---------------------------------------------------------------------------
// Data bridge. Yandex's anti-bot bounces plain HTTP clients, so playlist data is
// fetched inside a hidden webview that shares the app's WebView2 profile: same
// origin, same cookies, same fingerprint as the session the listener logged in
// with. Scripts are sent there with `eval` and answer through `ya_bridge`.
// ---------------------------------------------------------------------------

use std::collections::HashMap;
use std::sync::{Condvar, OnceLock};

struct BridgeState {
    slots: Mutex<HashMap<String, Option<Result<String, String>>>>,
    cv: Condvar,
}

fn bridge_state() -> &'static BridgeState {
    static BRIDGE: OnceLock<BridgeState> = OnceLock::new();
    BRIDGE.get_or_init(|| BridgeState {
        slots: Mutex::new(HashMap::new()),
        cv: Condvar::new(),
    })
}

const YA_DATA_LABEL: &str = "yandex-data";

/// Injected into the hidden Yandex window. `__magneticFetch` runs a script that
/// receives `fetch` as its argument and reports the string result back to Rust.
const YA_BRIDGE_BOOT: &str = r#"
window.__magneticFetch = (id, script) => {
  const report = (ok, value) => {
    window.__TAURI_INTERNALS__.invoke("ya_bridge", {
      id: String(id),
      ok: ok === true,
      data: String(value == null ? "" : value),
    }).catch(() => {});
  };
  try {
    Promise.resolve()
      .then(() => new Function("fetch", "return (async () => {\n" + script + "\n})()")(window.fetch.bind(window)))
      .then((value) => report(true, value))
      .catch((error) => report(false, (error && error.message) || error));
  } catch (error) {
    report(false, (error && error.message) || error);
  }
};
"#;

#[tauri::command]
fn ya_bridge(id: String, ok: bool, data: String) {
    let state = bridge_state();
    let mut slots = state.slots.lock().unwrap();
    slots.insert(id, Some(if ok { Ok(data) } else { Err(data) }));
    state.cv.notify_all();
}

/// Opens (once) a hidden window that hosts the bridge script. It shares the
/// WebView2 profile, so the listener's sign-in and fingerprint are alive in it.
fn ensure_bridge_window(
    app: &AppHandle,
    label: &str,
    url: &str,
    title: &str,
) -> Result<tauri::WebviewWindow, String> {
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| "окно занято".to_string())?;
    if let Some(window) = app.get_webview_window(label) {
        return Ok(window);
    }
    let parsed = url.parse::<tauri::Url>().map_err(|_| "неверный адрес".to_string())?;
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::External(parsed))
        .title(title)
        .inner_size(1000.0, 760.0)
        .visible(false)
        .initialization_script(YA_BRIDGE_BOOT)
        .build()
        .map_err(|e| format!("не удалось открыть окно: {e}"))?;
    std::thread::sleep(Duration::from_millis(3000));
    Ok(window)
}

/// Runs a fetch-based script inside a bridge window and returns its string
/// result. The script body receives `fetch` as its argument.
fn run_bridge_script(window: &tauri::WebviewWindow, script: &str) -> Result<String, String> {
    let id = format!(
        "m{:016x}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let state = bridge_state();
    state.slots.lock().unwrap().insert(id.clone(), None);

    let js = format!(
        "window.__magneticFetch({}, {});",
        serde_json::to_string(&id).unwrap(),
        serde_json::to_string(script).unwrap()
    );
    window.eval(&js).map_err(|e| format!("не удалось выполнить запрос: {e}"))?;

    let deadline = Instant::now() + Duration::from_secs(180);
    let result = {
        let mut slots = state.slots.lock().unwrap();
        loop {
            if let Some(Some(result)) = slots.get(&id) {
                break result.clone();
            }
            let remaining = match deadline.checked_duration_since(Instant::now()) {
                Some(remaining) => remaining,
                None => return Err("источник не ответил вовремя".to_string()),
            };
            let (guard, _) = state.cv.wait_timeout(slots, remaining).map_err(|e| e.to_string())?;
            slots = guard;
        }
    };
    state.slots.lock().unwrap().remove(&id);
    result
}

/// Runs a fetch-based script inside the hidden Yandex window.
fn ya_run_script(app: &AppHandle, script: &str) -> Result<String, String> {
    let window = ensure_bridge_window(app, YA_DATA_LABEL, "https://music.yandex.ru/", "Яндекс Музыка")?;
    run_bridge_script(&window, script)
}

/// Opens the hidden Yandex window and reports what the session inside sees.
/// Used for diagnostics.
#[tauri::command]
async fn yandex_probe(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let script = r#"
const r = await fetch("https://music.yandex.ru/", { credentials: "include" });
const html = await r.text();
return JSON.stringify({
  status: r.status,
  length: html.length,
  auth: html.includes("passport.yandex.ru/auth"),
});
"#;
        ya_run_script(&app, script)
    })
    .await
    .map_err(|e| format!("probe failed: {e}"))?
}

fn poll_ya_login(app: &AppHandle) -> Result<Vec<Cookie<'static>>, String> {
    let deadline = Instant::now() + LOGIN_TIMEOUT;
    while Instant::now() < deadline {
        let Some(window) = app.get_webview_window(YA_LOGIN_LABEL) else {
            return Err("Окно входа закрыто".to_string());
        };
        if let Ok(cookies) = window.cookies() {
            if is_ya_logged_in(&cookies) {
                return Ok(cookies);
            }
        }
        std::thread::sleep(Duration::from_millis(800));
    }
    Err("Вход не завершён за 15 минут".to_string())
}

/// Opens a Yandex sign-in window. Resolves with the cookies.txt path once signed in.
#[tauri::command]
async fn yandex_login(app: AppHandle) -> Result<String, String> {
    if app.get_webview_window(YA_LOGIN_LABEL).is_some() {
        return Err("Окно входа уже открыто".to_string());
    }
    let url = YA_LOGIN_URL.parse::<tauri::Url>().map_err(|_| "неверный адрес входа".to_string())?;
    let _window = WebviewWindowBuilder::new(&app, YA_LOGIN_LABEL, WebviewUrl::External(url))
        .title("Вход в Яндекс Музыку — Magnetic")
        .inner_size(500.0, 720.0)
        .center()
        .build()
        .map_err(|e| format!("не удалось открыть окно входа: {e}"))?;

    let poll_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || poll_ya_login(&poll_app))
        .await
        .map_err(|e| format!("ошибка ожидания входа: {e}"))?;

    if let Some(window) = app.get_webview_window(YA_LOGIN_LABEL) {
        let _ = window.destroy();
    }

    let cookies = result?;
    let path = ya_cookies_path(&app)?;
    fs::write(&path, ya_netscape_cookies(&cookies)).map_err(|e| format!("не удалось сохранить cookies: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

/// Forgets the saved Yandex sign-in.
#[tauri::command]
fn yandex_logout(app: AppHandle) -> Result<(), String> {
    *ya_token_cache().lock().unwrap() = None;
    let path = ya_cookies_path(&app)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("не удалось удалить cookies: {e}"))?;
    }
    Ok(())
}

/// The bridge script that picks up every playlist of the signed-in user, fully
/// resolved (titles, tracks, covers).
const YA_MY_SCRIPT: &str = r#"
const API = "https://api.music.yandex.ru";
const H = { "X-Yandex-Music-Client": "YandexMusic/1.0", "Accept-Language": "ru" };
const me = await (await fetch(API + "/account/about", { credentials: "include", headers: H })).json();
const uid = me.result?.uid;
if (!uid) throw new Error("нет входа в Яндекс Музыку");
const list = await (await fetch(API + "/users/" + uid + "/playlists/list", { credentials: "include", headers: H })).json();
const pls = [...(list.result ?? [])];
// The list endpoint skips the built-in "Мне нравится" playlist; add it by kind.
if (!pls.some((p) => Number(p.kind) === 3)) {
  try {
    const fav = (await (await fetch(API + "/users/" + uid + "/playlists/3", { credentials: "include", headers: H })).json()).result;
    if (fav && fav.title) pls.unshift(fav);
  } catch (e) {}
}
const out = [];
for (const pl of pls) {
  const uuid = pl.playlistUuid;
  const isFav = Number(pl.kind) === 3;
  const api = isFav
    ? API + "/users/" + uid + "/playlists/3?resumeStream=false&richTracks=false"
    : uuid
      ? API + "/playlist/" + uuid + "?resumeStream=false&richTracks=false"
      : API + "/users/" + uid + "/playlists/" + pl.kind + "?resumeStream=false&richTracks=false";
  let full = null;
  try {
    full = (await (await fetch(api, { credentials: "include", headers: H })).json()).result;
  } catch (e) {
    continue;
  }
  if (!full || !full.title) continue;
  const ids = (full.tracks ?? []).filter((t) => t.id && t.albumId).map((t) => t.id + ":" + t.albumId);
  const details = [];
  for (let i = 0; i < ids.length; i += 400) {
    const r = await (await fetch(API + "/tracks", {
      method: "POST",
      credentials: "include",
      headers: { ...H, "Content-Type": "application/x-www-form-urlencoded" },
      body: "track-ids=" + encodeURIComponent(ids.slice(i, i + 400).join(",")),
    })).json();
    details.push(...(r.result ?? []));
  }
  const cover = String((full.cover && full.cover.uri) || full.ogImage || "").replace("%%", "300x300");
  out.push({
    kind: String(full.kind ?? ""),
    uuid: uuid || "",
    url: isFav
      ? "https://music.yandex.ru/users/" + uid + "/playlists/3"
      : uuid
        ? "https://music.yandex.ru/playlists/" + uuid
        : "https://music.yandex.ru/playlists/" + full.kind,
    title: full.title,
    owner: (full.owner && (full.owner.name || full.owner.login)) || "Яндекс Музыка",
    cover: cover ? "https://" + cover : "",
    tracks: details.map((t) => ({
      id: String(t.id),
      title: t.title || "Трек",
      artist: (t.artists ?? []).map((a) => a.name).join(", "),
      duration: (t.durationMs ?? 0) / 1000,
      albumId: String((t.albums && t.albums[0] && t.albums[0].id) ?? ""),
      thumb: t.coverUri ? "https://" + t.coverUri.replace("%%", "200x200") : "",
    })),
  });
}
return JSON.stringify(out);
"#;

/// Picks up every playlist the signed-in user has and returns them fully
/// resolved, so the library syncs itself right after login.
#[tauri::command]
async fn yandex_my_playlists(app: AppHandle, _cookies: String) -> Result<Vec<YaPlaylist>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let raw = ya_run_script(&app, YA_MY_SCRIPT)?;
        let value: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| format!("не удалось разобрать ответ: {e}"))?;
        let list = value.as_array().ok_or_else(|| "не удалось разобрать список плейлистов".to_string())?;
        let mut out = Vec::new();
        for item in list {
            let kind = item.get("kind").and_then(|v| v.as_str()).unwrap_or("");
            let uuid = item.get("uuid").and_then(|v| v.as_str()).unwrap_or("");
            let url = item
                .get("url")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| {
                    if !uuid.is_empty() {
                        format!("https://music.yandex.ru/playlists/{uuid}")
                    } else {
                        format!("https://music.yandex.ru/playlists/{kind}")
                    }
                });
            let tracks = item
                .get("tracks")
                .and_then(|t| t.as_array())
                .cloned()
                .unwrap_or_default();
            if tracks.is_empty() {
                continue;
            }
            let mut mapped = Vec::new();
            for track in tracks {
                let id = ya_id(track.get("id").unwrap_or(&serde_json::Value::Null)).unwrap_or_default();
                if id.is_empty() {
                    continue;
                }
                mapped.push(YaTrack {
                    id,
                    title: track.get("title").and_then(|v| v.as_str()).unwrap_or("Трек").to_string(),
                    artist: track.get("artist").and_then(|v| v.as_str()).unwrap_or("Яндекс Музыка").to_string(),
                    duration: track.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    album_id: ya_id(track.get("albumId").unwrap_or(&serde_json::Value::Null)),
                    thumb: track
                        .get("thumb")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string()),
                });
            }
            if mapped.is_empty() {
                continue;
            }
            out.push(YaPlaylist {
                id: if !uuid.is_empty() {
                    uuid.to_string()
                } else if !kind.is_empty() && kind != "0" {
                    kind.to_string()
                } else {
                    format!("ya{}", mapped[0].id)
                },
                title: item.get("title").and_then(|v| v.as_str()).unwrap_or("Плейлист").to_string(),
                owner: item.get("owner").and_then(|v| v.as_str()).unwrap_or("Яндекс Музыка").to_string(),
                url,
                tracks: mapped,
            });
        }
        if out.is_empty() {
            return Err("На аккаунте не нашлось плейлистов".to_string());
        }
        Ok(out)
    })
    .await
    .map_err(|e| format!("sync task failed: {e}"))?
}

// ---------------------------------------------------------------------------
// Spotify. The web player holds a signed-in session in the shared WebView2
// profile; a short-lived access token is minted by Spotify itself
// (`get_access_token`) inside the hidden bridge window, and the official Web
// API is then called with it. Audio is not available through the API, so
// Spotify imports metadata only. Tokens expire within the hour, which is why
// every sync mints a fresh one instead of trusting the saved value.
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SpTrack {
    id: String,
    title: String,
    artist: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    album: Option<String>,
    duration: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    thumb: Option<String>,
}

#[derive(Serialize, Clone)]
struct SpPlaylist {
    id: String,
    title: String,
    owner: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    cover: Option<String>,
    tracks: Vec<SpTrack>,
}

const SP_LOGIN_LABEL: &str = "spotify-login";
const SP_DATA_LABEL: &str = "spotify-data";
const SP_LOGIN_URL: &str =
    "https://open.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F";

fn is_sp_logged_in(cookies: &[Cookie<'static>]) -> bool {
    cookies.iter().any(|c| {
        !c.value().trim().is_empty()
            && matches!(c.name(), "sp_dc" | "sp_key")
            && c.domain().is_some_and(|d| {
                let d = d.trim_start_matches('.').to_ascii_lowercase();
                d == "spotify.com" || d.ends_with(".spotify.com")
            })
    })
}

fn poll_sp_login(app: &AppHandle) -> Result<(), String> {
    let deadline = Instant::now() + LOGIN_TIMEOUT;
    while Instant::now() < deadline {
        let Some(window) = app.get_webview_window(SP_LOGIN_LABEL) else {
            return Err("Окно входа закрыто".to_string());
        };
        let on_home = window.url().map(|u| {
            let host = u.host_str().unwrap_or_default().to_ascii_lowercase();
            (host == "open.spotify.com")
                && !u.path().starts_with("/login")
                && !u.path().contains("error")
        }).unwrap_or(false);
        if on_home {
            if let Ok(cookies) = window.cookies() {
                if is_sp_logged_in(&cookies) {
                    return Ok(());
                }
            }
        }
        std::thread::sleep(Duration::from_millis(800));
    }
    Err("Вход не завершён за 15 минут".to_string())
}

fn sp_run_script(app: &AppHandle, script: &str) -> Result<String, String> {
    let window = ensure_bridge_window(app, SP_DATA_LABEL, "https://open.spotify.com/", "Spotify")?;
    run_bridge_script(&window, script)
}

/// Mints a fresh Spotify web-player access token inside the bridge window.
const SP_TOKEN_SCRIPT: &str = r#"
const r = await fetch("https://open.spotify.com/get_access_token?reason=transport&productType=web_player", { credentials: "include" });
if (!r.ok) throw new Error("нет входа в Spotify");
const j = await r.json();
if (!j.accessToken) throw new Error("нет входа в Spotify");
return j.accessToken;
"#;

const SP_MY_SCRIPT: &str = r#"
const tokR = await fetch("https://open.spotify.com/get_access_token?reason=transport&productType=web_player", { credentials: "include" });
if (!tokR.ok) throw new Error("нет входа в Spotify");
const token = (await tokR.json()).accessToken;
if (!token) throw new Error("нет входа в Spotify");
const H = { Authorization: "Bearer " + token };
async function pageAll(url) {
  const items = [];
  let u = url;
  while (u) {
    const r = await fetch(u, { headers: H });
    if (!r.ok) throw new Error("Spotify API " + r.status);
    const j = await r.json();
    items.push(...(j.items ?? []));
    u = j.next || null;
  }
  return items;
}
const pls = await pageAll("https://api.spotify.com/v1/me/playlists?limit=50");
const out = [];
for (const pl of pls) {
  if (!pl.id) continue;
  let tracks = [];
  try {
    const items = await pageAll("https://api.spotify.com/v1/playlists/" + pl.id + "/tracks?limit=100");
    tracks = items
      .map((it) => it.track)
      .filter((t) => t && t.type === "track" && t.id)
      .map((t) => ({
        id: t.id,
        title: t.name || "Трек",
        artist: (t.artists ?? []).map((a) => a.name).join(", "),
        album: (t.album && t.album.name) || "",
        duration: (t.duration_ms ?? 0) / 1000,
        thumb: (t.album && t.album.images && t.album.images[0] && t.album.images[0].url) || "",
      }));
  } catch (e) {}
  out.push({
    id: pl.id,
    title: pl.name || "Плейлист",
    owner: (pl.owner && pl.owner.display_name) || "Spotify",
    cover: (pl.images && pl.images[0] && pl.images[0].url) || "",
    tracks: tracks,
  });
}
return JSON.stringify(out);
"#;

/// Opens a Spotify sign-in window. Resolves with a fresh access token once the
/// listener is signed in; the token is only a marker — later syncs re-mint it.
#[tauri::command]
async fn spotify_login(app: AppHandle) -> Result<String, String> {
    if app.get_webview_window(SP_LOGIN_LABEL).is_some() {
        return Err("Окно входа уже открыто".to_string());
    }
    let url = SP_LOGIN_URL.parse::<tauri::Url>().map_err(|_| "неверный адрес входа".to_string())?;
    let _window = WebviewWindowBuilder::new(&app, SP_LOGIN_LABEL, WebviewUrl::External(url))
        .title("Вход в Spotify — Magnetic")
        .inner_size(500.0, 720.0)
        .center()
        // Spotify's sign-in page opens a provider popup (Google/Apple/Facebook)
        // and shows "Please enable popup windows" when new windows are blocked.
        .on_new_window(|_, _| NewWindowResponse::Allow)
        .build()
        .map_err(|e| format!("не удалось открыть окно входа: {e}"))?;

    let poll_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || poll_sp_login(&poll_app))
        .await
        .map_err(|e| format!("ошибка ожидания входа: {e}"))?;

    if let Some(window) = app.get_webview_window(SP_LOGIN_LABEL) {
        let _ = window.destroy();
    }
    result?;

    // Mint the marker token through the bridge window on the same session.
    let token_app = app.clone();
    let token = tauri::async_runtime::spawn_blocking(move || sp_run_script(&token_app, SP_TOKEN_SCRIPT))
        .await
        .map_err(|e| format!("ошибка получения токена: {e}"))??;
    Ok(token.trim().to_string())
}

/// Forgets the saved Spotify sign-in (ends the web session best-effort).
#[tauri::command]
async fn spotify_logout(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(window) = ensure_bridge_window(&app, SP_DATA_LABEL, "https://open.spotify.com/", "Spotify") {
            let _ = window.eval("window.location.href = 'https://open.spotify.com/logout';");
            std::thread::sleep(Duration::from_millis(1500));
            let _ = window.destroy();
        }
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| format!("logout task failed: {e}"))?
}

/// Pulls every playlist of the signed-in Spotify account (metadata only).
#[tauri::command]
async fn spotify_my_playlists(app: AppHandle, _token: String) -> Result<Vec<SpPlaylist>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let raw = sp_run_script(&app, SP_MY_SCRIPT)?;
        let value: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| format!("не удалось разобрать ответ: {e}"))?;
        let list = value.as_array().ok_or_else(|| "не удалось разобрать список плейлистов".to_string())?;
        let mut out = Vec::new();
        for item in list {
            let mut tracks = Vec::new();
            if let Some(items) = item.get("tracks").and_then(|t| t.as_array()) {
                for track in items {
                    let id = track.get("id").and_then(|v| v.as_str()).unwrap_or_default();
                    if id.is_empty() {
                        continue;
                    }
                    let non_empty = |key: &str| {
                        track.get(key).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string())
                    };
                    tracks.push(SpTrack {
                        id: id.to_string(),
                        title: track.get("title").and_then(|v| v.as_str()).unwrap_or("Трек").to_string(),
                        artist: track.get("artist").and_then(|v| v.as_str()).unwrap_or("Spotify").to_string(),
                        album: non_empty("album"),
                        duration: track.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0),
                        thumb: non_empty("thumb"),
                    });
                }
            }
            if tracks.is_empty() {
                continue;
            }
            out.push(SpPlaylist {
                id: item.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
                title: item.get("title").and_then(|v| v.as_str()).unwrap_or("Плейлист").to_string(),
                owner: item.get("owner").and_then(|v| v.as_str()).unwrap_or("Spotify").to_string(),
                cover: item.get("cover").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string()),
                tracks,
            });
        }
        if out.is_empty() {
            return Err("На аккаунте не нашлось плейлистов".to_string());
        }
        Ok(out)
    })
    .await
    .map_err(|e| format!("sync task failed: {e}"))?
}

// ---------------------------------------------------------------------------
// SoundCloud. Like Spotify, the listener signs in inside a real window; the
// hidden bridge window then talks to the internal `api-v2` from the same
// session. The public `client_id` is scraped from the site's own bundles —
// it is what the web player itself uses, and it is what we keep as the token.
// Unlike Spotify, SoundCloud serves audio, so tracks resolve to a stream.
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
struct ScTrack {
    id: String,
    title: String,
    artist: String,
    duration: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    thumb: Option<String>,
}

#[derive(Serialize, Clone)]
struct ScPlaylist {
    id: String,
    title: String,
    owner: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    cover: Option<String>,
    tracks: Vec<ScTrack>,
}

const SC_LOGIN_LABEL: &str = "soundcloud-login";
const SC_DATA_LABEL: &str = "soundcloud-data";
const SC_LOGIN_URL: &str = "https://soundcloud.com/signin";

/// Collects the shared WebView2 cookies for soundcloud.com as a `Cookie` header
/// plus the `oauth_token` value used to authenticate api-v2 calls.
fn sc_cookie_jar(window: &tauri::WebviewWindow) -> (String, String) {
    let mut parts: Vec<String> = Vec::new();
    let mut token = String::new();
    if let Ok(cookies) = window.cookies() {
        for cookie in cookies {
            let name = cookie.name().to_string();
            let value = cookie.value().to_string();
            if name.eq_ignore_ascii_case("oauth_token") && !value.is_empty() {
                token = value.clone();
            }
            if !name.is_empty() {
                parts.push(format!("{name}={value}"));
            }
        }
    }
    (parts.join("; "), token)
}

/// SoundCloud rejects headerless scrapers, so we identify as the desktop web
/// client; the same UA also keeps the token bound to a music-capable client.
const SC_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/// Public web-player `client_id`, used only when it cannot be scraped live.
/// Verified against api-v2 (public endpoints answer 200, protected ones 401).
const SC_FALLBACK_CLIENT_ID: &str = "jHh6CIIoLEOoQ7BcuPvbnHmmqcTnFAlh";

/// The scraped `client_id` stays valid for the whole process, so it is cached
/// after the first lookup. Without this every stream re-downloads the page and
/// every JavaScript bundle, which made playback start slowly.
fn sc_client_id_cache() -> &'static Mutex<Option<String>> {
    static CACHE: OnceLock<Mutex<Option<String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn sc_cached_client_id() -> Option<String> {
    sc_client_id_cache()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

fn sc_store_client_id(cid: String) {
    *sc_client_id_cache().lock().unwrap_or_else(|e| e.into_inner()) = Some(cid);
}

fn sc_forget_client_id() {
    *sc_client_id_cache().lock().unwrap_or_else(|e| e.into_inner()) = None;
}

fn sc_client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("не удалось создать HTTP-клиент: {e}"))
}

/// Appends `client_id` to an api-v2 url unless it is already present.
fn sc_with_client_id(url: &str, cid: &str) -> String {
    if cid.is_empty() || url.contains("client_id=") {
        return url.to_string();
    }
    let sep = if url.contains('?') { '&' } else { '?' };
    format!("{url}{sep}client_id={cid}")
}

/// The bare path of a url, used to make error messages specific.
fn sc_endpoint(url: &str) -> String {
    let rest = match url.find("://") {
        Some(i) => &url[i + 3..],
        None => url,
    };
    let path = match rest.find('/') {
        Some(j) => &rest[j..],
        None => "",
    };
    path.split('?').next().unwrap_or(path).to_string()
}

/// One api-v2 GET, authenticated by the session cookies and the OAuth token.
/// Running natively sidesteps the CORS preflight that can block the same request
/// inside the WebView. If the scraped `client_id` turns out to be stale
/// (SoundCloud answers 401/403/404), the request is retried with the
/// known-good key.
fn sc_api_get(
    client: &reqwest::blocking::Client,
    url: &str,
    cid: &str,
    token: &str,
    cookie: &str,
) -> Result<serde_json::Value, String> {
    let mut candidates: Vec<&str> = Vec::new();
    if !cid.is_empty() {
        candidates.push(cid);
    }
    if cid != SC_FALLBACK_CLIENT_ID {
        candidates.push(SC_FALLBACK_CLIENT_ID);
    }
    let mut last_status = 0u16;
    for candidate in candidates {
        let full = sc_with_client_id(url, candidate);
        let mut request = client
            .get(full.as_str())
            .header("User-Agent", SC_UA)
            .header("Accept", "application/json");
        if !cookie.is_empty() {
            request = request.header("Cookie", cookie);
        }
        if !token.is_empty() {
            request = request.header("Authorization", format!("OAuth {token}"));
        }
        let response = request
            .send()
            .map_err(|e| format!("SoundCloud недоступен: {e}"))?;
        let status = response.status();
        if status.is_success() {
            if candidate != cid {
                // Only the fallback key worked, so the memoised one is stale:
                // drop it and let the next lookup scrape a fresh value.
                sc_forget_client_id();
            }
            return response
                .json()
                .map_err(|e| format!("не удалось разобрать ответ SoundCloud: {e}"));
        }
        last_status = status.as_u16();
        // A stale client_id can masquerade as any of these; try the fallback.
        if !matches!(last_status, 401 | 403 | 404) {
            break;
        }
    }
    Err(match last_status {
        401 | 403 => "SoundCloud не принял вход — войдите заново".to_string(),
        404 => format!("SoundCloud не нашёл запрошенные данные ({})", sc_endpoint(url)),
        429 => "SoundCloud ограничил частоту запросов — попробуйте позже".to_string(),
        code => format!("SoundCloud ответил ошибкой HTTP {code} ({})", sc_endpoint(url)),
    })
}

/// Follows `next_href` pagination until exhausted or `cap` items are collected.
fn sc_api_page(
    client: &reqwest::blocking::Client,
    url: &str,
    cid: &str,
    token: &str,
    cookie: &str,
    cap: usize,
) -> Result<Vec<serde_json::Value>, String> {
    let mut items: Vec<serde_json::Value> = Vec::new();
    let mut next = Some(url.to_string());
    while let Some(current) = next {
        let json = sc_api_get(client, &current, cid, token, cookie)?;
        if let Some(array) = json.get("collection").and_then(|v| v.as_array()) {
            items.extend(array.iter().cloned());
        } else if let Some(array) = json.as_array() {
            items.extend(array.iter().cloned());
        }
        next = json
            .get("next_href")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        if items.len() >= cap {
            break;
        }
    }
    Ok(items)
}

/// Finds the web player's public `client_id`, which api-v2 expects alongside the
/// OAuth token. The lookup is expensive (it downloads the home page and every
/// JavaScript bundle), so a successful result is memoised for the process; a key
/// that later turns out to be stale is dropped again by `sc_api_get`.
fn sc_find_client_id(client: &reqwest::blocking::Client, cookie: &str) -> String {
    if let Some(cid) = sc_cached_client_id() {
        return cid;
    }
    let cid = sc_scrape_client_id(client, cookie);
    sc_store_client_id(cid.clone());
    cid
}

/// The uncached scrape behind `sc_find_client_id`.
fn sc_scrape_client_id(client: &reqwest::blocking::Client, cookie: &str) -> String {
    let get_text = |url: &str| -> String {
        let mut request = client.get(url).header("User-Agent", SC_UA);
        if !cookie.is_empty() {
            request = request.header("Cookie", cookie);
        }
        match request.send() {
            Ok(response) if response.status().is_success() => response.text().unwrap_or_default(),
            _ => String::new(),
        }
    };
    let home = get_text("https://soundcloud.com/");
    if let Some(cid) = sc_scan_client_id(&home) {
        return cid;
    }
    // The key ships inside the player bundle on `a-v2.sndcdn.com`, so scan those
    // assets first and never cap how many scripts we inspect (the bundle holding
    // it is often the last one referenced by the page).
    let mut sources = sc_script_sources(&home);
    sources.sort_by_key(|src| !src.contains("sndcdn.com"));
    for src in sources {
        let url = if src.starts_with("http") {
            src
        } else {
            format!("https://soundcloud.com{src}")
        };
        if let Some(cid) = sc_scan_client_id(&get_text(&url)) {
            return cid;
        }
    }
    SC_FALLBACK_CLIENT_ID.to_string()
}

/// Extracts `*.js` script urls from an HTML document.
fn sc_script_sources(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(pos) = rest.find("src=\"") {
        let after = &rest[pos + 5..];
        match after.find('"') {
            Some(end) => {
                let src = &after[..end];
                if src.contains(".js") {
                    out.push(src.to_string());
                }
                rest = after;
            }
            None => break,
        }
    }
    out
}

/// Scans text for a SoundCloud `client_id` (a long key). Prefers the JSON
/// hydration value, then the minified bundles, then url query parameters.
fn sc_scan_client_id(text: &str) -> Option<String> {
    const NEEDLES: [&str; 6] = [
        "\"client_id\":\"",
        "\"clientId\":\"",
        "client_id:\"",
        "clientId:\"",
        "client_id=",
        "clientId=",
    ];
    for needle in NEEDLES {
        let mut from = 0;
        while let Some(pos) = text[from..].find(needle) {
            let start = from + pos + needle.len();
            let after = &text[start..];
            let end = after
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
                .unwrap_or(after.len());
            let value = &after[..end];
            if value.len() >= 20 {
                return Some(value.to_string());
            }
            from = start;
        }
    }
    None
}

/// SoundCloud serves artwork at several thumbnail sizes and the api-v2 payload
/// usually carries the small (`-large`, 100px) one. Swapping in the `t500x500`
/// variant upgrades the image to a sharp 500px asset for the UI.
fn sc_artwork(url: &str) -> String {
    const SIZES: [&str; 7] = [
        "-large.", "-crop.", "-small.", "-tiny.", "-badge.", "-mini.", "-original.",
    ];
    for token in SIZES {
        if let Some(idx) = url.rfind(token) {
            let ext = &url[idx + token.len() - 1..];
            return format!("{}-t500x500{}", &url[..idx], ext);
        }
    }
    url.to_string()
}

/// Maps a raw api-v2 track object onto the frontend shape.
fn sc_map_track(track: &serde_json::Value) -> ScTrack {
    let id = track
        .get("id")
        .map(|v| {
            v.as_i64()
                .map(|n| n.to_string())
                .unwrap_or_else(|| v.as_str().unwrap_or_default().to_string())
        })
        .unwrap_or_default();
    ScTrack {
        id,
        title: track
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Трек")
            .to_string(),
        artist: track
            .get("user")
            .and_then(|u| u.get("username"))
            .and_then(|v| v.as_str())
            .unwrap_or("SoundCloud")
            .to_string(),
        duration: track.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0) / 1000.0,
        thumb: track
            .get("artwork_url")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(sc_artwork),
    }
}

fn poll_sc_login(app: &AppHandle) -> Result<(), String> {
    let deadline = Instant::now() + LOGIN_TIMEOUT;
    while Instant::now() < deadline {
        let Some(window) = app.get_webview_window(SC_LOGIN_LABEL) else {
            return Err("Окно входа закрыто".to_string());
        };
        let signed_in = window.url().map(|u| {
            let host = u.host_str().unwrap_or_default().to_ascii_lowercase();
            let path = u.path().to_ascii_lowercase();
            host.contains("soundcloud.com")
                && !path.starts_with("/signin")
                && !path.starts_with("/connect")
                && !path.starts_with("/login")
        }).unwrap_or(false);
        if signed_in {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(800));
    }
    Err("Вход не завершён за 15 минут".to_string())
}

/// Opens a SoundCloud sign-in window and, once signed in, resolves with the
/// OAuth token captured from the shared cookie jar. The token is stored by the
/// frontend only as a "signed in" flag; api-v2 requests read the cookies again.
#[tauri::command]
async fn soundcloud_login(app: AppHandle) -> Result<String, String> {
    if app.get_webview_window(SC_LOGIN_LABEL).is_some() {
        return Err("Окно входа уже открыто".to_string());
    }
    let url = SC_LOGIN_URL.parse::<tauri::Url>().map_err(|_| "неверный адрес входа".to_string())?;
    let _window = WebviewWindowBuilder::new(&app, SC_LOGIN_LABEL, WebviewUrl::External(url))
        .title("Вход в SoundCloud — Magnetic")
        .inner_size(500.0, 720.0)
        .center()
        // SoundCloud offers Google/Apple/Facebook sign-in through a popup.
        .on_new_window(|_, _| NewWindowResponse::Allow)
        .build()
        .map_err(|e| format!("не удалось открыть окно входа: {e}"))?;

    let poll_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || poll_sc_login(&poll_app))
        .await
        .map_err(|e| format!("ошибка ожидания входа: {e}"))?;

    if let Some(window) = app.get_webview_window(SC_LOGIN_LABEL) {
        let _ = window.destroy();
    }
    result?;

    let token_app = app.clone();
    let token = tauri::async_runtime::spawn_blocking(move || {
        let window = ensure_bridge_window(&token_app, SC_DATA_LABEL, "https://soundcloud.com/", "SoundCloud")?;
        let (cookie, token) = sc_cookie_jar(&window);
        if cookie.is_empty() && token.is_empty() {
            return Err("вход не сохранился — попробуйте снова".to_string());
        }
        Ok::<String, String>(if token.is_empty() { "session".to_string() } else { token })
    })
    .await
    .map_err(|e| format!("ошибка сохранения входа: {e}"))??;
    Ok(token)
}

/// Forgets the saved SoundCloud sign-in (ends the web session best-effort).
#[tauri::command]
async fn soundcloud_logout(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(window) = ensure_bridge_window(&app, SC_DATA_LABEL, "https://soundcloud.com/", "SoundCloud") {
            let _ = window.eval("window.location.href = 'https://soundcloud.com/logout';");
            std::thread::sleep(Duration::from_millis(1500));
            let _ = window.destroy();
        }
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| format!("logout task failed: {e}"))?
}

/// Pulls every playlist of the signed-in SoundCloud account via api-v2.
#[tauri::command]
async fn soundcloud_my_playlists(app: AppHandle, _token: String) -> Result<Vec<ScPlaylist>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let window = ensure_bridge_window(&app, SC_DATA_LABEL, "https://soundcloud.com/", "SoundCloud")?;
        let (cookie, token) = sc_cookie_jar(&window);
        if cookie.is_empty() && token.is_empty() {
            return Err("нет входа в SoundCloud — войдите заново".to_string());
        }
        let client = sc_client()?;
        let cid = sc_find_client_id(&client, &cookie);

        let me = sc_api_get(&client, "https://api-v2.soundcloud.com/me", &cid, &token, &cookie)?;
        let me_id = me
            .get("id")
            .and_then(|v| v.as_i64())
            .ok_or_else(|| "SoundCloud не подтвердил вход — войдите заново".to_string())?;

        // api-v2 lists a listener's own playlists under `users/{id}/playlists`.
        // (`/me/playlists` is not a real route and answers 404.)
        let mut playlists = sc_api_page(
            &client,
            &format!("https://api-v2.soundcloud.com/users/{me_id}/playlists?limit=100&offset=0"),
            &cid,
            &token,
            &cookie,
            500,
        )?;
        // Liked playlists are only listed as ids, so each id is resolved to a
        // full playlist object.
        if let Ok(ids) = sc_api_page(
            &client,
            "https://api-v2.soundcloud.com/me/playlist_likes/ids?limit=200&offset=0",
            &cid,
            &token,
            &cookie,
            300,
        ) {
            for entry in ids {
                let Some(id) = entry
                    .as_i64()
                    .or_else(|| entry.get("id").and_then(|v| v.as_i64()))
                else {
                    continue;
                };
                if playlists.iter().any(|p| p.get("id").and_then(|v| v.as_i64()) == Some(id)) {
                    continue;
                }
                let url = format!("https://api-v2.soundcloud.com/playlists/{id}");
                if let Ok(full) = sc_api_get(&client, &url, &cid, &token, &cookie) {
                    playlists.push(full);
                }
            }
        }

        let mut out = Vec::new();
        for playlist in &playlists {
            let Some(id) = playlist.get("id").and_then(|v| v.as_i64()) else {
                continue;
            };
            let mut source = playlist.clone();
            let has_tracks = playlist
                .get("tracks")
                .and_then(|v| v.as_array())
                .map(|a| !a.is_empty())
                .unwrap_or(false);
            if !has_tracks {
                let url = format!("https://api-v2.soundcloud.com/playlists/{id}");
                if let Ok(full) = sc_api_get(&client, &url, &cid, &token, &cookie) {
                    source = full;
                }
            }
            let mut tracks: Vec<ScTrack> = source
                .get("tracks")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().map(sc_map_track).collect())
                .unwrap_or_default();
            tracks.retain(|t| !t.id.is_empty());
            if tracks.is_empty() {
                continue;
            }
            out.push(ScPlaylist {
                id: id.to_string(),
                title: source
                    .get("title")
                    .and_then(|v| v.as_str())
                    .or_else(|| playlist.get("title").and_then(|v| v.as_str()))
                    .unwrap_or("Плейлист")
                    .to_string(),
                owner: source
                    .get("user")
                    .and_then(|u| u.get("username"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("SoundCloud")
                    .to_string(),
                cover: source
                    .get("artwork_url")
                    .and_then(|v| v.as_str())
                    .or_else(|| playlist.get("artwork_url").and_then(|v| v.as_str()))
                    .filter(|s| !s.is_empty())
                    .map(sc_artwork),
                tracks,
            });
        }
        if out.is_empty() {
            return Err("На аккаунте не нашлось плейлистов".to_string());
        }
        Ok(out)
    })
    .await
    .map_err(|e| format!("sync task failed: {e}"))?
}

/// Resolves a SoundCloud track to its direct progressive stream url via api-v2.
#[tauri::command]
async fn soundcloud_stream(app: AppHandle, track_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let id = track_id.trim().to_string();
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
            return Err("неверный идентификатор трека SoundCloud".to_string());
        }
        let window = ensure_bridge_window(&app, SC_DATA_LABEL, "https://soundcloud.com/", "SoundCloud")?;
        let (cookie, token) = sc_cookie_jar(&window);
        let client = sc_client()?;
        let cid = sc_find_client_id(&client, &cookie);
        let track = sc_api_get(
            &client,
            &format!("https://api-v2.soundcloud.com/tracks/{id}"),
            &cid,
            &token,
            &cookie,
        )?;
        let transcodings = track
            .get("media")
            .and_then(|m| m.get("transcodings"))
            .and_then(|t| t.as_array())
            .cloned()
            .unwrap_or_default();
        let resolve_url = transcodings
            .iter()
            .find(|t| {
                t.get("format").and_then(|f| f.get("protocol")).and_then(|p| p.as_str())
                    == Some("progressive")
            })
            .or_else(|| transcodings.first())
            .and_then(|t| t.get("url"))
            .and_then(|u| u.as_str())
            .ok_or_else(|| "у трека нет доступного стрима".to_string())?;
        let resolved = sc_api_get(&client, resolve_url, &cid, &token, &cookie)?;
        let url = resolved
            .get("url")
            .and_then(|u| u.as_str())
            .ok_or_else(|| "у потока SoundCloud нет адреса".to_string())?;
        Ok(url.to_string())
    })
    .await
    .map_err(|e| format!("stream task failed: {e}"))?
}

/// Searches the whole SoundCloud catalogue. Unlike the account sync this needs
/// no sign-in: the public web-player `client_id` is enough.
#[tauri::command]
async fn soundcloud_search(query: String) -> Result<Vec<ScTrack>, String> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let client = sc_client()?;
        let mut url = tauri::Url::parse("https://api-v2.soundcloud.com/search/tracks")
            .map_err(|_| "неверный адрес поиска SoundCloud".to_string())?;
        {
            let mut pairs = url.query_pairs_mut();
            pairs.append_pair("q", &query);
            pairs.append_pair("limit", "30");
            pairs.append_pair("offset", "0");
        }
        let json = sc_api_get(&client, url.as_str(), SC_FALLBACK_CLIENT_ID, "", "")?;
        let tracks: Vec<ScTrack> = json
            .get("collection")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().map(sc_map_track).collect())
            .unwrap_or_default();
        Ok(tracks.into_iter().filter(|t| !t.id.is_empty()).collect())
    })
    .await
    .map_err(|e| format!("search task failed: {e}"))?
}

// ---------------------------------------------------------------------------
// VK. VK has no yt-dlp support and its audio API needs a user access token, so
// we call the official API directly with a token the listener pastes. Tracks
// flow through the same size-budgeted cache as YouTube, so memory stays bounded.
// ---------------------------------------------------------------------------

const VK_API: &str = "https://api.vk.com/method";
const VK_VERSION: &str = "5.199";
/// VK binds a token to the client that issued it; this is the classic "Kate
/// Mobile" user agent, which matches the common music-capable tokens. The
/// listener can override it in settings.
const VK_DEFAULT_UA: &str =
    "VKAndroidApp/5.52-4543 (Android 4.4.2; SDK 19; armeabi-v7a; Xiaomi Redmi 4X; ru; 720x1280)";

/// Paces VK API calls. Music sync fires one request per playlist (times the
/// per-version retries), which trips VK's "too many requests" limit unless we
/// keep a minimum gap between calls.
fn vk_throttle() {
    static LAST: std::sync::OnceLock<Mutex<Instant>> = std::sync::OnceLock::new();
    const MIN_GAP: Duration = Duration::from_millis(360);
    let lock = LAST.get_or_init(|| Mutex::new(Instant::now() - MIN_GAP));
    let mut last = match lock.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    let elapsed = last.elapsed();
    if elapsed < MIN_GAP {
        std::thread::sleep(MIN_GAP - elapsed);
    }
    *last = Instant::now();
}

/// One VK API call at a fixed version. Errors come back with their numeric code.
fn vk_request(
    token: &str,
    ua: &str,
    version: &str,
    method: &str,
    params: &[(&str, String)],
) -> Result<serde_json::Value, (i64, String)> {
    vk_throttle();
    let mut url = tauri::Url::parse(&format!("{VK_API}/{method}"))
        .map_err(|e| (-1, e.to_string()))?;
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("v", version);
        query.append_pair("access_token", token);
        for (key, value) in params {
            query.append_pair(key, value);
        }
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| (-1, format!("не удалось создать HTTP-клиент: {e}")))?;
    let response = client
        .get(url.as_str())
        .header("User-Agent", ua)
        .send()
        .map_err(|e| (-1, format!("VK недоступен: {e}")))?;
    let json: serde_json::Value = response
        .json()
        .map_err(|e| (-1, format!("не удалось разобрать ответ VK: {e}")))?;
    if let Some(error) = json.get("error") {
        let code = error.get("error_code").and_then(|v| v.as_i64()).unwrap_or(0);
        let message = error
            .get("error_msg")
            .and_then(|v| v.as_str())
            .unwrap_or("ошибка VK")
            .to_string();
        return Err((code, message));
    }
    Ok(json.get("response").cloned().unwrap_or(serde_json::Value::Null))
}

fn vk_get(token: &str, ua: &str, method: &str, params: &[(&str, String)]) -> Result<serde_json::Value, String> {
    // Music methods are not exposed on every API version for every token, so try
    // the current version first, then a couple of well-known older ones.
    let mut last = (3i64, "Unknown method passed".to_string());
    for version in [VK_VERSION, "5.131", "5.95"] {
        match vk_request(token, ua, version, method, params) {
            Ok(value) => return Ok(value),
            // "Unknown method" is the version/client mismatch we retry; anything
            // else (bad token, no access) is final.
            Err((3, message)) => last = (3, message),
            Err((code, message)) => return Err(vk_error_message(code, &message)),
        }
    }
    Err(vk_error_message(last.0, &last.1))
}

/// Turns a VK API error code into something a listener can act on.
fn vk_error_message(code: i64, raw: &str) -> String {
    match code {
        3 => "Токен VK не имеет доступа к музыке. Нужен токен приложения с музыкой (например, Kate Mobile), а не токен VK ID.".to_string(),
        5 => "Токен VK недействителен или устарел — получите новый.".to_string(),
        15 | 200 => "Нет доступа к этому плейлисту (возможно, он приватный).".to_string(),
        201 => "Доступ к музыке запрещён для этого токена.".to_string(),
        6 | 9 => "VK ограничил частоту запросов — попробуйте ещё раз через минуту.".to_string(),
        _ => format!("VK: {raw} (код {code})"),
    }
}

/// Picks the biggest available picture out of a VK photo object (photo_34 …
/// photo_1200), or a bare URL when the API hands back a plain string.
fn vk_photo_url(value: &serde_json::Value) -> Option<String> {
    if let Some(url) = value.as_str() {
        return (!url.is_empty()).then(|| url.to_string());
    }
    let object = value.as_object()?;
    for key in [
        "photo_1200", "photo_600", "photo_300", "photo_270", "photo_135", "photo_68", "photo_34",
    ] {
        if let Some(url) = object.get(key).and_then(|v| v.as_str()) {
            if !url.is_empty() {
                return Some(url.to_string());
            }
        }
    }
    None
}

fn parse_vk_ids(segment: &str) -> Option<(i64, Option<i64>, Option<String>)> {
    let mut parts = segment.split('_');
    let owner: i64 = parts.next()?.parse().ok()?;
    let album = parts.next().and_then(|s| s.parse::<i64>().ok());
    let access = parts.next().map(|s| s.to_string());
    Some((owner, album, access))
}

/// Reads the owner id (and playlist id / access key) out of a VK music link.
fn vk_owner_album(link: &str) -> Result<(i64, Option<i64>, Option<String>), String> {
    let url = tauri::Url::parse(link.trim()).map_err(|_| "Неверная ссылка VK".to_string())?;
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let is_vk = host == "vk.com"
        || host.ends_with(".vk.com")
        || host == "vk.ru"
        || host.ends_with(".vk.ru");
    if !is_vk {
        return Err("Это не похоже на ссылку VK".to_string());
    }
    let segments: Vec<&str> = url
        .path()
        .trim_matches('/')
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    for i in 0..segments.len() {
        if (segments[i] == "playlist" || segments[i] == "album") && i + 1 < segments.len() {
            if let Some(parsed) = parse_vk_ids(segments[i + 1]) {
                return Ok(parsed);
            }
        }
    }
    for segment in &segments {
        if let Some(rest) = segment.strip_prefix("audios") {
            if let Ok(owner) = rest.parse::<i64>() {
                return Ok((owner, None, None));
            }
        }
    }
    Err("Не понял ссылку. Пример: https://vk.com/music/playlist/-123_456".to_string())
}

#[derive(Serialize)]
struct VkTrack {
    id: i64,
    owner_id: i64,
    title: String,
    artist: String,
    duration: i64,
    /// album art, taken from the track's `album.thumb` when VK provides one
    #[serde(skip_serializing_if = "Option::is_none")]
    thumb: Option<String>,
}

#[derive(Serialize)]
struct VkPlaylist {
    id: String,
    title: String,
    owner: String,
    tracks: Vec<VkTrack>,
    /// the playlist's own cover, when VK provides one
    #[serde(skip_serializing_if = "Option::is_none")]
    cover: Option<String>,
}

#[tauri::command]
async fn resolve_vk_playlist(link: String, token: String, user_agent: Option<String>) -> Result<VkPlaylist, String> {
    tauri::async_runtime::spawn_blocking(move || resolve_vk_playlist_blocking(link, token, user_agent))
        .await
        .map_err(|e| format!("VK task failed: {e}"))?
}

fn resolve_vk_playlist_blocking(
    link: String,
    token: String,
    user_agent: Option<String>,
) -> Result<VkPlaylist, String> {
    let token = token.trim().to_string();
    if token.is_empty() {
        return Err("Нужен токен доступа VK".to_string());
    }
    let ua = user_agent.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| VK_DEFAULT_UA.to_string());
    let (owner, album, access) = vk_owner_album(&link)?;

    let mut params: Vec<(&str, String)> = vec![("owner_id", owner.to_string()), ("count", "600".to_string())];
    if let Some(album) = album {
        params.push(("album_id", album.to_string()));
    }
    if let Some(access) = access {
        params.push(("access_hash", access));
    }
    let response = vk_get(&token, &ua, "audio.get", &params)?;
    let items = response
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let tracks = vk_tracks_from_items(&items, owner);
    if tracks.is_empty() {
        return Err("В этом плейлисте не нашлось треков (или у токена нет доступа к аудио)".to_string());
    }

    let (title, cover) = resolve_vk_meta(&token, &ua, owner, album);
    Ok(VkPlaylist {
        id: format!("vk{owner}_{}", album.unwrap_or(0)),
        title: title.unwrap_or_else(|| "Плейлист VK".to_string()),
        owner: owner.to_string(),
        tracks,
        cover,
    })
}

/// Turns `audio.get` items into tracks. VK keeps a track's cover inside its
/// album, not on the track itself.
fn vk_tracks_from_items(items: &[serde_json::Value], owner: i64) -> Vec<VkTrack> {
    let mut tracks = Vec::new();
    for item in items {
        let id = item.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
        if id == 0 {
            continue;
        }
        let track_owner = item.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(owner);
        let thumb = item
            .get("album")
            .and_then(|album| album.get("thumb"))
            .and_then(vk_photo_url);
        tracks.push(VkTrack {
            id,
            owner_id: track_owner,
            title: item.get("title").and_then(|v| v.as_str()).unwrap_or("Трек").to_string(),
            artist: item.get("artist").and_then(|v| v.as_str()).unwrap_or("VK").to_string(),
            duration: item.get("duration").and_then(|v| v.as_i64()).unwrap_or(0),
            thumb,
        });
    }
    tracks
}

/// Builds a `VkPlaylist` from an `audio.get` response, or `None` when it holds
/// no playable tracks.
fn vk_playlist_from_response(
    response: serde_json::Value,
    owner: i64,
    album: i64,
    title: String,
    cover: Option<String>,
) -> Option<VkPlaylist> {
    let items = response
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let tracks = vk_tracks_from_items(&items, owner);
    if tracks.is_empty() {
        return None;
    }
    Some(VkPlaylist {
        id: format!("vk{owner}_{album}"),
        title,
        owner: owner.to_string(),
        tracks,
        cover,
    })
}

/// Searches the whole VK audio catalogue with the listener's token. Needs a
/// music-capable token (the same one used to read playlists).
#[tauri::command]
async fn vk_search(query: String, token: String, user_agent: Option<String>) -> Result<Vec<VkTrack>, String> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let token = token.trim().to_string();
    if token.is_empty() {
        return Err("Нужен токен доступа VK".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let ua = user_agent
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| VK_DEFAULT_UA.to_string());
        let params: Vec<(&str, String)> =
            vec![("q", query), ("count", "50".to_string()), ("performer_only", "0".to_string())];
        let response = vk_get(&token, &ua, "audio.search", &params)?;
        let items = response
            .get("items")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        Ok(vk_tracks_from_items(&items, 0))
    })
    .await
    .map_err(|e| format!("search task failed: {e}"))?
}

// ---------------------------------------------------------------------------
// VK sign-in. The "Kate Mobile" client issues tokens that can read audio; a
// plain website token usually cannot, which is why the OAuth window asks with
// that app id and keeps the token VK returns in the redirect fragment.
// ---------------------------------------------------------------------------

const VK_LOGIN_LABEL: &str = "vk-login";
const VK_LOGIN_URL: &str = "https://oauth.vk.com/authorize?client_id=2685278&display=page&redirect_uri=https%3A%2F%2Foauth.vk.com%2Fblank.html&scope=audio%2Coffline&response_type=token&v=5.131";

/// Opens a VK sign-in window and resolves with the access token VK puts in the
/// redirect fragment, or an error if the window is closed / times out.
#[tauri::command]
async fn vk_login(app: AppHandle) -> Result<String, String> {
    if app.get_webview_window(VK_LOGIN_LABEL).is_some() {
        return Err("Окно входа уже открыто".to_string());
    }
    let url = VK_LOGIN_URL.parse::<tauri::Url>().map_err(|_| "неверный адрес входа".to_string())?;
    let _window = WebviewWindowBuilder::new(&app, VK_LOGIN_LABEL, WebviewUrl::External(url))
        .title("Вход в VK — Magnetic")
        .inner_size(520.0, 720.0)
        .center()
        // The captcha / confirmation steps open in a new window.
        .on_new_window(|_, _| NewWindowResponse::Allow)
        .build()
        .map_err(|e| format!("не удалось открыть окно входа: {e}"))?;

    let poll_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || poll_vk_login(&poll_app))
        .await
        .map_err(|e| format!("ошибка ожидания входа: {e}"))?;

    if let Some(window) = app.get_webview_window(VK_LOGIN_LABEL) {
        let _ = window.destroy();
    }
    result
}

fn poll_vk_login(app: &AppHandle) -> Result<String, String> {
    let deadline = Instant::now() + LOGIN_TIMEOUT;
    while Instant::now() < deadline {
        let Some(window) = app.get_webview_window(VK_LOGIN_LABEL) else {
            return Err("Окно входа закрыто".to_string());
        };
        if let Ok(url) = window.url() {
            let fragment = url.fragment().unwrap_or("");
            if let Some(token) = fragment_param(fragment, "access_token") {
                if !token.is_empty() {
                    return Ok(token);
                }
            }
            if let Some(error) =
                fragment_param(fragment, "error_description").or_else(|| fragment_param(fragment, "error"))
            {
                return Err(if error.is_empty() { "VK отклонил вход".to_string() } else { error });
            }
        }
        std::thread::sleep(Duration::from_millis(800));
    }
    Err("Вход не завершён за 15 минут".to_string())
}

/// Reads one `key=value` pair out of an OAuth redirect fragment.
fn fragment_param(fragment: &str, key: &str) -> Option<String> {
    let prefix = format!("{key}=");
    fragment
        .split('&')
        .find_map(|part| part.strip_prefix(&prefix))
        .map(percent_decode)
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hi = (bytes[i + 1] as char).to_digit(16);
                let lo = (bytes[i + 2] as char).to_digit(16);
                match (hi, lo) {
                    (Some(hi), Some(lo)) => {
                        out.push((hi * 16 + lo) as u8);
                        i += 3;
                    }
                    _ => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            byte => {
                out.push(byte);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

/// Pulls every playlist — and the saved "Моя музыка" — of the signed-in account.
#[tauri::command]
async fn vk_my_playlists(token: String, user_agent: Option<String>) -> Result<Vec<VkPlaylist>, String> {
    tauri::async_runtime::spawn_blocking(move || vk_my_playlists_blocking(token, user_agent))
        .await
        .map_err(|e| format!("VK task failed: {e}"))?
}

fn vk_my_playlists_blocking(token: String, user_agent: Option<String>) -> Result<Vec<VkPlaylist>, String> {
    let token = token.trim().to_string();
    if token.is_empty() {
        return Err("Нужен токен доступа VK".to_string());
    }
    let ua = user_agent.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| VK_DEFAULT_UA.to_string());

    let no_params: [(&str, String); 0] = [];
    let me = vk_get(&token, &ua, "users.get", &no_params)?;
    let uid = me
        .as_array()
        .and_then(|list| list.first())
        .and_then(|user| user.get("id"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    if uid == 0 {
        return Err("Не удалось определить пользователя VK".to_string());
    }

    let mut out = Vec::new();

    // Everything saved to the profile, in one request.
    if let Ok(saved) = vk_get(
        &token,
        &ua,
        "audio.get",
        &[("owner_id", uid.to_string()), ("count", "600".to_string())],
    ) {
        if let Some(playlist) = vk_playlist_from_response(saved, uid, 0, "Моя музыка".to_string(), None) {
            out.push(playlist);
        }
    }

    // Owned and followed playlists.
    let lists = vk_get(
        &token,
        &ua,
        "audio.getPlaylists",
        &[("owner_id", uid.to_string()), ("count", "100".to_string())],
    )?;
    let items = lists.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    for item in items {
        let owner = item.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(uid);
        let album = item.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
        if album == 0 {
            continue;
        }
        let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("Плейлист VK").to_string();
        let cover = item.get("photo").and_then(vk_photo_url);
        let params: Vec<(&str, String)> = vec![
            ("owner_id", owner.to_string()),
            ("album_id", album.to_string()),
            ("count", "600".to_string()),
        ];
        let Ok(response) = vk_get(&token, &ua, "audio.get", &params) else {
            continue;
        };
        if let Some(playlist) = vk_playlist_from_response(response, owner, album, title, cover) {
            out.push(playlist);
        }
    }

    if out.is_empty() {
        return Err("В аккаунте VK не нашлось аудио (или у токена нет доступа)".to_string());
    }
    Ok(out)
}

/// Reads a playlist's own title and cover from `audio.getPlaylists`.
fn resolve_vk_meta(
    token: &str,
    ua: &str,
    owner: i64,
    album: Option<i64>,
) -> (Option<String>, Option<String>) {
    let Some(album) = album else {
        return (None, None);
    };
    let Ok(response) = vk_get(
        token,
        ua,
        "audio.getPlaylists",
        &[("owner_id", owner.to_string()), ("count", "100".to_string())],
    ) else {
        return (None, None);
    };
    let Some(playlist) = response
        .get("items")
        .and_then(|v| v.as_array())
        .and_then(|items| items.iter().find(|p| p.get("id").and_then(|v| v.as_i64()) == Some(album)))
    else {
        return (None, None);
    };
    let title = playlist.get("title").and_then(|v| v.as_str()).map(|s| s.to_string());
    let cover = playlist.get("photo").and_then(vk_photo_url);
    (title, cover)
}

fn download_vk_stream(url: &str, ua: &str, dest: &Path) -> Result<(), String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let mut response = client
        .get(url)
        .header("User-Agent", ua)
        .send()
        .map_err(|e| format!("не удалось скачать трек VK: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("VK вернул {}", response.status()));
    }
    let mut file = fs::File::create(dest).map_err(|e| format!("не удалось записать файл: {e}"))?;
    std::io::copy(&mut response, &mut file).map_err(|e| format!("не удалось сохранить трек: {e}"))?;
    Ok(())
}

/// Asks the VK API for the direct, authorized stream url of one track.
fn vk_direct_url(token: &str, ua: &str, owner_id: i64, audio_id: i64) -> Result<String, String> {
    let response = vk_get(
        token,
        ua,
        "audio.getById",
        &[("audios", format!("{owner_id}_{audio_id}"))],
    )?;
    let item = response
        .as_array()
        .and_then(|a| a.first())
        .ok_or_else(|| "VK не отдал этот трек".to_string())?;
    item.get("url")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .ok_or_else(|| "VK не отдал ссылку (нужен токен с доступом к аудио)".to_string())
}

/// Downloads an authorized VK track into the size-budgeted cache and returns its path.
#[tauri::command]
async fn vk_audio(
    app: AppHandle,
    owner_id: i64,
    audio_id: i64,
    token: String,
    user_agent: Option<String>,
    limit_mb: Option<u64>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let token = token.trim().to_string();
        if token.is_empty() {
            return Err("Нужен токен доступа VK".to_string());
        }
        let ua = user_agent.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| VK_DEFAULT_UA.to_string());
        let dir = media_dir(&app)?;
        let key = format!("vk-{owner_id}_{audio_id}");
        if let Some(found) = find_cached_audio(&dir, &key) {
            return Ok(found);
        }
        let url = vk_direct_url(&token, &ua, owner_id, audio_id)?;
        let dest = dir.join(format!("{key}.mp3"));
        download_vk_stream(&url, &ua, &dest)?;
        enforce_limit(&dir, limit_mb.unwrap_or(0).saturating_mul(1024 * 1024));
        Ok(dest.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("VK task failed: {e}"))?
}

// ---------------------------------------------------------------------------
// Streaming proxy. Instead of downloading a track, the webview's audio element
// plays through a tiny HTTP server bound to loopback. The server resolves the
// real upstream url once (yt-dlp / the Yandex session / the VK API), then
// forwards byte ranges to the player and adds the CORS header the Web Audio
// graph needs to read the signal. Nothing is written to disk.
// ---------------------------------------------------------------------------

use tiny_http::{Header as HttpHeader, Method, Response, Server, StatusCode};

struct StreamEntry {
    url: String,
    headers: Vec<(String, String)>,
}

fn stream_registry() -> &'static Mutex<HashMap<String, StreamEntry>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, StreamEntry>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

static STREAM_PORT: OnceLock<u16> = OnceLock::new();

/// Registers a resolved upstream url and returns a short id the player can
/// request. Upstream urls stay valid for hours, so one registration covers many
/// range requests, seeking included.
fn register_stream(url: String, headers: Vec<(String, String)>) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let id = format!("s{seq:x}{nanos:x}");
    stream_registry().lock().unwrap().insert(id.clone(), StreamEntry { url, headers });
    id
}

/// The loopback url the audio element should point at.
fn stream_local_url(id: &str) -> Result<String, String> {
    let port = STREAM_PORT
        .get()
        .copied()
        .ok_or_else(|| "стриминг не запущен".to_string())?;
    Ok(format!("http://127.0.0.1:{port}/s/{id}"))
}

/// Starts the loopback server once, on an ephemeral port. Requested paths are of
/// the form `/s/<id>`.
fn start_stream_server() {
    static STARTED: OnceLock<()> = OnceLock::new();
    if STARTED.set(()).is_err() {
        return;
    }
    std::thread::spawn(|| {
        let Ok(server) = Server::http("127.0.0.1:0") else { return };
        if let Some(addr) = server.server_addr().to_ip() {
            let _ = STREAM_PORT.set(addr.port());
        }
        for request in server.incoming_requests() {
            // One thread per request: seeking opens a fresh connection while the
            // previous stream is still being drained.
            std::thread::spawn(move || handle_stream_request(request));
        }
    });
}

fn cors_headers() -> Vec<HttpHeader> {
    let mut headers = Vec::new();
    push_header(&mut headers, "Access-Control-Allow-Origin", "*");
    push_header(&mut headers, "Access-Control-Allow-Headers", "Range");
    push_header(
        &mut headers,
        "Access-Control-Expose-Headers",
        "Content-Length, Content-Range, Accept-Ranges",
    );
    headers
}

fn push_header(headers: &mut Vec<HttpHeader>, name: &str, value: &str) {
    if let Ok(header) = HttpHeader::from_bytes(name.as_bytes(), value.as_bytes()) {
        headers.push(header);
    }
}

fn empty_response(status: u16) -> Response<std::io::Empty> {
    Response::new(StatusCode(status), cors_headers(), std::io::empty(), Some(0), None)
}

fn handle_stream_request(request: tiny_http::Request) {
    if matches!(request.method(), &Method::Options) {
        let _ = request.respond(empty_response(204));
        return;
    }
    if !matches!(request.method(), &Method::Get) {
        let _ = request.respond(empty_response(405));
        return;
    }

    let Some(id) = request.url().strip_prefix("/s/") else {
        let _ = request.respond(empty_response(404));
        return;
    };
    let entry = stream_registry()
        .lock()
        .unwrap()
        .get(id)
        .map(|entry| StreamEntry { url: entry.url.clone(), headers: entry.headers.clone() });
    let Some(entry) = entry else {
        let _ = request.respond(empty_response(404));
        return;
    };

    let range = request
        .headers()
        .iter()
        .find(|header| header.field.equiv("Range"))
        .map(|header| header.value.as_str().to_string());

    let Ok(client) = reqwest::blocking::Client::builder().timeout(Duration::from_secs(600)).build() else {
        let _ = request.respond(empty_response(502));
        return;
    };
    let mut upstream_request = client.get(&entry.url);
    for (name, value) in &entry.headers {
        upstream_request = upstream_request.header(name.as_str(), value.as_str());
    }
    if let Some(range) = &range {
        upstream_request = upstream_request.header("Range", range.as_str());
    }
    let Ok(upstream) = upstream_request.send() else {
        let _ = request.respond(empty_response(502));
        return;
    };

    let status = StatusCode(upstream.status().as_u16());
    let content_type = upstream
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .map(|value| value.to_string());
    let content_range = upstream
        .headers()
        .get("content-range")
        .and_then(|value| value.to_str().ok())
        .map(|value| value.to_string());
    let length = upstream.content_length();

    let mut headers = cors_headers();
    push_header(&mut headers, "Accept-Ranges", "bytes");
    if let Some(value) = &content_type {
        push_header(&mut headers, "Content-Type", value);
    }
    if let Some(value) = &content_range {
        push_header(&mut headers, "Content-Range", value);
    }

    let response = Response::new(status, headers, upstream, length.map(|len| len as usize), None);
    let _ = request.respond(response);
}

/// Resolves a YouTube video to a direct stream url and hands the player a
/// loopback url. No file is downloaded.
#[tauri::command]
async fn stream_youtube(video_id: String, cookies: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if video_id.trim().is_empty() {
            return Err("Пустой идентификатор видео".to_string());
        }
        let bin = ytdlp()?;
        let cookie = cookies.filter(|value| !value.trim().is_empty());
        let url = yt_direct_url(&bin, &video_id, cookie.as_deref())?;
        stream_local_url(&register_stream(url, Vec::new()))
    })
    .await
    .map_err(|e| format!("stream task failed: {e}"))?
}

/// Resolves a Yandex track to a direct stream url and hands the player a
/// loopback url. No file is downloaded.
#[tauri::command]
async fn stream_yandex(app: AppHandle, album_id: String, track_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if album_id.trim().is_empty() {
            return Err("Нет данных для воспроизведения трека".to_string());
        }
        let url = ya_direct_url(&app, &album_id, &track_id)?;
        let headers = vec![("User-Agent".to_string(), YA_UA.to_string())];
        stream_local_url(&register_stream(url, headers))
    })
    .await
    .map_err(|e| format!("stream task failed: {e}"))?
}

/// Resolves an authorized VK track to a direct stream url and hands the player a
/// loopback url. No file is downloaded.
#[tauri::command]
async fn stream_vk(
    owner_id: i64,
    audio_id: i64,
    token: String,
    user_agent: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let token = token.trim().to_string();
        if token.is_empty() {
            return Err("Нужен токен доступа VK".to_string());
        }
        let ua = user_agent.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| VK_DEFAULT_UA.to_string());
        let url = vk_direct_url(&token, &ua, owner_id, audio_id)?;
        let headers = vec![("User-Agent".to_string(), ua)];
        stream_local_url(&register_stream(url, headers))
    })
    .await
    .map_err(|e| format!("stream task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_single_video() {
        let json: serde_json::Value = serde_json::from_str(
            r#"{"_type":"video","id":"abc123","title":"A song","duration":213.5,"uploader":"Someone"}"#,
        )
        .unwrap();
        let playlist = parse_youtube_json(&json).unwrap();
        assert_eq!(playlist.tracks.len(), 1);
        assert_eq!(playlist.tracks[0].id, "abc123");
        assert_eq!(playlist.tracks[0].title, "A song");
        assert_eq!(playlist.tracks[0].duration, 213.5);
        assert_eq!(playlist.tracks[0].uploader, "Someone");
        assert!(playlist.tracks[0].thumb.contains("abc123"));
    }

    #[test]
    fn parses_playlist_and_skips_empty_entries() {
        let json: serde_json::Value = serde_json::from_str(
            r#"{
                "_type":"playlist","id":"PL42","title":"Mixtape","uploader":"DJ",
                "entries":[
                    {"id":"v1","title":"First","duration":100,"channel":"DJ"},
                    null,
                    {"id":"","title":"skip"},
                    {"id":"v2","title":"","duration":null}
                ]
            }"#,
        )
        .unwrap();
        let playlist = parse_youtube_json(&json).unwrap();
        assert_eq!(playlist.id, "PL42");
        assert_eq!(playlist.title, "Mixtape");
        assert_eq!(playlist.tracks.len(), 2);
        assert_eq!(playlist.tracks[0].uploader, "DJ");
        assert_eq!(playlist.tracks[1].title, "Трек v2");
        assert_eq!(playlist.tracks[1].duration, 0.0);
    }

    #[test]
    fn empty_playlist_is_an_error() {
        let json: serde_json::Value =
            serde_json::from_str(r#"{"_type":"playlist","id":"x","title":"empty","entries":[]}"#).unwrap();
        assert!(parse_youtube_json(&json).is_err());
    }

    #[test]
    fn netscape_lists_only_auth_domains() {
        let jar = vec![
            Cookie::build(("SID", "abc")).domain(".youtube.com").path("/").build(),
            Cookie::build(("NID", "g")).domain(".google.com").path("/").build(),
            Cookie::build(("PREF", "x")).domain("www.google.com").path("/").secure(true).build(),
            Cookie::build(("other", "y")).domain(".example.com").path("/").build(),
        ];
        let text = netscape_cookies(&jar);
        assert!(text.contains(".youtube.com\tTRUE\t/\tFALSE\t\tSID\tabc"), "{text}");
        assert!(text.contains(".google.com\tTRUE\t/\tFALSE\t\tNID\tg"), "{text}");
        assert!(text.contains("www.google.com\tFALSE\t/\tTRUE\t\tPREF\tx"), "{text}");
        assert!(!text.contains("example.com"), "non-auth cookie leaked: {text}");
    }

    #[test]
    fn detects_a_signed_in_jar() {
        let anon = vec![Cookie::build(("PREF", "x")).domain(".youtube.com").path("/").build()];
        assert!(!is_logged_in(&anon));
        let signed = vec![Cookie::build(("LOGIN_INFO", "v")).domain(".youtube.com").path("/").build()];
        assert!(is_logged_in(&signed));
        // Google auth alone is not enough: yt-dlp needs the youtube.com session.
        let google_only = vec![Cookie::build(("SID", "v")).domain(".google.com").path("/").build()];
        assert!(!is_logged_in(&google_only));
        let scrambled = vec![Cookie::build(("SID", "v")).domain("evil.com").path("/").build()];
        assert!(!is_logged_in(&scrambled));
    }

    #[test]
    fn reads_vk_playlist_links() {
        assert_eq!(
            vk_owner_album("https://vk.com/music/playlist/-123_456").unwrap(),
            (-123, Some(456), None)
        );
        assert_eq!(
            vk_owner_album("https://vk.com/music/album/-1_2_abc").unwrap(),
            (-1, Some(2), Some("abc".to_string()))
        );
        assert_eq!(vk_owner_album("https://m.vk.com/audios-42").unwrap(), (-42, None, None));
        assert!(vk_owner_album("https://example.com/x").is_err());
    }

    #[test]
    fn parses_yandex_playlist_and_splits_artist() {
        let json: serde_json::Value = serde_json::from_str(
            r#"{
                "title": "Мой плейлист",
                "kind": 1001,
                "owner": {"name": "alice", "uid": 42},
                "tracks": [
                    {"id": "123", "title": "Исполнитель — Песня", "durationMs": 200000, "albumId": 77, "coverUri": "avatars.yandex.net/get-music-content/1/%%"},
                    {"id": 456, "title": "Просто трек", "artists": [{"name": "Группа"}], "durationMs": 180000}
                ]
            }"#,
        )
        .unwrap();
        let tracks = ya_map_tracks(&json);
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].artist, "Исполнитель");
        assert_eq!(tracks[0].title, "Песня");
        assert_eq!(tracks[0].duration, 200.0);
        assert_eq!(tracks[0].album_id.as_deref(), Some("77"));
        assert_eq!(tracks[0].thumb.as_deref(), Some("https://avatars.yandex.net/get-music-content/1/300x300"));
        assert_eq!(tracks[1].artist, "Группа");
        assert_eq!(tracks[1].title, "Просто трек");
    }

    #[test]
    fn detects_a_signed_in_yandex_jar() {
        let anon = vec![Cookie::build(("yandexuid", "x")).domain(".yandex.ru").path("/").build()];
        assert!(!is_ya_logged_in(&anon));
        let signed = vec![Cookie::build(("Session_id", "s")).domain(".yandex.ru").path("/").build()];
        assert!(is_ya_logged_in(&signed));
        let other = vec![Cookie::build(("Session_id", "s")).domain(".example.com").path("/").build()];
        assert!(!is_ya_logged_in(&other));
    }

    #[test]
    fn picks_the_largest_vk_photo() {
        let photo: serde_json::Value =
            serde_json::from_str(r#"{"photo_34":"small","photo_600":"big","photo_1200":"huge"}"#).unwrap();
        assert_eq!(vk_photo_url(&photo), Some("huge".to_string()));
        // A bare URL string is accepted too.
        assert_eq!(vk_photo_url(&serde_json::json!("plain")), Some("plain".to_string()));
        assert_eq!(vk_photo_url(&serde_json::json!({})), None);
        assert_eq!(vk_photo_url(&serde_json::json!(null)), None);
    }

    #[test]
    #[ignore = "requires network access and a yt-dlp binary"]
    fn resolves_a_real_video_end_to_end() {
        let resolved = resolve_youtube_playlist_blocking("https://www.youtube.com/watch?v=dQw4w9WgXcQ".to_string())
            .expect("resolve_youtube_playlist should succeed");
        assert_eq!(resolved.tracks.len(), 1);
        assert!(!resolved.tracks[0].title.is_empty());
        assert!(resolved.tracks[0].duration > 0.0);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    start_stream_server();
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(DiscordState::default())
        .invoke_handler(tauri::generate_handler![
            app_info,
            scan_music_folder,
            load_state,
            save_state,
            discord_presence,
            resolve_youtube_playlist,
            youtube_audio,
            youtube_login,
            youtube_logout,
            resolve_yandex_playlist,
            yandex_audio,
            yandex_login,
            yandex_logout,
            yandex_my_playlists,
            yandex_probe,
            ya_bridge,
            track_lyrics,
            yandex_search,
            yandex_wave,
            vk_search,
            soundcloud_search,
            cache_info,
            clear_cache,
            resolve_vk_playlist,
            vk_audio,
            youtube_my_playlists,
            vk_login,
            vk_my_playlists,
            stream_youtube,
            stream_yandex,
            stream_vk,
            spotify_login,
            spotify_logout,
            spotify_my_playlists,
            soundcloud_login,
            soundcloud_logout,
            soundcloud_my_playlists,
            soundcloud_stream
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
