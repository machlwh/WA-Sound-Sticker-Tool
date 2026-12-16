#!/usr/bin/env python3
"""
WhatsApp Sound Sticker Pack Maker (local)
- Paste YouTube URL -> download
- Upload local video -> normalize for smooth timeline scrubbing
- Import existing exported pack zip -> reorder / add clips
- YouTube-like timeline to select clips with audio sync offset
- Crop 1:1 square, enforce WhatsApp limits (WebP <= 500KB, tray.png 96x96 <= 50KB), keep .opus audio
- Export pack zip with title.txt, author.txt, tray.png, 01.webp, 01.opus...
- Cleanup endpoints for all output zips and all temp files
"""

import json
import re
import shutil
import subprocess
import uuid
import zipfile
from pathlib import Path

from flask import Flask, jsonify, render_template, request, send_file, send_from_directory
from PIL import Image
from werkzeug.utils import secure_filename
import yt_dlp

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 500 * 1024 * 1024  # 500MB

BASE = Path(__file__).parent.resolve()
TEMP = BASE / "temp"
OUTPUT = BASE / "output"
TEMP.mkdir(exist_ok=True)
OUTPUT.mkdir(exist_ok=True)

MAX_WEBP_BYTES = 500 * 1024  # 500 KB WhatsApp animated sticker limit
MAX_TRAY_BYTES = 50 * 1024   # 50 KB WhatsApp tray icon limit

jobs = {}


def run_cmd(cmd: list[str], timeout: int = 300) -> tuple[bool, str, str]:
    """Run subprocess command without shell, return (ok, stdout, stderr)"""
    try:
        r = subprocess.run(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=timeout
        )
        return r.returncode == 0, r.stdout, r.stderr
    except subprocess.TimeoutExpired:
        return False, "", "Timeout"
    except Exception as e:
        return False, "", str(e)


def safe_zip_extract(zip_path: Path, dest_dir: Path):
    """Safely extract zip contents without zip-slip path traversal."""
    dest_resolved = dest_dir.resolve()
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.infolist():
            target = (dest_dir / member.filename).resolve()
            if not str(target).startswith(str(dest_resolved)):
                raise ValueError("不安全嘅 zip 路徑")
        zf.extractall(dest_dir)


def probe_media(path: Path) -> dict:
    ok, out, _ = run_cmd(
        [
            "ffprobe",
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(path),
        ],
        timeout=30,
    )
    if not ok or not out:
        return {}
    try:
        return json.loads(out)
    except Exception:
        return {}


def get_duration(path: Path) -> float:
    info = probe_media(path)
    try:
        return float(info.get("format", {}).get("duration", 0.0))
    except Exception:
        return 0.0


def has_audio_stream(path: Path) -> bool:
    info = probe_media(path)
    for s in info.get("streams", []):
        if s.get("codec_type") == "audio":
            return True
    return False


def get_video_dimensions(video_path: Path) -> tuple[int, int]:
    info = probe_media(video_path)
    for s in info.get("streams", []):
        if s.get("codec_type") == "video":
            w = int(s.get("width") or 0)
            h = int(s.get("height") or 0)
            if w > 0 and h > 0:
                return w, h
    return 1280, 720


def normalize_video_for_editor(raw_path: Path, out_mp4: Path) -> None:
    """
    Transcode/remux uploaded or downloaded video into H.264 + AAC MP4
    with frequent keyframes (-g 30) and faststart for smooth timeline scrubbing,
    and ensure an audio stream always exists.
    """
    if has_audio_stream(raw_path):
        cmd = [
            "ffmpeg",
            "-y",
            "-i",
            str(raw_path),
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-g",
            "30",
            "-keyint_min",
            "30",
            "-sc_threshold",
            "0",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            str(out_mp4),
        ]
    else:
        cmd = [
            "ffmpeg",
            "-y",
            "-i",
            str(raw_path),
            "-f",
            "lavfi",
            "-i",
            "anullsrc=channel_layout=stereo:sample_rate=44100",
            "-shortest",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-g",
            "30",
            "-keyint_min",
            "30",
            "-sc_threshold",
            "0",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-movflags",
            "+faststart",
            str(out_mp4),
        ]
    ok, _, err = run_cmd(cmd, timeout=600)
    if not ok or not out_mp4.exists():
        raise RuntimeError(f"影片轉檔失敗：{err[-400:]}")


