"""Stage 3 Cached English Voice Engine (Kokoro-82M + Edge-Andrew A/B Compare).

Implements:
- Primary neural TTS via lazy-imported ``kokoro_onnx`` (``am_michael`` / ``am_adam``)
- Secondary/comparator TTS powered exclusively by Gemini Native Audio TTS.
- Mandatory v1.2 ``ab_compare`` mode producing side-by-side Kokoro + Edge-Andrew renders
- Automatic transparent failover from Kokoro to Edge-Andrew on runtime/model error
- Deterministic per-scene SHA-256 caching via ``ContentAddressedCache``
- Configurable ``TRACK_B_MODELS_DIR`` with ``track-b-models-*`` bundle namespacing
- Zero-drift 48kHz 30fps quantization and amplitude envelope extraction
"""

from __future__ import annotations

import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor
import inspect
import json
import logging
import os
from pathlib import Path
import platform
import shutil
import sys
import tempfile
import time
import traceback
from typing import Any, Callable, Literal

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.alignment import (
    WhisperToken,
    align_words_to_script,
    transcribe_words_faster_whisper,
)
from track_b.cache import (
    DEFAULT_CACHE_ROOT,
    ContentAddressedCache,
    build_model_cache_key,
    build_stage_cache_key,
)
from track_b.quantizer import (
    DEFAULT_TAIL_BUFFER_MS,
    TARGET_SAMPLE_RATE,
    convert_audio_to_pcm48k_wav,
    extract_frame_amplitude_envelope,
    quantize_scene_audio,
    read_pcm16_mono_wav,
    stitch_quantized_chapter,
    trim_leading_silence_safe,
    write_pcm16_mono_wav,
)
from track_b.schemas import (
    ChapterScript,
    QuantizedChapterTimeline,
    QuantizedSceneTiming,
    SceneBeat,
    TrackBJobConfig,
    WordTimestamp,
)
from track_b.vault_reader import scrub_text

logger = logging.getLogger(__name__)

VOICE_ENGINE_VERSION = "track-b-voice-v1.0"
DEFAULT_KOKORO_VOICE = "am_michael"
SECONDARY_KOKORO_VOICE = "am_adam"
DEFAULT_COMPARATOR_GEMINI_VOICE = "Charon"
DEFAULT_COMPARATOR_RATE = "+0%"
DEFAULT_COMPARATOR_PITCH = "+0Hz"

DEFAULT_KOKORO_MODEL_URL = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/"
    "model-files-v1.0/kokoro-v1.0.onnx"
)
DEFAULT_KOKORO_VOICES_URL = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/"
    "model-files-v1.0/voices-v1.0.bin"
)

DEFAULT_MODELS_DIR = Path(
    os.environ.get("TRACK_B_MODELS_DIR") or (Path.home() / ".cache" / "track_b_models")
)

EngineChoice = Literal["kokoro", "edge_andrew"]
TTSCallable = Callable[[str, Path], Path | str | None]


class VoiceSynthesisError(RuntimeError):
    """Raised when both primary and fallback voice synthesis backends fail."""


def get_models_dir(models_dir: Path | str | None = None) -> Path:
    """Resolve configurable TRACK_B_MODELS_DIR root."""
    if models_dir is not None:
        return Path(models_dir)
    env_dir = os.environ.get("TRACK_B_MODELS_DIR", "").strip()
    if env_dir:
        return Path(env_dir)
    return DEFAULT_MODELS_DIR


def get_model_bundle_key(bundle_version: str = "v1-english") -> str:
    """Build deterministic v1.2 model bundle key matching track-b-models-* namespace."""
    os_name = platform.system().lower() or sys.platform.lower()
    py_ver = f"{sys.version_info.major}.{sys.version_info.minor}"
    return build_model_cache_key(os_name, py_ver, bundle_version)


