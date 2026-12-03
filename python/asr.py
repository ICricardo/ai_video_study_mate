"""本地语音转写：faster-whisper（CPU int8）。
用法：python asr.py --audio a.wav --model small --lang zh --out out.json
进度以 "PROGRESS <0-100>" 打到 stderr，供 node 侧解析。
"""
import argparse
import json
import os
import sys
import wave

os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def audio_duration(path):
    try:
        with wave.open(path, "rb") as f:
            return f.getnframes() / float(f.getframerate())
    except Exception:
        return 0.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--model", default="small")
    ap.add_argument("--lang", default="zh")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    from faster_whisper import WhisperModel

    log("PROGRESS 2")
    log(f"加载语音模型 {args.model}（首次会自动下载，约 100-500MB）…")
    model = WhisperModel(args.model, device="cpu", compute_type="int8", download_root=os.path.join(os.path.dirname(__file__), "models"))

    total = audio_duration(args.audio) or 1.0
    log("PROGRESS 8")

    segments, info = model.transcribe(
        args.audio,
        language=args.lang,
        beam_size=5,
        vad_filter=True,
        vad_parameters=dict(min_silence_duration_ms=400),
        condition_on_previous_text=False,
        initial_prompt="以下是普通话的课程讲解，请使用简体中文并加上标点。",
    )

    out = []
    last_report = 0
    for seg in segments:
        text = (seg.text or "").strip()
        if not text:
            continue
        out.append({"start": round(seg.start, 2), "end": round(seg.end, 2), "text": text})
        pct = min(99, int(seg.end / total * 90) + 8)
        if pct > last_report:
            last_report = pct
            log(f"PROGRESS {pct}")

    with open(args.out, "w", encoding="utf-8") as f:
        json.dump({"duration": total, "language": info.language, "segments": out}, f, ensure_ascii=False)

    log("PROGRESS 100")
    log(f"完成，共 {len(out)} 句")


if __name__ == "__main__":
    main()