def encode_webp_under_limit(
    input_path: Path,
    output_path: Path,
    start: float = None,
    duration: float = None,
    crop_params: tuple = None,
):
    """
    Encode video clip or existing WebP into 512x512 animated WebP strictly <= 500KB.
    Automatically steps down quality and fps if file size exceeds MAX_WEBP_BYTES.
    """
    attempts = [
        (12 if (duration is not None and duration <= 4) else 10, 75),
        (10, 62),
        (8, 50),
        (8, 38),
        (6, 28),
    ]

    last_err = ""
    for fps, quality in attempts:
        filters = []
        if crop_params is not None:
            side, x, y = crop_params
            filters.append(f"crop={side}:{side}:{x}:{y}")
        filters.append("scale=512:512:flags=lanczos")
        filters.append(f"fps={fps}")
        vf = ",".join(filters)

        cmd = ["ffmpeg", "-y"]
        if start is not None and duration is not None:
            cmd.extend(["-ss", f"{start:.3f}", "-t", f"{duration:.3f}"])
        cmd.extend(
            [
                "-i",
                str(input_path),
                "-vf",
                vf,
                "-an",
                "-c:v",
                "libwebp",
                "-lossless",
                "0",
                "-compression_level",
                "6",
                "-q:v",
                str(quality),
                "-loop",
                "0",
                "-preset",
                "default",
                str(output_path),
            ]
        )
        ok, _, err = run_cmd(cmd, timeout=120)
        if not ok or not output_path.exists():
            last_err = err
            continue

        if output_path.stat().st_size <= MAX_WEBP_BYTES:
            return True, ""

    if output_path.exists() and output_path.stat().st_size <= MAX_WEBP_BYTES:
        return True, ""

    size_kb = (output_path.stat().st_size / 1024) if output_path.exists() else 0
    return False, f"WebP 壓縮後仍超過 500KB ({size_kb:.1f}KB)。{last_err[:120]}"


def ensure_existing_webp_compliant(src_webp: Path, dest_webp: Path):
    """Ensure imported WebP is strictly 512x512 and <= 500KB; re-encode only if needed."""
    needs_reencode = src_webp.stat().st_size > MAX_WEBP_BYTES
    if not needs_reencode:
        try:
            with Image.open(src_webp) as im:
                if im.size != (512, 512):
                    needs_reencode = True
        except Exception:
            needs_reencode = True

    if not needs_reencode:
        shutil.copy2(src_webp, dest_webp)
        return True, ""

    return encode_webp_under_limit(src_webp, dest_webp)


def build_tray_icon(first_webp: Path, imported_tray: Path, tray_path: Path):
    """Create 96x96 PNG tray icon strictly <= 50KB."""
    tmp_png = tray_path.with_name("tray_raw.png")
    run_cmd(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(first_webp),
            "-vf",
            "scale=96:96:flags=lanczos",
            "-frames:v",
            "1",
            str(tmp_png),
        ],
        timeout=30,
    )

    if tmp_png.exists():
        img = Image.open(tmp_png).convert("RGBA")
        tmp_png.unlink(missing_ok=True)
    elif imported_tray.exists():
        img = Image.open(imported_tray).convert("RGBA")
    else:
        img = Image.new("RGBA", (96, 96), (0, 168, 132, 255))

    if img.size != (96, 96):
        img = img.resize((96, 96), Image.Resampling.LANCZOS)

    img.save(tray_path, format="PNG", optimize=True)

    if tray_path.stat().st_size > MAX_TRAY_BYTES:
        for colors in (256, 128, 64, 32):
            quantized = img.quantize(colors=colors, method=Image.Quantize.FASTOCTREE)
            quantized.save(tray_path, format="PNG", optimize=True)
            if tray_path.stat().st_size <= MAX_TRAY_BYTES:
                break