def _atomic_write_json(dest: Path, data: Any) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    payload_bytes = (
        json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    ).encode("utf-8")
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(payload_bytes)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, dest)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _atomic_copy_file(src: Path, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        with src.open("rb") as src_h, os.fdopen(fd, "wb") as dst_h:
            shutil.copyfileobj(src_h, dst_h, length=65_536)
            dst_h.flush()
            os.fsync(dst_h.fileno())
        os.replace(tmp_path, dest)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _download_file_with_retry(
    url: str,
    dest: Path,
    *,
    max_retries: int = 3,
    timeout_sec: float = 60.0,
) -> Path:
    """Download a model artifact atomically with bounded retries and size verification."""
    if dest.is_file() and dest.stat().st_size > 0:
        return dest

    import urllib.request  # Lazy network import

    dest.parent.mkdir(parents=True, exist_ok=True)
    last_exc: Exception | None = None

    for attempt in range(max_retries):
        fd, tmp_name = tempfile.mkstemp(
            prefix=f".{dest.name}.", suffix=".part", dir=str(dest.parent)
        )
        tmp_path = Path(tmp_name)
        try:
            bytes_written = 0
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "track-b-voice-engine/1.0"},
            )
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp, os.fdopen(
                fd, "wb"
            ) as out_handle:
                while True:
                    chunk = resp.read(65_536)
                    if not chunk:
                        break
                    out_handle.write(chunk)
                    bytes_written += len(chunk)
                out_handle.flush()
                os.fsync(out_handle.fileno())

            if bytes_written <= 0:
                raise RuntimeError(f"Downloaded 0 bytes from {url}")
            os.replace(tmp_path, dest)
            return dest
        except Exception as exc:
            last_exc = exc
            tmp_path.unlink(missing_ok=True)
            if attempt + 1 < max_retries:
                time.sleep(min(4.0, 0.5 * (2**attempt)))

    raise VoiceSynthesisError(
        f"Failed downloading model asset {dest.name} after {max_retries} attempts: {last_exc}"
    ) from last_exc