def ensure_job(job_id=None):
    """Ensure a valid job exists in memory/disk, or create a new workspace job."""
    TEMP.mkdir(exist_ok=True)
    OUTPUT.mkdir(exist_ok=True)

    if job_id:
        safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", str(job_id))
        if safe_id and safe_id in jobs:
            job = jobs[safe_id]
            Path(job["dir"]).mkdir(parents=True, exist_ok=True)
            Path(job["assets_dir"]).mkdir(parents=True, exist_ok=True)
            return safe_id, job

    new_id = str(uuid.uuid4())[:8]
    job_dir = TEMP / new_id
    assets_dir = job_dir / "imported_assets"
    job_dir.mkdir(parents=True, exist_ok=True)
    assets_dir.mkdir(parents=True, exist_ok=True)

    job = {
        "title": "",
        "duration": 0,
        "video": None,
        "dir": str(job_dir),
        "assets_dir": str(assets_dir),
    }
    jobs[new_id] = job
    return new_id, job


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/en")
def index_en():
    return render_template("index_en.html")


@app.route("/media/<job_id>/<path:filename>")
def media(job_id, filename):
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", str(job_id))
    base_dir = (TEMP / safe_id).resolve()
    if not str(base_dir).startswith(str(TEMP.resolve())) or not base_dir.exists():
        return "Not found", 404
    target = (base_dir / filename).resolve()
    if not str(target).startswith(str(base_dir)) or not target.exists():
        return "Not found", 404
    return send_from_directory(base_dir, filename, conditional=True)


@app.route("/api/download", methods=["POST"])
def download_video():
    data = request.get_json() or {}
    url = (data.get("url") or "").strip()
    existing_job_id = data.get("job_id")

    if not url:
        return jsonify({"ok": False, "error": "請輸入 YouTube URL"}), 400

    job_id, job = ensure_job(existing_job_id)
    job_dir = Path(job["dir"])

    for old_f in job_dir.glob("raw_yt.*"):
        old_f.unlink(missing_ok=True)
    final_video = job_dir / "source.mp4"
    final_video.unlink(missing_ok=True)

    out_tpl = str(job_dir / "raw_yt.%(ext)s")
    ydl_opts = {
        "format": "bestvideo[height<=720]+bestaudio/best[height<=720]/bestvideo+bestaudio/best",
        "outtmpl": out_tpl,
        "quiet": True,
        "no_warnings": False,
        "noplaylist": True,
        "merge_output_format": "mp4",
        "js_runtimes": {"node": {}},
        "remote_components": ["ejs:github"],
        "postprocessors": [
            {
                "key": "FFmpegVideoConvertor",
                "preferedformat": "mp4",
            }
        ],
    }

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=True)
            title = info.get("title", "video")
            files = sorted(job_dir.glob("raw_yt.*"), key=lambda p: p.stat().st_mtime, reverse=True)
            if not files:
                return jsonify({"ok": False, "error": "下載失敗，搵唔到檔案"}), 500
            video_path = files[0]

        normalize_video_for_editor(video_path, final_video)
        for f in job_dir.glob("raw_yt.*"):
            f.unlink(missing_ok=True)
    except Exception as e:
        err_msg = str(e)
        if "Requested format is not available" in err_msg:
            err_msg = "呢條片嘅格式暫時攞唔到，試下另一條片"
        elif "403" in err_msg or "Forbidden" in err_msg:
            err_msg = "下載被拒絕 (403)。可能係地區限制、版權保護或者暫時唔得，試下換另一條片"
        elif "Private video" in err_msg or "unavailable" in err_msg.lower():
            err_msg = "呢條片唔公開或者已經刪除"
        return jsonify({"ok": False, "error": f"下載失敗: {err_msg}"}), 500

    dur = get_duration(final_video)
    job["title"] = title
    job["duration"] = dur
    job["video"] = str(final_video)

    return jsonify(
        {
            "ok": True,
            "job_id": job_id,
            "title": title,
            "duration": dur,
            "video_url": f"/media/{job_id}/source.mp4",
        }
    )


@app.route("/api/upload_video", methods=["POST"])
def upload_video():
    file = request.files.get("file")
    if not file or not file.filename:
        return jsonify({"ok": False, "error": "請選擇要上傳的影片檔案"}), 400

    existing_job_id = request.form.get("job_id")
    job_id, job = ensure_job(existing_job_id)
    job_dir = Path(job["dir"])

    ext = Path(file.filename).suffix.lower() or ".mp4"
    allowed_exts = {".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v", ".ts", ".flv"}
    if ext not in allowed_exts:
        return jsonify({"ok": False, "error": f"不支援的影片格式：{ext}"}), 400

    raw_upload = job_dir / f"raw_upload{ext}"
    final_video = job_dir / "source.mp4"
    raw_upload.unlink(missing_ok=True)
    final_video.unlink(missing_ok=True)

    try:
        file.save(str(raw_upload))
        normalize_video_for_editor(raw_upload, final_video)
        raw_upload.unlink(missing_ok=True)

        title = Path(file.filename).stem
        dur = get_duration(final_video)
        job["title"] = title
        job["duration"] = dur
        job["video"] = str(final_video)

        return jsonify(
            {
                "ok": True,
                "job_id": job_id,
                "title": title,
                "duration": dur,
                "video_url": f"/media/{job_id}/source.mp4",
            }
        )
    except Exception as e:
        raw_upload.unlink(missing_ok=True)
        return jsonify({"ok": False, "error": str(e)}), 500