class KokoroBackend:
    """Primary documentary voice backend powered by lazy-imported kokoro-onnx."""

    def __init__(
        self,
        models_dir: Path | str | None = None,
        voice: str = DEFAULT_KOKORO_VOICE,
        speed: float = 1.0,
        lang: str = "en-us",
        max_download_retries: int = 3,
    ) -> None:
        self.models_dir = get_models_dir(models_dir)
        self.voice = voice
        self.speed = speed
        self.lang = lang
        self.max_download_retries = max_download_retries
        self._kokoro_instance: Any = None

    def _resolve_model_files(self) -> tuple[Path, Path]:
        bundle_dir = self.models_dir / get_model_bundle_key("v1-kokoro")

        env_model = os.environ.get("KOKORO_MODEL_PATH", "").strip()
        env_voices = os.environ.get("KOKORO_VOICES_PATH", "").strip()
        model_url = os.environ.get("KOKORO_MODEL_URL", "").strip() or DEFAULT_KOKORO_MODEL_URL
        voices_url = os.environ.get("KOKORO_VOICES_URL", "").strip() or DEFAULT_KOKORO_VOICES_URL

        direct_model = self.models_dir / "kokoro-v1.0.onnx"
        direct_voices = self.models_dir / "voices-v1.0.bin"

        model_path = (
            Path(env_model)
            if env_model
            else (direct_model if direct_model.is_file() else bundle_dir / "kokoro-v1.0.onnx")
        )
        voices_path = (
            Path(env_voices)
            if env_voices
            else (direct_voices if direct_voices.is_file() else bundle_dir / "voices-v1.0.bin")
        )

        if not model_path.is_file() or model_path.stat().st_size == 0:
            if env_model:
                raise VoiceSynthesisError(f"KOKORO_MODEL_PATH missing or empty: {model_path}")
            _download_file_with_retry(
                model_url, model_path, max_retries=self.max_download_retries
            )

        if not voices_path.is_file() or voices_path.stat().st_size == 0:
            if env_voices:
                raise VoiceSynthesisError(f"KOKORO_VOICES_PATH missing or empty: {voices_path}")
            _download_file_with_retry(
                voices_url, voices_path, max_retries=self.max_download_retries
            )

        return model_path, voices_path

    def _get_kokoro(self) -> Any:
        if self._kokoro_instance is None:
            from kokoro_onnx import Kokoro  # Lazy ML import

            model_path, voices_path = self._resolve_model_files()
            self._kokoro_instance = Kokoro(str(model_path), str(voices_path))
        return self._kokoro_instance

    def synthesize(self, text: str, out_wav_path: Path | str) -> Path:
        """Synthesize text via Kokoro-82M and convert to 48kHz 16-bit mono PCM WAV."""
        import soundfile as sf  # Lazy ML audio import

        out_path = Path(out_wav_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        kokoro = self._get_kokoro()
        samples, sample_rate = kokoro.create(
            text, voice=self.voice, speed=self.speed, lang=self.lang
        )

        fd, tmp_name = tempfile.mkstemp(
            prefix=".kokoro_", suffix=".wav", dir=str(out_path.parent)
        )
        os.close(fd)
        tmp_24k = Path(tmp_name)
        try:
            sf.write(str(tmp_24k), samples, int(sample_rate), subtype="PCM_16")
            return convert_audio_to_pcm48k_wav(tmp_24k, out_path)
        finally:
            tmp_24k.unlink(missing_ok=True)


class EdgeAndrewBackend:
    """Secondary/comparator voice backend powered by Gemini Native Audio TTS."""

    def __init__(
        self,
        voice: str = "Charon",
        rate: str = "+0%",
        pitch: str = "+0Hz",
    ) -> None:
        self.voice = "Charon" if "hamed" in voice.lower() or "andrew" in voice.lower() or not voice else voice
        self.rate = rate
        self.pitch = pitch

    def synthesize(self, text: str, out_wav_path: Path | str) -> Path:
        """Synthesize text via Gemini TTS and convert audio -> 48kHz 16-bit mono PCM WAV."""
        import base64
        import json as _json
        import urllib.parse
        import urllib.request

        out_path = Path(out_wav_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        api_key = (os.environ.get("GEMINI_API_KEY") or "").strip()
        if not api_key:
            raise VoiceSynthesisError("GEMINI_API_KEY is required for comparator TTS synthesis.")

        prompt_text = f"Read with authoritative documentary clarity and natural human pacing:\n\n{text}"
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"gemini-2.5-flash-preview-tts:generateContent?key={urllib.parse.quote(api_key)}"
        )
        body = {
            "contents": [{"parts": [{"text": prompt_text}]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": self.voice}}},
            },
        }
        req = urllib.request.Request(
            url,
            data=_json.dumps(body, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            parsed = _json.loads(resp.read().decode("utf-8"))
        parts = ((parsed.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
        inline = next((p.get("inlineData") for p in parts if isinstance(p, dict) and p.get("inlineData")), None)
        if not inline or not inline.get("data"):
            raise VoiceSynthesisError("Gemini TTS produced empty audio output for comparator synthesis")
        raw_bytes = base64.b64decode(inline["data"])
        fd, tmp_name = tempfile.mkstemp(prefix=".gem_", suffix=".wav", dir=str(out_path.parent))
        os.close(fd)
        tmp_wav = Path(tmp_name)
        try:
            if raw_bytes[:4] == b"RIFF":
                tmp_wav.write_bytes(raw_bytes)
            else:
                import wave as _wave

                with _wave.open(str(tmp_wav), "wb") as wf:
                    wf.setnchannels(1)
                    wf.setsampwidth(2)
                    wf.setframerate(24000)
                    wf.writeframes(raw_bytes)
            return convert_audio_to_pcm48k_wav(tmp_wav, out_path)
        finally:
            tmp_wav.unlink(missing_ok=True)


class TrackBVoiceEngine:
    """Cached English TTS + Forced Alignment + Zero-Drift Chapter Audio Compiler."""

    def __init__(
        self,
        cache: ContentAddressedCache,
        config: TrackBJobConfig,
        *,
        models_dir: Path | str | None = None,
        kokoro_voice: str = DEFAULT_KOKORO_VOICE,
        edge_voice: str = DEFAULT_COMPARATOR_GEMINI_VOICE,
        kokoro_fn: TTSCallable | None = None,
        edge_fn: TTSCallable | None = None,
        align_fn: Callable[..., Any] | None = None,
        tail_buffer_ms: int = DEFAULT_TAIL_BUFFER_MS,
    ) -> None:
        self.cache = cache
        self.config = config
        self.models_dir = get_models_dir(models_dir)
        self.kokoro_voice = kokoro_voice
        self.edge_voice = edge_voice
        self.kokoro_fn = kokoro_fn
        self.edge_fn = edge_fn
        self.align_fn = align_fn
        self.tail_buffer_ms = tail_buffer_ms

        self._kokoro_backend: KokoroBackend | None = None
        self._edge_backend: EdgeAndrewBackend | None = None
        self._last_scene_cache_hit: bool = False

    @property
    def whisper_download_root(self) -> Path:
        direct = self.models_dir / "faster_whisper"
        if direct.is_dir():
            return direct
        return self.models_dir / get_model_bundle_key("v1-whisper")

    def _get_kokoro_callable(self) -> TTSCallable:
        if self.kokoro_fn is not None:
            return self.kokoro_fn
        if self._kokoro_backend is None:
            self._kokoro_backend = KokoroBackend(
                models_dir=self.models_dir, voice=self.kokoro_voice
            )
        return self._kokoro_backend.synthesize

    def _get_edge_callable(self) -> TTSCallable:
        if self.edge_fn is not None:
            return self.edge_fn
        if self._edge_backend is None:
            self._edge_backend = EdgeAndrewBackend(voice=self.edge_voice)
        return self._edge_backend.synthesize

    @staticmethod
    def _run_tts_to_48k_wav(
        tts_fn: TTSCallable,
        text: str,
        synth_tmp_path: Path,
        out_wav_path: Path,
    ) -> Path:
        synth_tmp_path.parent.mkdir(parents=True, exist_ok=True)
        returned = tts_fn(text, synth_tmp_path)
        produced = Path(returned) if returned is not None else synth_tmp_path
        if not produced.is_file() or produced.stat().st_size == 0:
            raise VoiceSynthesisError(f"TTS backend returned missing/empty file: {produced}")
        return convert_audio_to_pcm48k_wav(produced, out_wav_path)

    def _invoke_alignment(
        self,
        narration_text: str,
        raw_wav_path: Path,
        raw_audio_ms: float,
    ) -> list[WordTimestamp]:
        if self.align_fn is None:
            whisper_tokens = transcribe_words_faster_whisper(
                raw_wav_path,
                model_size=self.config.whisper_model,
                download_root=self.whisper_download_root,
            )
            return align_words_to_script(
                narration_text,
                whisper_tokens,
                raw_audio_ms,
                fps=self.config.fps,
            )

        sig = inspect.signature(self.align_fn)
        params = list(sig.parameters.values())
        positional_count = sum(
            1
            for p in params
            if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
        )
        has_varargs = any(p.kind == inspect.Parameter.VAR_POSITIONAL for p in params)

        if positional_count == 1 and not has_varargs:
            raw_out = self.align_fn(raw_wav_path)
        elif params and params[0].name in ("wav_path", "audio_path", "path"):
            raw_out = self.align_fn(raw_wav_path, narration_text, raw_audio_ms)
        else:
            raw_out = self.align_fn(narration_text, raw_wav_path, raw_audio_ms)

        items = list(raw_out or [])
        if not items:
            return align_words_to_script(
                narration_text, [], raw_audio_ms, fps=self.config.fps
            )
        if isinstance(items[0], WhisperToken):
            return align_words_to_script(
                narration_text, items, raw_audio_ms, fps=self.config.fps
            )
        if isinstance(items[0], WordTimestamp):
            return [WordTimestamp.model_validate(item) for item in items]
        if isinstance(items[0], dict) and "text" in items[0] and "start_frame" not in items[0]:
            tokens = [WhisperToken(**item) for item in items]
            return align_words_to_script(
                narration_text, tokens, raw_audio_ms, fps=self.config.fps
            )
        return [WordTimestamp.model_validate(item) for item in items]

    def synthesize_scene(
        self,
        scene: SceneBeat,
        work_dir: Path | str,
        engine_override: EngineChoice | None = None,
        *,
        allow_kokoro_fallback: bool = True,
    ) -> tuple[Path, list[WordTimestamp], str]:
        """Synthesize (or restore from SHA-256 cache) 48kHz raw WAV and word timings for one SceneBeat."""
        work_path = Path(work_dir)
        work_path.mkdir(parents=True, exist_ok=True)

        active_engine: EngineChoice = engine_override or (
            "kokoro"
            if self.config.voice_engine in ("kokoro", "ab_compare")
            else "edge_andrew"
        )
        if active_engine not in ("kokoro", "edge_andrew"):
            raise ValueError(f"Unsupported engine override {active_engine!r}")

        voice_id = self.kokoro_voice if active_engine == "kokoro" else self.edge_voice
        cache_payload = {
            "voice_engine_version": VOICE_ENGINE_VERSION,
            "narration_text": scene.narration_text,
            "engine": active_engine,
            "voice_id": voice_id,
            "whisper_model": self.config.whisper_model,
            "pause_after_ms": scene.pause_after_ms,
        }
        meta_cache_key = build_stage_cache_key("voice_scene", cache_payload)
        wav_cache_key = build_stage_cache_key("voice_scene_wav", cache_payload)

        raw_out_wav = work_path / f"{scene.scene_id}_{active_engine}_raw.wav"

        cached_meta = self.cache.get_json(meta_cache_key)
        cached_wav = self.cache.get_file(wav_cache_key)
        if cached_meta is not None and cached_wav is not None and cached_wav.is_file():
            try:
                word_timings = [
                    WordTimestamp.model_validate(w) for w in cached_meta["word_timings"]
                ]
                used_engine = str(cached_meta.get("used_engine") or active_engine)
                _atomic_copy_file(cached_wav, raw_out_wav)
                self._last_scene_cache_hit = True
                return raw_out_wav, word_timings, used_engine
            except Exception as exc:
                logger.warning(
                    "Invalid cached voice entry for scene %s; re-synthesizing (%s)",
                    scene.scene_id,
                    exc,
                )

        self._last_scene_cache_hit = False
        synth_tmp = work_path / f".{scene.scene_id}_{active_engine}_synth.wav"
        used_engine: str = active_engine

        try:
            if active_engine == "kokoro":
                try:
                    self._run_tts_to_48k_wav(
                        self._get_kokoro_callable(),
                        scene.narration_text,
                        synth_tmp,
                        raw_out_wav,
                    )
                except Exception as kokoro_exc:
                    if not allow_kokoro_fallback:
                        raise
                    logger.warning(
                        "Kokoro synthesis failed for scene %s (%s); failing over to Edge-Andrew (%s).",
                        scene.scene_id,
                        kokoro_exc,
                        self.edge_voice,
                    )
                    synth_tmp.unlink(missing_ok=True)
                    try:
                        self._run_tts_to_48k_wav(
                            self._get_edge_callable(),
                            scene.narration_text,
                            synth_tmp,
                            raw_out_wav,
                        )
                        used_engine = "edge_andrew_fallback"
                    except Exception as edge_exc:
                        raise VoiceSynthesisError(
                            f"Kokoro failed ({kokoro_exc}) and Edge-Andrew fallback failed ({edge_exc})"
                        ) from edge_exc
            else:
                self._run_tts_to_48k_wav(
                    self._get_edge_callable(),
                    scene.narration_text,
                    synth_tmp,
                    raw_out_wav,
                )
        finally:
            if synth_tmp != raw_out_wav:
                synth_tmp.unlink(missing_ok=True)

        # Trim excessive leading dead silence while preserving 20ms breath lead
        samples, sr = read_pcm16_mono_wav(raw_out_wav)
        trimmed = trim_leading_silence_safe(samples, sample_rate=sr)
        if len(trimmed) > 0 and len(trimmed) < len(samples):
            write_pcm16_mono_wav(raw_out_wav, trimmed, sr)
            samples = trimmed

        raw_audio_ms = (len(samples) / float(TARGET_SAMPLE_RATE)) * 1000.0
        word_timings = self._invoke_alignment(
            scene.narration_text, raw_out_wav, raw_audio_ms
        )

        self.cache.put_file(
            wav_cache_key,
            raw_out_wav,
            metadata={
                "stage": "voice_scene_wav",
                "scene_id": scene.scene_id,
                "used_engine": used_engine,
            },
        )
        self.cache.put_json(
            meta_cache_key,
            {
                "scene_id": scene.scene_id,
                "used_engine": used_engine,
                "raw_audio_ms": round(raw_audio_ms, 3),
                "word_timings": [w.model_dump(mode="json") for w in word_timings],
            },
            metadata={
                "stage": "voice_scene",
                "scene_id": scene.scene_id,
                "used_engine": used_engine,
            },
        )

        return raw_out_wav, word_timings, used_engine

    def _compile_single_engine_chapter(
        self,
        chapter: ChapterScript,
        target_dir: Path,
        *,
        engine_override: EngineChoice,
        start_frame_offset: int,
        allow_kokoro_fallback: bool = True,
    ) -> dict[str, Any]:
        target_dir.mkdir(parents=True, exist_ok=True)
        scenes_dir = target_dir / "scenes"
        scenes_dir.mkdir(parents=True, exist_ok=True)

        cursor_frame = int(start_frame_offset)
        scene_timings: list[QuantizedSceneTiming] = []
        scene_wav_paths: list[Path] = []
        engines_used: list[str] = []
        cache_hits = 0
        cache_misses = 0

        for beat in chapter.beats:
            raw_wav_path, word_timings, used_engine = self.synthesize_scene(
                beat,
                scenes_dir,
                engine_override=engine_override,
                allow_kokoro_fallback=allow_kokoro_fallback,
            )
            if self._last_scene_cache_hit:
                cache_hits += 1
            else:
                cache_misses += 1
            if used_engine not in engines_used:
                engines_used.append(used_engine)

            quantized_wav_path = scenes_dir / f"{beat.scene_id}_quantized.wav"
            timing = quantize_scene_audio(
                scene_id=beat.scene_id,
                chapter_index=chapter.chapter_index,
                raw_wav_path=raw_wav_path,
                quantized_wav_path=quantized_wav_path,
                start_frame=cursor_frame,
                pause_after_ms=beat.pause_after_ms,
                word_timings=word_timings,
                tail_buffer_ms=self.tail_buffer_ms,
            )
            scene_timings.append(timing)
            scene_wav_paths.append(quantized_wav_path)
            cursor_frame = timing.end_frame

        chapter_wav_path = target_dir / f"chapter_{chapter.chapter_index:02d}_voice.wav"
        timeline = stitch_quantized_chapter(
            chapter_index=chapter.chapter_index,
            scene_timings=scene_timings,
            scene_wav_paths=scene_wav_paths,
            out_chapter_wav=chapter_wav_path,
        )

        envelope = extract_frame_amplitude_envelope(
            chapter_wav_path, fps=self.config.fps
        )
        envelope_path = target_dir / f"chapter_{chapter.chapter_index:02d}_envelope.json"
        _atomic_write_json(
            envelope_path,
            {
                "chapter_index": chapter.chapter_index,
                "fps": self.config.fps,
                "total_frames": timeline.total_frames,
                "envelope": envelope,
            },
        )

        timeline_path = target_dir / f"chapter_{chapter.chapter_index:02d}_timeline.json"
        _atomic_write_json(timeline_path, timeline.model_dump(mode="json"))

        return {
            "timeline": timeline,
            "chapter_wav": chapter_wav_path,
            "envelope_path": envelope_path,
            "timeline_path": timeline_path,
            "cache_hits": cache_hits,
            "cache_misses": cache_misses,
            "engines_used": engines_used,
        }

    @staticmethod
    def _env_secrets() -> list[str]:
        return [
            val
            for key in (
                "GEMINI_API_KEY",
                "GEMINI_API_KEY_2",
                "GROQ_API_KEY",
                "SUPABASE_SERVICE_ROLE_KEY",
            )
            if (val := os.environ.get(key, "").strip())
        ]

    @classmethod
    def _emit_scrubbed_traceback(cls, label: str) -> None:
        safe_tb = scrub_text(traceback.format_exc(), cls._env_secrets())
        sys.stderr.write(f"[track_b.voice_engine] {label} failed during ab_compare:\n{safe_tb}\n")
        sys.stderr.flush()

    def _build_ab_engine_summary(
        self, engine_name: str, res: dict[str, Any], total_words: int
    ) -> dict[str, Any]:
        timeline: QuantizedChapterTimeline = res["timeline"]
        dur_sec = timeline.total_frames / float(self.config.fps)
        wpm = round((total_words / dur_sec) * 60.0, 2) if dur_sec > 0 else 0.0
        return {
            "engine": engine_name,
            "engines_used": res["engines_used"],
            "duration_frames": timeline.total_frames,
            "duration_sec": round(dur_sec, 3),
            "wpm": wpm,
            "cache_hits": res["cache_hits"],
            "cache_misses": res["cache_misses"],
            "chapter_wav": str(res["chapter_wav"]),
            "timeline_path": str(res["timeline_path"]),
        }

    def compile_chapter_audio(
        self,
        chapter: ChapterScript,
        out_dir: Path | str,
        start_frame_offset: int = 0,
    ) -> dict[str, Any]:
        """Synthesize, align, quantize, stitch, and extract envelope for a ChapterScript."""
        out_path = Path(out_dir)
        out_path.mkdir(parents=True, exist_ok=True)

        if self.config.voice_engine != "ab_compare":
            primary_engine: EngineChoice = (
                "edge_andrew" if self.config.voice_engine == "edge_andrew" else "kokoro"
            )
            primary_res = self._compile_single_engine_chapter(
                chapter,
                out_path,
                engine_override=primary_engine,
                start_frame_offset=start_frame_offset,
            )
            return {
                "timeline": primary_res["timeline"],
                "chapter_wav": primary_res["chapter_wav"],
                "envelope_path": primary_res["envelope_path"],
                "timeline_path": primary_res["timeline_path"],
                "cache_hits": int(primary_res["cache_hits"]),
                "cache_misses": int(primary_res["cache_misses"]),
                "ab_compare_dir": None,
                "ab_compare_report_path": None,
                "engines_used": list(primary_res["engines_used"]),
            }

        ab_compare_dir = out_path / "ab_compare"
        ab_report_path = ab_compare_dir / "ab_compare_report.json"
        edge_dir = ab_compare_dir / "edge_andrew"
        total_words = sum(len(beat.narration_text.split()) for beat in chapter.beats)

        kokoro_res: dict[str, Any] | None = None
        kokoro_error: str | None = None
        try:
            kokoro_res = self._compile_single_engine_chapter(
                chapter,
                out_path,
                engine_override="kokoro",
                start_frame_offset=start_frame_offset,
                allow_kokoro_fallback=False,
            )
        except Exception as exc:
            self._emit_scrubbed_traceback("kokoro")
            kokoro_error = scrub_text(f"{type(exc).__name__}: {exc}", self._env_secrets())

        edge_res: dict[str, Any] | None = None
        edge_error: str | None = None
        edge_target_dir = edge_dir if kokoro_res is not None else out_path
        try:
            edge_res = self._compile_single_engine_chapter(
                chapter,
                edge_target_dir,
                engine_override="edge_andrew",
                start_frame_offset=start_frame_offset,
            )
        except Exception as exc:
            self._emit_scrubbed_traceback("edge_andrew")
            edge_error = scrub_text(f"{type(exc).__name__}: {exc}", self._env_secrets())
            if kokoro_res is not None and edge_dir.exists():
                shutil.rmtree(edge_dir, ignore_errors=True)

        if kokoro_res is None and edge_res is None:
            raise VoiceSynthesisError(
                f"Both engines failed in ab_compare mode: kokoro={kokoro_error}; edge_andrew={edge_error}"
            )

        if kokoro_res is not None and edge_res is not None:
            total_hits = int(kokoro_res["cache_hits"]) + int(edge_res["cache_hits"])
            total_misses = int(kokoro_res["cache_misses"]) + int(edge_res["cache_misses"])
            engines_used = list(kokoro_res["engines_used"])
            for eng in edge_res["engines_used"]:
                if eng not in engines_used:
                    engines_used.append(eng)

            primary_summary = self._build_ab_engine_summary("kokoro", kokoro_res, total_words)
            secondary_summary = self._build_ab_engine_summary("edge_andrew", edge_res, total_words)
            p_sec = primary_summary["duration_frames"] / float(self.config.fps)
            s_sec = secondary_summary["duration_frames"] / float(self.config.fps)

            _atomic_write_json(
                ab_report_path,
                {
                    "chapter_index": chapter.chapter_index,
                    "total_words": total_words,
                    "kokoro_status": "ok",
                    "edge_andrew_status": "ok",
                    "primary": primary_summary,
                    "secondary": secondary_summary,
                    "duration_delta_frames": primary_summary["duration_frames"] - secondary_summary["duration_frames"],
                    "duration_delta_ms": round((p_sec - s_sec) * 1000.0, 3),
                },
            )
            return {
                "timeline": kokoro_res["timeline"],
                "chapter_wav": kokoro_res["chapter_wav"],
                "envelope_path": kokoro_res["envelope_path"],
                "timeline_path": kokoro_res["timeline_path"],
                "cache_hits": total_hits,
                "cache_misses": total_misses,
                "ab_compare_dir": ab_compare_dir,
                "ab_compare_report_path": ab_report_path,
                "engines_used": engines_used,
            }

        if kokoro_res is None:
            assert edge_res is not None
            _atomic_write_json(
                ab_report_path,
                {
                    "chapter_index": chapter.chapter_index,
                    "total_words": total_words,
                    "kokoro_status": "failed",
                    "kokoro_error": kokoro_error,
                    "edge_andrew_status": "ok",
                    "active_engine": "edge_andrew",
                    "secondary": self._build_ab_engine_summary("edge_andrew", edge_res, total_words),
                },
            )
            return {
                "timeline": edge_res["timeline"],
                "chapter_wav": edge_res["chapter_wav"],
                "envelope_path": edge_res["envelope_path"],
                "timeline_path": edge_res["timeline_path"],
                "cache_hits": int(edge_res["cache_hits"]),
                "cache_misses": int(edge_res["cache_misses"]),
                "ab_compare_dir": ab_compare_dir,
                "ab_compare_report_path": ab_report_path,
                "engines_used": list(edge_res["engines_used"]),
            }

        # edge_andrew failed; continue cleanly with kokoro output
        assert kokoro_res is not None
        _atomic_write_json(
            ab_report_path,
            {
                "chapter_index": chapter.chapter_index,
                "total_words": total_words,
                "kokoro_status": "ok",
                "edge_andrew_status": "failed",
                "edge_andrew_error": edge_error,
                "active_engine": "kokoro",
                "primary": self._build_ab_engine_summary("kokoro", kokoro_res, total_words),
            },
        )
        return {
            "timeline": kokoro_res["timeline"],
            "chapter_wav": kokoro_res["chapter_wav"],
            "envelope_path": kokoro_res["envelope_path"],
            "timeline_path": kokoro_res["timeline_path"],
            "cache_hits": int(kokoro_res["cache_hits"]),
            "cache_misses": int(kokoro_res["cache_misses"]),
            "ab_compare_dir": ab_compare_dir,
            "ab_compare_report_path": ab_report_path,
            "engines_used": list(kokoro_res["engines_used"]),
        }


def _load_chapters_json(path: Path) -> list[ChapterScript]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict) and "chapters" in raw:
        items = raw["chapters"]
    elif isinstance(raw, list):
        items = raw
    elif isinstance(raw, dict):
        items = [raw]
    else:
        raise ValueError(f"Unsupported chapters JSON structure in {path}")
    return [ChapterScript.model_validate(item) for item in items]


def _build_cli_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Track-B Stage 3 English Voice Engine, Forced Alignment & 48kHz Frame Quantizer",
    )
    parser.add_argument(
        "--chapters-json",
        required=True,
        help="Path to grounded chapters JSON file (list[ChapterScript] or {chapters: [...]}) from Stage 2.",
    )
    parser.add_argument(
        "--out-dir",
        required=True,
        help="Output directory for quantized chapter WAVs, timelines, and amplitude envelopes.",
    )
    parser.add_argument(
        "--cache-dir",
        default=str(DEFAULT_CACHE_ROOT),
        help="Directory for ContentAddressedCache (default: .cache/track_b).",
    )
    parser.add_argument(
        "--engine",
        choices=("kokoro", "edge_andrew", "ab_compare"),
        default="kokoro",
        help="Voice engine mode: kokoro (default), edge_andrew, or ab_compare.",
    )
    parser.add_argument(
        "--whisper-model",
        choices=("small.en", "base.en"),
        default="small.en",
        help="faster-whisper model for forced alignment (default: small.en).",
    )
    parser.add_argument(
        "--models-dir",
        default=None,
        help="Optional override for TRACK_B_MODELS_DIR model cache.",
    )
    parser.add_argument(
        "--episode-slug",
        default="track-b-episode",
        help="Episode slug for TrackBJobConfig metadata (default: track-b-episode).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_cli_parser()
    args = parser.parse_args(argv)

    chapters = _load_chapters_json(Path(args.chapters_json))
    config = TrackBJobConfig(
        episode_slug=args.episode_slug,
        topic="Stage 3 voice compilation",
        voice_engine=args.engine,
        whisper_model=args.whisper_model,
    )
    cache = ContentAddressedCache(root=args.cache_dir)
    engine = TrackBVoiceEngine(
        cache=cache,
        config=config,
        models_dir=args.models_dir,
    )

    out_dir = Path(args.out_dir)
    cursor_frame = 0
    compiled: list[dict[str, Any]] = []
    for chapter in chapters:
        res = engine.compile_chapter_audio(
            chapter, out_dir=out_dir, start_frame_offset=cursor_frame
        )
        timeline: QuantizedChapterTimeline = res["timeline"]
        cursor_frame += timeline.total_frames
        compiled.append(
            {
                "chapter_index": chapter.chapter_index,
                "total_frames": timeline.total_frames,
                "cumulative_drift_ms": timeline.cumulative_drift_ms,
                "chapter_wav": str(res["chapter_wav"]),
                "envelope_path": str(res["envelope_path"]),
                "cache_hits": res["cache_hits"],
                "cache_misses": res["cache_misses"],
                "engines_used": res["engines_used"],
                "ab_compare_dir": str(res["ab_compare_dir"]) if res["ab_compare_dir"] else None,
            }
        )

    sys.stdout.write(
        json.dumps(
            {
                "episode_slug": config.episode_slug,
                "voice_engine": config.voice_engine,
                "whisper_model": config.whisper_model,
                "total_frames": cursor_frame,
                "chapters": compiled,
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n"
    )
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


__all__ = [
    "DEFAULT_COMPARATOR_PITCH",
    "DEFAULT_COMPARATOR_RATE",
    "DEFAULT_COMPARATOR_GEMINI_VOICE",
    "DEFAULT_KOKORO_MODEL_URL",
    "DEFAULT_KOKORO_VOICE",
    "DEFAULT_KOKORO_VOICES_URL",
    "DEFAULT_MODELS_DIR",
    "SECONDARY_KOKORO_VOICE",
    "TrackBVoiceEngine",
    "VOICE_ENGINE_VERSION",
    "EdgeAndrewBackend",
    "KokoroBackend",
    "VoiceSynthesisError",
    "get_model_bundle_key",
    "get_models_dir",
    "main",
]