@app.route("/api/import_pack", methods=["POST"])
def import_pack():
    """
    Import a previously exported sticker pack zip so user can reorder or add clips.
    Supports:
    - title.txt + author.txt + 01.webp / 01.opus...
    - Legacy contents.json / metadata.json packs
    """
    if "file" not in request.files:
        return jsonify({"ok": False, "error": "未收到 zip 檔案"}), 400

    uploaded = request.files["file"]
    if not uploaded.filename:
        return jsonify({"ok": False, "error": "檔案名稱空白"}), 400

    if not uploaded.filename.lower().endswith(".zip"):
        return jsonify({"ok": False, "error": "只支援匯入之前匯出嘅 .zip 檔案"}), 400

    existing_job_id = request.form.get("job_id")
    job_id, job = ensure_job(existing_job_id)
    job_dir = Path(job["dir"])
    assets_dir = Path(job["assets_dir"])
    extract_dir = job_dir / f"import_{uuid.uuid4().hex[:6]}"
    extract_dir.mkdir(parents=True, exist_ok=True)

    zip_upload_path = extract_dir / "uploaded.zip"
    uploaded.save(zip_upload_path)

    try:
        safe_zip_extract(zip_upload_path, extract_dir)
    except Exception as e:
        shutil.rmtree(extract_dir, ignore_errors=True)
        return jsonify({"ok": False, "error": f"解壓失敗: {e}"}), 400

    pack_name = ""
    publisher = "我"
    sticker_pairs = []
    pack_root = extract_dir

    webp_at_root = sorted(extract_dir.glob("*.webp"))
    if not webp_at_root:
        sub_webps = sorted(extract_dir.glob("*/*.webp"))
        if sub_webps:
            pack_root = sub_webps[0].parent

    contents_candidates = list(extract_dir.glob("contents.json")) + list(extract_dir.glob("*/contents.json"))

    if contents_candidates:
        contents_path = contents_candidates[0]
        pack_root = contents_path.parent
        try:
            with open(contents_path, "r", encoding="utf-8") as f:
                contents_data = json.load(f)
            packs = contents_data.get("sticker_packs") or []
            if packs:
                pack = packs[0]
                pack_name = (pack.get("name") or "").strip()
                publisher = (pack.get("publisher") or "我").strip()
                for st in (pack.get("stickers") or []):
                    img_rel = st.get("image_file")
                    if not img_rel:
                        continue
                    src_img = (pack_root / img_rel).resolve()
                    if not src_img.exists() or not src_img.is_file():
                        continue
                    snd_rel = st.get("sound_file") or st.get("audio_file")
                    src_snd = (pack_root / snd_rel).resolve() if snd_rel else None
                    if src_snd and (not src_snd.exists() or not src_snd.is_file() or src_snd.stat().st_size == 0):
                        src_snd = None
                    sticker_pairs.append((src_img, src_snd))
        except Exception as e:
            shutil.rmtree(extract_dir, ignore_errors=True)
            return jsonify({"ok": False, "error": f"讀取 contents.json 失敗: {e}"}), 400
    else:
        title_file = pack_root / "title.txt"
        author_file = pack_root / "author.txt"
        if title_file.exists() and title_file.is_file():
            pack_name = title_file.read_text(encoding="utf-8", errors="ignore").strip()
        if author_file.exists() and author_file.is_file():
            publisher = author_file.read_text(encoding="utf-8", errors="ignore").strip() or "我"

        def natural_key(p: Path):
            return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", p.stem)]

        webp_files = sorted(pack_root.glob("*.webp"), key=natural_key)
        for wp in webp_files:
            op = wp.with_suffix(".opus")
            src_snd = op if (op.exists() and op.is_file() and op.stat().st_size > 0) else None
            sticker_pairs.append((wp, src_snd))

    imported_items = []
    for idx, (src_img, src_snd) in enumerate(sticker_pairs):
        uid = uuid.uuid4().hex[:8]
        stored_webp = f"imp_{idx+1:02d}_{uid}.webp"
        shutil.copy2(src_img, assets_dir / stored_webp)

        stored_opus = None
        if src_snd:
            stored_opus = f"imp_{idx+1:02d}_{uid}.opus"
            shutil.copy2(src_snd, assets_dir / stored_opus)

        imported_items.append(
            {
                "kind": "existing",
                "webp_asset": stored_webp,
                "opus_asset": stored_opus,
                "preview_url": f"/media/{job_id}/imported_assets/{stored_webp}",
                "audio_url": f"/media/{job_id}/imported_assets/{stored_opus}" if stored_opus else None,
            }
        )

    src_tray = pack_root / "tray.png"
    if src_tray.exists() and src_tray.is_file():
        shutil.copy2(src_tray, assets_dir / "tray_imported.png")

    shutil.rmtree(extract_dir, ignore_errors=True)

    if not imported_items:
        return jsonify({"ok": False, "error": "匯入 zip 入面搵唔到有效嘅 .webp sticker 檔案"}), 400

    return jsonify(
        {
            "ok": True,
            "job_id": job_id,
            "pack_name": pack_name,
            "publisher": publisher,
            "items": imported_items,
        }
    )


@app.route("/api/export", methods=["POST"])
def export_pack():
    data = request.get_json() or {}
    job_id = data.get("job_id")
    pack_name = (data.get("pack_name") or "My Stickers").strip()[:128]
    publisher = (data.get("publisher") or "Me").strip()[:128]
    segments = data.get("segments") or []
    crop = data.get("crop") or {"x": 0, "y": 0, "size": 1.0}

    if len(segments) < 3:
        return jsonify({"ok": False, "error": "最少要 3 個片段先可以匯出"}), 400
    if len(segments) > 30:
        return jsonify({"ok": False, "error": "最多 30 個片段"}), 400

    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", str(job_id or ""))
    job_dir = TEMP / safe_id if safe_id else None
    if not job_dir or not job_dir.exists():
        return jsonify({"ok": False, "error": "工作階段唔存在或已被清除，請先載入影片或匯入舊 pack"}), 400

    video_path = job_dir / "source.mp4"
    assets_dir = job_dir / "imported_assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    work = job_dir / "export"
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)

    has_video_seg = any((seg.get("kind") or "video") != "existing" for seg in segments)
    w, h = 1280, 720
    if has_video_seg:
        if not video_path.exists():
            return jsonify({"ok": False, "error": "有新影片片段要轉檔，但來源影片唔存在，請重新載入或上傳影片"}), 400
        w, h = get_video_dimensions(video_path)

    cx = float(crop.get("x", 0.0))
    cy = float(crop.get("y", 0.0))
    cs = float(crop.get("size", 1.0))
    cs = max(0.05, min(1.0, cs))
    side = max(16, min(w, h, int(round(min(w, h) * cs))))
    x = max(0, min(w - side, int(round(cx * w))))
    y = max(0, min(h - side, int(round(cy * h))))

    temp_pairs = []

    for i, seg in enumerate(segments):
        kind = seg.get("kind") or "video"

        tmp_webp_name = f"tmp_{i+1:02d}.webp"
        tmp_opus_name = f"tmp_{i+1:02d}.opus"
        tmp_webp_path = work / tmp_webp_name
        tmp_opus_path = work / tmp_opus_name

        if kind == "existing":
            src_webp_name = seg.get("webp_asset") or ""
            src_webp = (assets_dir / src_webp_name).resolve()
            if not src_webp_name or not str(src_webp).startswith(str(assets_dir.resolve())) or not src_webp.exists():
                return jsonify({"ok": False, "error": f"搵唔到原有 sticker 圖片 (第 {i+1} 張)"}), 400

            ok, err = ensure_existing_webp_compliant(src_webp, tmp_webp_path)
            if not ok:
                return jsonify({"ok": False, "error": f"第 {i+1} 張舊 sticker 規格修正失敗: {err}"}), 500

            has_tmp_opus = False
            src_opus_name = seg.get("opus_asset")
            if src_opus_name:
                src_opus = (assets_dir / src_opus_name).resolve()
                if str(src_opus).startswith(str(assets_dir.resolve())) and src_opus.exists() and src_opus.stat().st_size > 0:
                    shutil.copy2(src_opus, tmp_opus_path)
                    has_tmp_opus = True

            temp_pairs.append((tmp_webp_path, tmp_opus_path if has_tmp_opus else None))
        else:
            start = float(seg.get("start", 0))
            end = float(seg.get("end", start + 3))
            duration = max(0.5, min(10.0, end - start))
            audio_offset = float(seg.get("audio_offset", 0.0))
            audio_offset = max(-2.0, min(2.0, audio_offset))

            ok, err = encode_webp_under_limit(
                video_path,
                tmp_webp_path,
                start=start,
                duration=duration,
                crop_params=(side, x, y),
            )
            if not ok or not tmp_webp_path.exists():
                return jsonify({"ok": False, "error": f"轉 WebP 失敗 (片段 {i+1}): {err}"}), 500

            audio_start = max(0.0, start + audio_offset)
            af_filters = ["aresample=async=1", "asetpts=PTS-STARTPTS"]
            if audio_offset > 0:
                delay_ms = int(round(audio_offset * 1000))
                af_filters.insert(0, f"adelay={delay_ms}:all=1")
            af_str = ",".join(af_filters)

            cmd_opus = [
                "ffmpeg",
                "-y",
                "-ss",
                f"{audio_start:.3f}",
                "-t",
                f"{duration:.3f}",
                "-i",
                str(video_path),
                "-vn",
                "-ac",
                "1",
                "-ar",
                "48000",
                "-af",
                af_str,
                "-c:a",
                "libopus",
                "-b:a",
                "32k",
                "-map_metadata",
                "-1",
                str(tmp_opus_path),
            ]
            ok, _, _ = run_cmd(cmd_opus, timeout=60)
            has_tmp_opus = ok and tmp_opus_path.exists() and tmp_opus_path.stat().st_size > 0
            if not has_tmp_opus and tmp_opus_path.exists():
                tmp_opus_path.unlink(missing_ok=True)

            temp_pairs.append((tmp_webp_path, tmp_opus_path if has_tmp_opus else None))

    first_webp_path = None
    for idx, (t_webp, t_opus) in enumerate(temp_pairs):
        final_webp_name = f"{idx+1:02d}.webp"
        final_webp_path = work / final_webp_name
        t_webp.replace(final_webp_path)
        if idx == 0:
            first_webp_path = final_webp_path

        if t_opus and t_opus.exists() and t_opus.stat().st_size > 0:
            final_opus_name = f"{idx+1:02d}.opus"
            final_opus_path = work / final_opus_name
            t_opus.replace(final_opus_path)

    tray_path = work / "tray.png"
    build_tray_icon(first_webp_path, assets_dir / "tray_imported.png", tray_path)

    with open(work / "title.txt", "w", encoding="utf-8") as f:
        f.write(pack_name)

    with open(work / "author.txt", "w", encoding="utf-8") as f:
        f.write(publisher)

    OUTPUT.mkdir(exist_ok=True)
    zip_name = f"{secure_filename(pack_name) or 'sticker_pack'}_{safe_id}.zip"
    zip_path = OUTPUT / zip_name
    if zip_path.exists():
        zip_path.unlink()
    shutil.make_archive(str(zip_path.with_suffix("")), "zip", work)

    return jsonify(
        {
            "ok": True,
            "download_url": f"/download/{zip_name}",
            "filename": zip_name,
            "count": len(temp_pairs),
        }
    )


@app.route("/download/<path:filename>")
def download(filename):
    target = (OUTPUT / filename).resolve()
    if not str(target).startswith(str(OUTPUT.resolve())) or not target.exists():
        return "Not found", 404
    return send_file(target, as_attachment=True)


@app.route("/api/clear_outputs", methods=["POST"])
def clear_outputs():
    """Delete all exported zip files inside output/."""
    deleted_count = 0
    if OUTPUT.exists():
        for item in OUTPUT.iterdir():
            try:
                if item.is_file() or item.is_symlink():
                    item.unlink(missing_ok=True)
                    deleted_count += 1
                elif item.is_dir():
                    shutil.rmtree(item, ignore_errors=True)
                    deleted_count += 1
            except Exception:
                pass
    OUTPUT.mkdir(exist_ok=True)
    return jsonify({"ok": True, "deleted": deleted_count})


@app.route("/api/clear_temp", methods=["POST"])
def clear_temp():
    """Delete all temporary workspace folders and reset in-memory jobs."""
    deleted_count = 0
    if TEMP.exists():
        for item in TEMP.iterdir():
            try:
                if item.is_dir():
                    shutil.rmtree(item, ignore_errors=True)
                    deleted_count += 1
                elif item.is_file() or item.is_symlink():
                    item.unlink(missing_ok=True)
                    deleted_count += 1
            except Exception:
                pass
    jobs.clear()
    TEMP.mkdir(exist_ok=True)
    return jsonify({"ok": True, "deleted": deleted_count})


if __name__ == "__main__":
    print("=" * 50)
    print("WhatsApp Sound Sticker Tool")
    print("Open -> http://127.0.0.1:5000")
    print("=" * 50)
    app.run(host="127.0.0.1", port=5000, debug=False, threaded=True)