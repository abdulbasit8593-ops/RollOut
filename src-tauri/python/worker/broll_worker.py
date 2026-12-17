"""
broll_worker.py — the Python model worker of B-Roll Canvas (PY-2, 2026-09-13).

It speaks the app's OS-worker protocol (src/kernel/protocol/worker.ts is the
authority) as NDJSON over stdio, exactly like the Rust media-worker:

    worker → supervisor:  hello · heartbeat (every 500 ms, its own thread) ·
                          started (the task left the queue) · progress ·
                          result (exactly once per task) · log
    supervisor → worker:  task {taskId, kind, payload} · cancel {taskId} · shutdown

Tasks run on two runner threads so the heartbeat never stops while a model
loads or runs: the HEAVY lane (transcribe) runs one task at a time, and the
LIGHT lane (`LIGHT_KINDS`: pyInfo, probeAudio, peaks) runs its own tasks one
at a time beside it — so a waveform never waits behind a four-hour
transcription. A `cancel` flips the task's flag, checked between
transcription segments and between decoded audio frames; it reaches a task
on either lane. The process exits when stdin closes (the app died) or on
`shutdown`.

Kinds
  pyInfo     → what this environment can do (versions, CUDA, the models cached)
  probeAudio → {path} → {durationSec, sampleRate, channels}
  peaks      → {path, buckets?} → {peaks:[buckets floats 0..1], durationSec, hasAudio}
               the clip's waveform: PyAV streams the first audio track as mono
               float at 2 kHz and folds every sample's |value| into the bucket
               its time falls in — the whole file is never held in memory
  transcribe → {path, model?, language?, separateVocals?, device?, computeType?}
               → {language, languageProb, durationSec, model, device,
                  vocalsSeparated, words:[{text,start,end,prob}], segments:[…]}

The models: NVIDIA Parakeet-TDT 0.6B v3 (`parakeet`, the default — 25 European
languages, word timestamps, through onnx-asr on ONNX Runtime: CUDA when the
pip CUDA libraries are there, else the CPU; long audio is cut at silences by
Silero VAD) and faster-whisper (CTranslate2) — `large-v3` with word
timestamps, `large-v3-turbo`, medium / small / base. `auto` picks Parakeet
unless the asked language is one it does not know (Urdu, Hindi, Arabic,
Japanese, Korean, Chinese, Turkish ...): then large-v3 on CUDA, turbo on a CPU.
Songs: when Demucs is installed (or asked for), the vocals are separated first
(htdemucs) so the lyrics are transcribed without the instruments —
either model then reads the vocal stem.

Heavy imports (torch, faster_whisper, demucs) happen INSIDE the task, so the
worker says hello in milliseconds and a missing package fails ONE task with an
honest message instead of killing the worker.

WINDOWS RULE (found 2026-09-13, the first transcription stalled forever): while
ANY thread sits in a blocking read of stdin (ReadFile on the pipe — `for line
in sys.stdin`, os.read, even a raw Win32 ReadFile), loading a C extension DLL
in ANOTHER thread blocks until that read returns. numpy's first import on the
task thread therefore waited for the next stdin line — which never came. So on
Windows stdin is POLLED: PeekNamedPipe every 15 ms and ReadFile only the bytes
that are there (`_stdin_lines`). Never replace it with a blocking read.

Long stages (a model download of gigabytes, Demucs' first run) emit a progress
tick every 2 s (`_ticking`) so the app's run never looks stalled — the kernel
flags a run "unresponsive" after 2 min without a signal.
"""
from __future__ import annotations

import json
import os
import queue
import sys
import threading
import time
import traceback
from typing import Any, Callable, Dict, Optional

VERSION = "0.3.1"
WORKER_ID = "python-worker"
KINDS = ["pyInfo", "probeAudio", "peaks", "transcribe", "frameSheet", "compareImages", "scanVideo", "seedFault", "loudness", "shots", "voiceActivity", "cropFrame"]
# the kinds that run on the LIGHT runner thread (never queued behind a transcription)
LIGHT_KINDS = {"pyInfo", "probeAudio", "peaks", "frameSheet", "compareImages", "scanVideo", "loudness", "shots", "voiceActivity", "cropFrame"}
HEARTBEAT_S = 0.5

# --------------------------------------------------------------------------- the machine stays usable (2026-09-16)
# The first live transcription froze the user's UI and laptop: the worker ran at normal priority
# with a thread on every logical core. Two rules, set BEFORE any heavy import:
#   1. the process runs BELOW NORMAL priority (the supervisor spawns it so on Windows; this is
#      the belt for a PYTHON_WORKER_EXE run and for other platforms);
#   2. the maths gets HALF the logical cores minus one (the physical cores, less one for the
#      app) — OMP / MKL / CTranslate2 / torch all read it.
_LOGICAL = os.cpu_count() or 4
THREADS = max(1, _LOGICAL // 2 - 1)
for _k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "CT2_INTRA_THREADS"):
    os.environ.setdefault(_k, str(THREADS))


def _lower_priority() -> None:
    try:
        if os.name == "nt":
            import ctypes  # type: ignore

            k32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
            k32.SetPriorityClass(k32.GetCurrentProcess(), 0x00004000)  # BELOW_NORMAL_PRIORITY_CLASS
        else:
            os.nice(5)
    except Exception:  # noqa: BLE001
        pass


def _no_error_dialogs() -> None:
    """An unattended worker must never show a Windows message box. A DLL whose entry point is missing (two cuDNN
    builds in one process: torch's and the nvidia pip package's) made the loader pop "Entry Point Not Found" and
    BLOCK the worker until a human clicked OK — the card said Transcribing for ever. With the error mode set the
    loader fails the call instead, the except clauses below see it, and the task falls back or fails with words."""
    if os.name != "nt":
        return
    try:
        import ctypes  # type: ignore

        SEM_FAILCRITICALERRORS = 0x0001
        SEM_NOGPFAULTERRORBOX = 0x0002
        SEM_NOOPENFILEERRORBOX = 0x8000
        ctypes.windll.kernel32.SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX)  # type: ignore[attr-defined]
    except Exception:  # noqa: BLE001
        pass


_lower_priority()
_no_error_dialogs()

_out_lock = threading.Lock()

# The wire is UTF-8. Under a pipe on Windows Python picks the locale's code page (cp1252) for
# stdout, and a note with a middle dot became bytes the supervisor could not decode.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="backslashreplace")  # type: ignore[attr-defined]
    except Exception:  # noqa: BLE001
        pass


def emit(obj: Dict[str, Any]) -> None:
    """One NDJSON line, atomically (the lock covers write + flush)."""
    line = json.dumps(obj, ensure_ascii=False)
    with _out_lock:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def log(level: str, text: str) -> None:
    emit({"type": "log", "level": level, "text": text})


def _stdin_lines():
    """Every line of stdin, WITHOUT a blocking read on Windows (see the header)."""
    if os.name != "nt":
        for raw in sys.stdin:
            yield raw
        return
    import msvcrt  # type: ignore
    import _winapi  # type: ignore

    handle = msvcrt.get_osfhandle(0)
    buf = b""
    while True:
        try:
            avail = _winapi.PeekNamedPipe(handle)[0]
        except OSError:
            break  # the pipe is gone — the app died
        if not avail:
            time.sleep(0.015)
            continue
        try:
            data, _err = _winapi.ReadFile(handle, avail)
        except OSError:
            break
        if not data:
            break
        buf += data
        while b"\n" in buf:
            line, buf = buf.split(b"\n", 1)
            yield line.decode("utf-8", "replace")
    if buf.strip():
        yield buf.decode("utf-8", "replace")


class _ticking:
    """`with _ticking(task, pct, lambda secs: note)`: a progress line every 2 s while a long stage runs."""

    def __init__(self, task: "Task", pct: float, note: Callable[[float], str], every: float = 2.0) -> None:
        self.task, self.pct, self.note, self.every = task, pct, note, every
        self.stop = threading.Event()

    def __enter__(self) -> "_ticking":
        t0 = time.time()

        def tick() -> None:
            while not self.stop.wait(self.every):
                try:
                    self.task.progress(self.pct, self.note(time.time() - t0))
                except Exception:  # noqa: BLE001
                    pass

        threading.Thread(target=tick, daemon=True).start()
        return self

    def __exit__(self, *_: Any) -> None:
        self.stop.set()


def _fmt_bytes(n: float) -> str:
    return f"{n / 1e9:.2f} GB" if n >= 1e9 else f"{n / 1e6:.0f} MB"


# faster-whisper's HuggingFace repos and their approximate download size (model.bin + the rest)
_MODEL_REPOS: Dict[str, str] = {
    "tiny": "Systran/faster-whisper-tiny", "tiny.en": "Systran/faster-whisper-tiny.en",
    "base": "Systran/faster-whisper-base", "base.en": "Systran/faster-whisper-base.en",
    "small": "Systran/faster-whisper-small", "small.en": "Systran/faster-whisper-small.en",
    "medium": "Systran/faster-whisper-medium", "medium.en": "Systran/faster-whisper-medium.en",
    "large-v3": "Systran/faster-whisper-large-v3", "large": "Systran/faster-whisper-large-v3",
    "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo", "turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
}
_MODEL_BYTES: Dict[str, float] = {"tiny": 75e6, "tiny.en": 75e6, "base": 145e6, "base.en": 145e6, "small": 484e6, "small.en": 484e6, "medium": 1.53e9, "medium.en": 1.53e9, "large-v3": 3.09e9, "large": 3.09e9, "large-v3-turbo": 1.62e9, "turbo": 1.62e9}

PARAKEET = "parakeet"
PARAKEET_ONNX = "nemo-parakeet-tdt-0.6b-v3"  # onnx-asr's name (istupakov/parakeet-tdt-0.6b-v3-onnx on the Hub)
PARAKEET_REPO = "istupakov/parakeet-tdt-0.6b-v3-onnx"
PARAKEET_BYTES = 2.55e9  # encoder weights 2.44 GB + the decoder / joint + the vocabulary
# the 25 languages Parakeet-TDT v3 was trained on (ISO 639-1); anything else goes to Whisper
PARAKEET_LANGS = {"bg", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el", "hu", "it", "lv", "lt", "mt", "pl", "pt", "ro", "sk", "sl", "es", "sv", "ru", "uk"}


def _hf_hub_dir() -> str:
    return os.environ.get("HF_HUB_CACHE") or os.path.join(os.environ.get("HF_HOME") or os.path.join(os.path.expanduser("~"), ".cache", "huggingface"), "hub")


def _model_cache_bytes(model_name: str) -> float:
    """bytes of the model already on disk, half-downloaded files included — the download's progress"""
    repo = PARAKEET_REPO if model_name == PARAKEET else _MODEL_REPOS.get(model_name)
    if not repo:
        return 0.0
    root = os.path.join(_hf_hub_dir(), "models--" + repo.replace("/", "--"))
    total = 0.0
    for dirpath, _dirs, files in os.walk(root):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(dirpath, f))
            except OSError:
                pass
    return total


def _load_note(model_name: str, device: str) -> Callable[[float], str]:
    expected = PARAKEET_BYTES if model_name == PARAKEET else _MODEL_BYTES.get(model_name, 0.0)

    def note(secs: float) -> str:
        have = _model_cache_bytes(model_name)
        if expected and have < expected * 0.98:
            return f"downloading {model_name} — {_fmt_bytes(have)} of {_fmt_bytes(expected)} (first run only) · {secs:.0f}s"
        return f"loading {model_name} on {device} · {secs:.0f}s"

    return note


def _arm_cuda_dlls() -> None:
    """CTranslate2 (faster-whisper) loads cuBLAS / cuDNN itself; on Windows the DLLs it wants ship inside the
    CUDA torch wheel (torch/lib) — put that folder where LoadLibrary looks BEFORE the model loads. ONNX Runtime
    (Parakeet) wants its own CUDA generation's libraries: `preload_dlls` finds them in the nvidia-* pip packages
    the setup script installs with --cuda (nothing on the machine's PATH is needed).

    ONE cuDNN per process: Windows loads a DLL name once, and cudnn64_9.dll ships both in torch/lib and in the
    nvidia-cudnn pip package. When torch carries a cuDNN, ORT is left to find THAT one (the setup script installs
    the CUDA 13 torch, the generation ORT is built for) — preloading the pip cuDNN on top made its helper DLLs
    look up entry points in a cuDNN of another build and the loader refused them."""
    if os.name != "nt":
        return
    torch_has_cudnn = False
    try:
        import torch  # type: ignore

        lib = os.path.join(os.path.dirname(torch.__file__), "lib")
        if os.path.isdir(lib):
            os.add_dll_directory(lib)
            os.environ["PATH"] = lib + os.pathsep + os.environ.get("PATH", "")
            torch_has_cudnn = os.path.isfile(os.path.join(lib, "cudnn64_9.dll"))
    except Exception:  # noqa: BLE001
        pass
    try:
        import onnxruntime as ort  # type: ignore

        if hasattr(ort, "preload_dlls"):
            try:
                ort.preload_dlls(cudnn=not torch_has_cudnn)
            except TypeError:  # an older preload_dlls without the flag
                ort.preload_dlls()
    except Exception:  # noqa: BLE001
        pass


class Cancelled(Exception):
    pass


class Task:
    def __init__(self, task_id: str, kind: str, payload: Any) -> None:
        self.id = task_id
        self.kind = kind
        self.payload = payload if isinstance(payload, dict) else {}
        self.cancelled = threading.Event()

    def check(self) -> None:
        if self.cancelled.is_set():
            raise Cancelled()

    def progress(self, pct: Optional[float] = None, note: Optional[str] = None) -> None:
        msg: Dict[str, Any] = {"type": "progress", "taskId": self.id}
        if pct is not None:
            msg["pct"] = max(0.0, min(100.0, float(pct)))
        if note:
            msg["note"] = note
        emit(msg)


# --------------------------------------------------------------------------- kinds


def _has(module: str) -> bool:
    try:
        __import__(module)
        return True
    except Exception:
        return False


def _cuda() -> Dict[str, Any]:
    try:
        import torch  # type: ignore

        ok = bool(torch.cuda.is_available())
        return {"available": ok, "device": torch.cuda.get_device_name(0) if ok else None, "torch": torch.__version__}
    except Exception:
        return {"available": False, "device": None, "torch": None}


def _onnx_cuda() -> bool:
    """ONNX Runtime can run on the GPU here (the GPU build with its CUDA libraries) — what Parakeet uses"""
    try:
        import onnxruntime as ort  # type: ignore

        return "CUDAExecutionProvider" in ort.get_available_providers()
    except Exception:  # noqa: BLE001
        return False


def _cached_models() -> list:
    """the faster-whisper models already downloaded (HuggingFace cache) — the first run of a model downloads ~3 GB for large-v3"""
    found = []
    try:
        home = os.path.join(os.path.expanduser("~"), ".cache", "huggingface", "hub")
        for name in os.listdir(home):
            if "whisper" in name.lower() or "parakeet" in name.lower():
                found.append(name.replace("models--", "").replace("--", "/"))
    except Exception:
        pass
    return found


def kind_py_info(task: Task) -> Dict[str, Any]:
    return {
        "python": sys.version.split()[0],
        "fasterWhisper": _has("faster_whisper"),
        "onnxAsr": _has("onnx_asr"),
        "onnxCuda": _onnx_cuda(),
        "demucs": _has("demucs"),
        "cuda": _cuda(),
        "cachedModels": _cached_models(),
        "threads": THREADS,
        "logicalCores": _LOGICAL,
        "cwd": os.getcwd(),
    }


def _load_audio(path: str, task: Task) -> Any:
    """the file's audio as mono float32 at 16 kHz (whisper's rate), decoded by PyAV — a video container is fine"""
    from faster_whisper.audio import decode_audio  # type: ignore

    task.progress(5, "decoding the audio")
    with _ticking(task, 6, lambda s: f"decoding the audio · {s:.0f}s"):
        return decode_audio(path, sampling_rate=16000)


def kind_probe_audio(task: Task) -> Dict[str, Any]:
    path = str(task.payload.get("path", ""))
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    audio = _load_audio(path, task)
    return {"durationSec": float(len(audio)) / 16000.0, "sampleRate": 16000, "channels": 1}


PEAKS_BUCKETS = 640  # the app's WAVE_BUCKETS (src/media/waveform.ts)
PEAKS_RATE = 2000  # mono samples per second the audio is resampled to — plenty for a 640-bar picture
PEAKS_BLOCK = 20  # samples per block (10 ms) kept while the length is unknown


def _peaks_duration(container: Any, stream: Any) -> float:
    """the audio track's length in seconds (the container's when the stream does not say); 0 = unknown"""
    try:
        if stream.duration is not None and stream.time_base is not None:
            d = float(stream.duration * stream.time_base)
            if d > 0:
                return d
    except Exception:  # noqa: BLE001
        pass
    try:
        if container.duration is not None:
            import av  # type: ignore

            d = float(container.duration) / float(av.time_base)
            if d > 0:
                return d
    except Exception:  # noqa: BLE001
        pass
    return 0.0


def kind_peaks(task: Task) -> Dict[str, Any]:
    """the clip's waveform, streamed: never more than one decoded frame in memory (a 4-hour file is fine)"""
    path = str(task.payload.get("path", ""))
    try:
        buckets = int(task.payload.get("buckets") or PEAKS_BUCKETS)
    except (TypeError, ValueError):
        buckets = PEAKS_BUCKETS
    buckets = max(16, min(4096, buckets))
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    import av  # type: ignore
    import numpy as np  # type: ignore

    with av.open(path) as container:
        audio = [s for s in container.streams if s.type == "audio"]
        if not audio:
            return {"peaks": [], "durationSec": _peaks_duration(container, None) or None, "hasAudio": False}
        stream = audio[0]
        stream.thread_type = "AUTO"
        duration = _peaks_duration(container, stream)
        total = duration * PEAKS_RATE  # the expected sample count (0 = unknown: keep 10 ms blocks, fold at the end)
        peaks = np.zeros(buckets, dtype=np.float32)
        blocks: list = []
        seen = 0  # samples folded so far — the time axis (pts can be missing after a resample)
        resampler = av.AudioResampler(format="flt", layout="mono", rate=PEAKS_RATE)

        def fold(frames: Any) -> None:
            nonlocal seen
            for f in frames or []:
                a = np.abs(f.to_ndarray().reshape(-1).astype(np.float32, copy=False))
                n = int(a.shape[0])
                if n == 0:
                    continue
                if total > 0:
                    idx = ((seen + np.arange(n)) * (buckets / total)).astype(np.int64)
                    np.clip(idx, 0, buckets - 1, out=idx)
                    np.maximum.at(peaks, idx, a)
                else:
                    pad = (-n) % PEAKS_BLOCK
                    b = np.pad(a, (0, pad)) if pad else a
                    blocks.append(b.reshape(-1, PEAKS_BLOCK).max(axis=1))
                seen += n

        frames = 0
        for packet in container.demux(stream):
            try:
                decoded = packet.decode()
            except av.error.InvalidDataError:  # type: ignore[attr-defined]
                continue  # one damaged packet never costs the whole waveform
            for frame in decoded:
                fold(resampler.resample(frame))
                frames += 1
                if frames % 64 == 0:
                    task.check()
        fold(resampler.resample(None))  # flush the resampler's tail
        task.check()

        if total <= 0:
            if blocks:
                allb = np.concatenate(blocks)
                idx = (np.arange(allb.shape[0]) * (buckets / allb.shape[0])).astype(np.int64)
                np.maximum.at(peaks, idx, allb)
            duration = seen / PEAKS_RATE
        if seen == 0:
            return {"peaks": [], "durationSec": duration or None, "hasAudio": False}
        top = max(float(peaks.max()), 0.001)
        peaks /= top
        return {"peaks": [round(float(v), 4) for v in peaks], "durationSec": duration, "hasAudio": True}


def _pick_model(requested: str, cuda: bool, language: Optional[str]) -> str:
    """auto = Parakeet, unless the asked language is one Parakeet does not know (then Whisper: large-v3 on CUDA)"""
    if requested and requested != "auto":
        return requested
    if language is None or language in PARAKEET_LANGS:
        return PARAKEET
    return "large-v3" if cuda else "large-v3-turbo"


def _separate_vocals(path: str, task: Task, device: str) -> Optional[Any]:
    """Demucs htdemucs → the vocal stem as mono float32 16 kHz; None when Demucs is not installed"""
    try:
        import numpy as np  # type: ignore
        import torch  # type: ignore
        import torchaudio  # type: ignore
        from demucs.api import Separator  # type: ignore
    except Exception as e:  # noqa: BLE001
        log("info", f"python-worker: Demucs is not installed ({e.__class__.__name__}) — transcribing the mix as is")
        return None
    task.progress(10, "separating the vocals from the music (Demucs)")
    with _ticking(task, 12, lambda s: f"separating the vocals (Demucs, htdemucs downloads ~80 MB on its first run) · {s:.0f}s"):
        torch.set_num_threads(THREADS)  # never every core — the app keeps the rest
        sep = Separator(model="htdemucs", device=device if device != "auto" else ("cuda" if torch.cuda.is_available() else "cpu"), progress=False)
        _origin, stems = sep.separate_audio_file(path)
    task.check()
    vocals = stems["vocals"]  # (channels, samples) at sep.samplerate
    mono = vocals.mean(dim=0, keepdim=True)
    if sep.samplerate != 16000:
        mono = torchaudio.functional.resample(mono, sep.samplerate, 16000)
    task.progress(30, "vocals ready")
    return mono.squeeze(0).cpu().numpy().astype(np.float32)


_MODEL_CACHE: Dict[str, Any] = {}


def _whisper_model(WhisperModel: Any, model_name: str, device: str, compute: str) -> Any:
    """one loaded model kept between tasks (a reload costs seconds and gigabytes of reads); a different request drops it"""
    key = f"{model_name}|{device}|{compute}"
    if _MODEL_CACHE.get("key") == key:
        return _MODEL_CACHE["model"]
    _MODEL_CACHE.clear()
    model = WhisperModel(model_name, device=device, compute_type=compute, cpu_threads=THREADS)
    _MODEL_CACHE.update({"key": key, "model": model})
    return model


def _parakeet_model(cuda: bool) -> Any:
    """the loaded Parakeet (onnx-asr) kept between tasks, as the Whisper model is; CUDA first, the CPU when it refuses"""
    import onnx_asr  # type: ignore
    import onnxruntime as ort  # type: ignore

    key = f"{PARAKEET}|{'cuda' if cuda else 'cpu'}"
    if _MODEL_CACHE.get("key") == key:
        return _MODEL_CACHE["model"], _MODEL_CACHE["device"]
    _MODEL_CACHE.clear()
    so = ort.SessionOptions()
    so.log_severity_level = 3  # ORT's own warnings (memcpy nodes, provider fallbacks) are noise on stderr
    so.intra_op_num_threads = THREADS
    tries = [["CUDAExecutionProvider", "CPUExecutionProvider"], ["CPUExecutionProvider"]] if cuda else [["CPUExecutionProvider"]]
    last: Optional[Exception] = None
    for providers in tries:
        try:
            model = onnx_asr.load_model(PARAKEET_ONNX, providers=providers, sess_options=so)
            device = "cuda" if providers[0] == "CUDAExecutionProvider" else "cpu"
            _MODEL_CACHE.update({"key": key, "model": model, "device": device, "vad": onnx_asr.load_vad("silero")})
            return model, device
        except Exception as e:  # noqa: BLE001
            last = e
            log("warn", f"python-worker: Parakeet could not start on {providers[0]} ({str(e)[:200]}) — trying the next")
    raise RuntimeError(f"Parakeet could not be loaded: {last}")


def _words_from_tokens(tokens: list, stamps: list, offset: float, seg_end: float) -> list:
    """onnx-asr gives SentencePiece tokens (a leading space = a new word) with their START times: join them into words;
    a word ends where the next word starts (the segment's end for the last one), never later than 2 s after it began"""
    words: list = []
    for tok, t in zip(tokens, stamps):
        start = offset + float(t)
        if tok.startswith(" ") or tok.startswith("\u2581") or not words:
            text = tok.strip().lstrip("\u2581")
            if not text:
                continue
            words.append({"text": text, "start": round(start, 3), "end": round(start, 3)})
        else:
            words[-1]["text"] += tok.strip()
    for i, w in enumerate(words):
        nxt = words[i + 1]["start"] if i + 1 < len(words) else seg_end
        w["end"] = round(max(w["start"] + 0.04, min(nxt, w["start"] + 2.0)), 3)
    return words


def _transcribe_parakeet(audio: Any, task: Task, cuda: bool, language: Optional[str]) -> Dict[str, Any]:
    """Parakeet-TDT v3 through onnx-asr: Silero VAD cuts the audio at silences (the model takes ~20 s pieces),
    each piece is recognized with token timestamps, the tokens become words, the pieces become the segments"""
    task.progress(2, f"loading Parakeet on {'cuda' if cuda else 'cpu'}")
    t0 = time.time()
    with _ticking(task, 3, _load_note(PARAKEET, "cuda" if cuda else "cpu")):
        model, device = _parakeet_model(cuda)
    log("debug", f"python-worker: Parakeet loaded in {time.time() - t0:.1f}s on {device}")
    task.check()
    duration = float(len(audio)) / 16000.0
    task.progress(35, "transcribing (Parakeet)")
    words: list = []
    segments: list = []
    vad = _MODEL_CACHE["vad"]
    # speech_pad keeps the first consonant; a long monologue is still cut (max 25 s) so the model never sees more than it can hold
    rec = model.with_vad(vad, max_speech_duration_s=25, min_silence_duration_ms=300, speech_pad_ms=120).with_timestamps()
    for seg in rec.recognize(audio, sample_rate=16000):
        task.check()
        text = (seg.text or "").strip()
        if not text:
            continue
        segments.append({"start": round(float(seg.start), 3), "end": round(float(seg.end), 3), "text": text})
        words.extend(_words_from_tokens(list(seg.tokens or []), list(seg.timestamps or []), float(seg.start), float(seg.end)))
        if duration > 0:
            task.progress(35 + 60 * min(1.0, float(seg.end) / duration), f"{len(words)} words · {float(seg.end):.1f}s of {duration:.1f}s")
    task.progress(98, "done")
    return {
        "language": language or "auto",
        "durationSec": round(duration, 3),
        "model": PARAKEET,
        "device": device,
        "words": words,
        "segments": segments,
    }


def kind_transcribe(task: Task) -> Dict[str, Any]:
    p = task.payload
    path = str(p.get("path", ""))
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    cuda = _cuda()["available"]
    device = str(p.get("device") or "auto")
    if device == "auto":
        device = "cuda" if cuda else "cpu"
    compute = str(p.get("computeType") or ("float16" if device == "cuda" else "int8"))
    language = p.get("language") or None
    if language == "auto":
        language = None
    model_name = _pick_model(str(p.get("model") or "auto"), device == "cuda", language)
    want_vocals = str(p.get("separateVocals") or "auto")
    _arm_cuda_dlls()

    model = None
    if model_name == PARAKEET:
        if not _has("onnx_asr"):
            raise RuntimeError("onnx-asr is not installed in the worker's Python — run scripts/setup-python.mjs (or pick a Whisper model)")
        if language is not None and language not in PARAKEET_LANGS:
            raise RuntimeError(f"Parakeet does not know {language!r} — pick Whisper (large-v3) for it, or Auto")
    else:
        try:
            from faster_whisper import WhisperModel  # type: ignore
        except Exception as e:  # noqa: BLE001
            raise RuntimeError(f"faster-whisper is not installed in the worker's Python ({e}) — run scripts/setup-python.mjs") from e
        task.progress(2, f"loading {model_name} on {device} ({compute})")
        t0 = time.time()
        with _ticking(task, 3, _load_note(model_name, device)):
            model = _whisper_model(WhisperModel, model_name, device, compute)
        log("debug", f"python-worker: {model_name} loaded in {time.time() - t0:.1f}s on {device}/{compute}")
    task.check()

    audio = None
    vocals_separated = False
    if want_vocals in ("auto", "on"):
        audio = _separate_vocals(path, task, device)
        vocals_separated = audio is not None
        if want_vocals == "on" and audio is None:
            raise RuntimeError("vocal separation was asked for but Demucs is not installed — run scripts/setup-python.mjs")
    if audio is None:
        audio = _load_audio(path, task)
    duration = float(len(audio)) / 16000.0
    task.check()

    if model_name == PARAKEET:
        out = _transcribe_parakeet(audio, task, device == "cuda", language)
        out["vocalsSeparated"] = vocals_separated
        return out

    task.progress(35, "transcribing")
    segments_iter, info = model.transcribe(
        audio,
        language=language,
        word_timestamps=True,
        vad_filter=False,  # songs: silence detection would cut sung lines
        beam_size=5,
        condition_on_previous_text=True,
    )
    words = []
    segments = []
    for seg in segments_iter:
        task.check()
        segments.append({"start": round(float(seg.start), 3), "end": round(float(seg.end), 3), "text": seg.text.strip()})
        for w in seg.words or []:
            words.append({"text": w.word.strip(), "start": round(float(w.start), 3), "end": round(float(w.end), 3), "prob": round(float(w.probability), 3)})
        if duration > 0:
            task.progress(35 + 60 * min(1.0, float(seg.end) / duration), f"{len(words)} words · {seg.end:.1f}s of {duration:.1f}s")
    task.progress(98, "done")
    return {
        "language": info.language,
        "languageProb": round(float(info.language_probability), 3),
        "durationSec": round(duration, 3),
        "model": model_name,
        "device": device,
        "computeType": compute,
        "vocalsSeparated": vocals_separated,
        "words": words,
        "segments": segments,
    }


# --------------------------------------------------------------------------- the harness kinds (FR-LOC-03, FR-CHK-03, FR-CHK-11)
# frameSheet · compareImages · scanVideo (LIGHT lane) and seedFault (heavy). PyAV + numpy only: a JPEG is written
# with PyAV's mjpeg encoder (no Pillow), a picture is decoded like a one-frame video. Inputs are never touched;
# an output is written to a temp file and renamed into place, so a cancelled job leaves nothing half-written.

SHEET_GAP = 4
SHEET_BG = 32  # dark gray
SIDE_BY_SIDE_H = 360
SIDE_GAP = 8
CHECK_EVERY = 30  # frames between cancel checks


def _same_file(a: str, b: str) -> bool:
    if os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b)):
        return True
    try:
        return os.path.exists(b) and os.path.samefile(a, b)
    except OSError:
        return False


def _check_in_out(path: str, out: str) -> None:
    """the input must exist, the output must be somewhere else (the input is never overwritten)"""
    if not path or not os.path.isfile(path):
        raise FileNotFoundError(path)
    if not out:
        raise ValueError("out is empty")
    if _same_file(path, out):
        raise ValueError("out must not be the input file")


def _tmp_beside(out: str) -> str:
    folder = os.path.dirname(os.path.abspath(out))
    os.makedirs(folder, exist_ok=True)
    return out + ".part"


def _drop(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass


def _write_jpeg(rgb: Any, path: str) -> None:
    """rgb: HxWx3 uint8. PyAV's mjpeg encoder (no Pillow); even sides (yuvj420p), so an odd side loses one pixel."""
    import fractions

    import av  # type: ignore

    h, w = int(rgb.shape[0]) & ~1, int(rgb.shape[1]) & ~1
    rgb = rgb[:h, :w]
    cc = av.CodecContext.create("mjpeg", "w")
    cc.width, cc.height, cc.pix_fmt = w, h, "yuvj420p"
    cc.time_base = fractions.Fraction(1, 25)
    vf = av.VideoFrame.from_ndarray(rgb.copy(), format="rgb24").reformat(format="yuvj420p")
    data = b"".join(bytes(p) for p in cc.encode(vf)) + b"".join(bytes(p) for p in cc.encode(None))
    tmp = _tmp_beside(path)
    try:
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    finally:
        _drop(tmp)


def _scale_rgb(rgb: Any, w: int, h: int) -> Any:
    import av  # type: ignore

    w, h = max(1, int(w)), max(1, int(h))
    if rgb.shape[1] == w and rgb.shape[0] == h:
        return rgb
    return av.VideoFrame.from_ndarray(rgb.copy(), format="rgb24").reformat(width=w, height=h, format="rgb24").to_ndarray()


def _video_seconds(container: Any, stream: Any) -> float:
    if container.duration:
        return float(container.duration) / 1_000_000.0
    if stream.duration and stream.time_base:
        return float(stream.duration * stream.time_base)
    return 0.0


def _frame_secs(frame: Any, fallback: float) -> float:
    return float(frame.time) if frame.time is not None else fallback


def _decode_at(container: Any, stream: Any, sec: float) -> Any:
    """the decoded frame nearest to `sec` (seconds); the last frame when `sec` is past the end"""
    if sec > 0 and stream.time_base:
        try:
            container.seek(int(sec / stream.time_base), stream=stream, backward=True, any_frame=False)
        except Exception:  # noqa: BLE001  a picture or an unseekable file: decode from the start
            container.seek(0, stream=stream)
    prev = None
    for frame in container.decode(stream):
        t = _frame_secs(frame, 0.0)
        if t >= sec:
            if prev is not None and (sec - _frame_secs(prev, 0.0)) < (t - sec):
                return prev
            return frame
        prev = frame
    if prev is None:
        raise ValueError("no picture could be decoded")
    return prev


def _rgb_at(path: str, sec: float) -> Any:
    import av  # type: ignore

    with av.open(path) as container:
        streams = [s for s in container.streams if s.type == "video"]
        if not streams:
            raise ValueError(f"no picture in {os.path.basename(path)}")
        stream = streams[0]
        return _decode_at(container, stream, max(0.0, sec)).to_ndarray(format="rgb24")


def kind_frame_sheet(task: Task) -> Dict[str, Any]:
    """`count` frames evenly spaced over the clip (the centre of each slice), tiled on a dark sheet, one JPEG"""
    import av  # type: ignore
    import numpy as np  # type: ignore

    p = task.payload
    path, out = str(p.get("path", "")), str(p.get("out", ""))
    count = max(1, min(36, int(p.get("count") or 12)))
    cols = max(1, min(8, int(p.get("cols") or 4)))
    width = max(64, min(640, int(p.get("width") or 240)))
    _check_in_out(path, out)
    with av.open(path) as container:
        streams = [s for s in container.streams if s.type == "video"]
        if not streams:
            raise ValueError(f"no picture in {os.path.basename(path)}")
        stream = streams[0]
        duration = _video_seconds(container, stream)
        if duration <= 0:
            duration = 0.0
        times = [round((i + 0.5) * duration / count, 3) for i in range(count)]
        tiles = []
        for i, t in enumerate(times):
            task.check()
            tiles.append(_decode_at(container, stream, t).to_ndarray(format="rgb24"))
            task.progress(100.0 * (i + 1) / count, f"frame {i + 1} of {count}")
    th = max(1, int(round(width * tiles[0].shape[0] / tiles[0].shape[1])))
    rows = (count + cols - 1) // cols
    sheet = np.full((rows * th + (rows + 1) * SHEET_GAP, cols * width + (cols + 1) * SHEET_GAP, 3), SHEET_BG, dtype=np.uint8)
    for i, tile in enumerate(tiles):
        r, c = divmod(i, cols)
        y, x = SHEET_GAP + r * (th + SHEET_GAP), SHEET_GAP + c * (width + SHEET_GAP)
        sheet[y : y + th, x : x + width] = _scale_rgb(tile, width, th)
    _write_jpeg(sheet, out)
    return {"out": out, "times": times, "durationSec": round(duration, 3), "width": int(sheet.shape[1]) & ~1, "height": int(sheet.shape[0]) & ~1}


def _area_resize(gray: Any, h: int, w: int) -> Any:
    """area average of a 2-D array down to h x w (numpy only); a side already smaller than the target is sampled"""
    import numpy as np  # type: ignore

    g = gray.astype(np.float64)
    H, W = g.shape
    if H < h or W < w:
        ys = np.minimum(((np.arange(h) + 0.5) * H / h).astype(np.int64), H - 1)
        xs = np.minimum(((np.arange(w) + 0.5) * W / w).astype(np.int64), W - 1)
        return g[np.ix_(ys, xs)]
    ii = np.zeros((H + 1, W + 1), dtype=np.float64)
    ii[1:, 1:] = g.cumsum(axis=0).cumsum(axis=1)
    ye = np.linspace(0, H, h + 1).round().astype(np.int64)
    xe = np.linspace(0, W, w + 1).round().astype(np.int64)
    box = ii[np.ix_(ye[1:], xe[1:])] - ii[np.ix_(ye[:-1], xe[1:])] - ii[np.ix_(ye[1:], xe[:-1])] + ii[np.ix_(ye[:-1], xe[:-1])]
    area = np.outer(np.diff(ye), np.diff(xe)).astype(np.float64)
    return box / area


def _luma(rgb: Any) -> Any:
    return rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114


def kind_compare_images(task: Task) -> Dict[str, Any]:
    """how different two pictures are: the mean difference of 64x64 grayscales (0..1) and the dHash distance (0..64)"""
    import numpy as np  # type: ignore

    p = task.payload
    a, b = str(p.get("a", "")), str(p.get("b", ""))
    out = p.get("out")
    for f in (a, b):
        if not f or not os.path.isfile(f):
            raise FileNotFoundError(f)
    if out:
        _check_in_out(a, str(out))
        _check_in_out(b, str(out))
    ra = _rgb_at(a, float(p.get("aAtSec") or 0.0))
    task.check()
    rb = _rgb_at(b, float(p.get("bAtSec") or 0.0))
    task.check()
    ga, gb = _luma(ra.astype(np.float64)), _luma(rb.astype(np.float64))
    diff = float(np.abs(_area_resize(ga, 64, 64) - _area_resize(gb, 64, 64)).mean() / 255.0)

    def dhash(g: Any) -> Any:
        s = _area_resize(g, 8, 9)
        return (s[:, :-1] > s[:, 1:]).reshape(-1)

    hamming = int(np.count_nonzero(dhash(ga) != dhash(gb)))
    result: Dict[str, Any] = {
        "diff": round(diff, 6),
        "hamming": hamming,
        "aSize": [int(ra.shape[1]), int(ra.shape[0])],
        "bSize": [int(rb.shape[1]), int(rb.shape[0])],
    }
    if out:
        parts = [_scale_rgb(r, max(1, int(round(r.shape[1] * SIDE_BY_SIDE_H / r.shape[0]))), SIDE_BY_SIDE_H) for r in (ra, rb)]
        sheet = np.full((SIDE_BY_SIDE_H, parts[0].shape[1] + SIDE_GAP + parts[1].shape[1], 3), SHEET_BG, dtype=np.uint8)
        sheet[:, : parts[0].shape[1]] = parts[0]
        sheet[:, parts[0].shape[1] + SIDE_GAP :] = parts[1]
        _write_jpeg(sheet, str(out))
        result["out"] = str(out)
    return result


def _spans(flags: list, times: list, ends: list, min_len: float) -> list:
    """runs of True in `flags` as { start, end } seconds, kept when at least `min_len` long"""
    spans = []
    i, n = 0, len(flags)
    while i < n:
        if not flags[i]:
            i += 1
            continue
        j = i
        while j + 1 < n and flags[j + 1]:
            j += 1
        start, end = times[i], ends[j]
        if end - start >= min_len:
            spans.append({"start": round(start, 3), "end": round(end, 3)})
        i = j + 1
    return spans


def kind_scan_video(task: Task) -> Dict[str, Any]:
    """black stretches and frozen stretches of a clip, from a 1/8-scale luma of every sampled frame"""
    import av  # type: ignore
    import numpy as np  # type: ignore

    p = task.payload
    path = str(p.get("path", ""))
    sample_fps = float(p.get("sampleFps") or 10.0)
    black_luma = float(p.get("blackLuma") if p.get("blackLuma") is not None else 16.0)
    min_black = float(p.get("minBlackSec") if p.get("minBlackSec") is not None else 0.25)
    freeze_diff = float(p.get("freezeDiff") if p.get("freezeDiff") is not None else 0.0015)
    min_freeze = float(p.get("minFreezeSec") if p.get("minFreezeSec") is not None else 0.5)
    if not path or not os.path.isfile(path):
        raise FileNotFoundError(path)
    with av.open(path) as container:
        streams = [s for s in container.streams if s.type == "video"]
        if not streams:
            raise ValueError(f"no picture in {os.path.basename(path)}")
        stream = streams[0]
        stream.thread_type = "AUTO"
        has_audio = any(s.type == "audio" for s in container.streams)
        duration = _video_seconds(container, stream)
        fps = float(stream.average_rate) if stream.average_rate else 25.0
        width, height = int(stream.codec_context.width), int(stream.codec_context.height)
        small = (max(1, width // 8), max(1, height // 8))
        times: list = []
        lumas: list = []
        grays: list = []
        next_t = 0.0
        last_t = 0.0
        n = 0
        for frame in container.decode(stream):
            n += 1
            t = _frame_secs(frame, (n - 1) / fps)
            last_t = t
            if n % CHECK_EVERY == 0:
                task.check()
                if duration > 0:
                    task.progress(100.0 * t / duration, f"scanned {t:.1f} s")
            if t + 1e-9 < next_t:
                continue
            if sample_fps < fps:
                next_t += 1.0 / sample_fps  # a fixed grid, so the spacing does not drift with the frame times
                while next_t <= t:
                    next_t += 1.0 / sample_fps
            else:
                next_t = 0.0
            g = frame.reformat(width=small[0], height=small[1], format="gray").to_ndarray().astype(np.float32)
            times.append(t)
            lumas.append(float(g.mean()))
            grays.append(g)
        if duration <= 0:
            duration = last_t + 1.0 / fps
    if not times:
        raise ValueError("no picture could be decoded")
    ends = times[1:] + [max(duration, times[-1])]
    black_flags = [v < black_luma for v in lumas]
    freeze_flags = [False]
    for i in range(1, len(grays)):
        still = float(np.abs(grays[i] - grays[i - 1]).mean()) / 255.0 < freeze_diff
        freeze_flags.append(still and not black_flags[i] and not black_flags[i - 1])  # a black picture has its own answer
    # a frozen stretch starts at the picture that then holds: the flag at i says "frame i equals frame i-1"
    frozen = _spans(freeze_flags, [times[max(0, i - 1)] for i in range(len(times))], times, min_freeze)
    return {
        "durationSec": round(duration, 3),
        "width": width,
        "height": height,
        "fps": round(fps, 3),
        "sampled": len(times),
        "black": _spans(black_flags, times, ends, min_black),
        "frozen": frozen,
        "meanLuma": round(float(np.mean(lumas)), 3),
        "hasAudio": has_audio,
    }


def kind_seed_fault(task: Task) -> Dict[str, Any]:
    """re-encode a clip with ONE fault planted (black / freeze / cut), no audio: the known-bad examples the checks are tested on"""
    import fractions

    import av  # type: ignore
    import numpy as np  # type: ignore

    p = task.payload
    path, out = str(p.get("path", "")), str(p.get("out", ""))
    fault = str(p.get("fault", ""))
    if fault not in ("black", "freeze", "cut"):
        raise ValueError("fault must be black, freeze or cut")
    _check_in_out(path, out)
    tmp = _tmp_beside(out)
    try:
        with av.open(path) as src:
            streams = [s for s in src.streams if s.type == "video"]
            if not streams:
                raise ValueError(f"no picture in {os.path.basename(path)}")
            vs = streams[0]
            vs.thread_type = "AUTO"
            duration = _video_seconds(src, vs) or 10.0
            rate = vs.average_rate or fractions.Fraction(25, 1)
            fps = float(rate)
            w, h = int(vs.codec_context.width) & ~1, int(vs.codec_context.height) & ~1
            at_raw, len_raw = p.get("atSec"), p.get("lenSec")
            if fault == "black":
                at = float(at_raw) if at_raw is not None else duration * 0.4
                ln = float(len_raw) if len_raw else 0.6
            elif fault == "freeze":
                at = float(at_raw) if at_raw is not None else duration * 0.4
                ln = float(len_raw) if len_raw else 0.8
            else:
                at = 0.0
                ln = float(len_raw) if len_raw else 1.5
            keep = max(0.5, duration - ln)  # cut: the clip stops here
            with av.open(tmp, "w", format="mp4") as dst:
                try:
                    ostream = dst.add_stream("libx264", rate=rate, options={"preset": "veryfast", "crf": "20"})
                except Exception:  # noqa: BLE001  no x264 in this build: the always-there encoder
                    ostream = dst.add_stream("mpeg4", rate=rate, options={"qscale": "3"})
                ostream.width, ostream.height, ostream.pix_fmt = w, h, "yuv420p"
                tb = fractions.Fraction(1) / rate
                black = av.VideoFrame.from_ndarray(np.zeros((h, w, 3), dtype=np.uint8), format="rgb24").reformat(format="yuv420p")
                held = None
                written = 0
                n = 0
                for frame in src.decode(vs):
                    n += 1
                    t = _frame_secs(frame, (n - 1) / fps)
                    if n % CHECK_EVERY == 0:
                        task.check()
                        task.progress(min(99.0, 100.0 * t / duration), f"re-encoded {t:.1f} s")
                    if fault == "cut" and t >= keep:
                        break
                    yuv = frame.reformat(width=w, height=h, format="yuv420p")
                    if fault == "black" and at <= t < at + ln:
                        yuv = black
                    elif fault == "freeze":
                        if held is None and t >= at:
                            held = yuv
                        if held is not None and t < at + ln:
                            yuv = held
                    nf = av.VideoFrame.from_ndarray(yuv.to_ndarray(), format="yuv420p")  # a fresh frame: pts is ours
                    nf.pts, nf.time_base = written, tb
                    for pkt in ostream.encode(nf):
                        dst.mux(pkt)
                    written += 1
                if written == 0:
                    raise ValueError("no picture could be decoded")
                for pkt in ostream.encode(None):
                    dst.mux(pkt)
        task.check()
        os.replace(tmp, out)
    finally:
        _drop(tmp)
    return {"out": out, "durationSec": round(written / fps, 3), "fault": fault}


# --------------------------------------------------------------------------- worker kinds v2 (FR-LOC-04, FR-BRF-04, FR-CHK-07/08)
# loudness · shots · voiceActivity · cropFrame — all LIGHT. No new package: torchaudio's BS.1770 loudness, onnx-asr's
# Silero VAD (an energy rule when it does not load), PyAV + numpy for pictures. A file that cannot be decoded raises
# (the loop answers an error line); every loop checks `task.check()` so a cancel stops it.

LOUD_RATE = 48000  # BS.1770's K-weighting is defined at 48 kHz
LOUD_MIN_SILENCE = 0.25
LOUD_SILENCE_BELOW = 20.0  # LU under the integrated loudness
LOUD_FLOOR_DB = -120.0


def _decode_mono(path: str, rate: int, task: Task) -> Any:
    """the first audio track as mono float32 at `rate`, decoded by PyAV; ValueError when there is no audio"""
    import av  # type: ignore
    import numpy as np  # type: ignore

    chunks: list = []
    with av.open(path) as container:
        streams = [s for s in container.streams if s.type == "audio"]
        if not streams:
            raise ValueError(f"no sound in {os.path.basename(path)}")
        resampler = av.AudioResampler(format="flt", layout="mono", rate=rate)
        n = 0
        for frame in container.decode(streams[0]):
            n += 1
            if n % CHECK_EVERY == 0:
                task.check()
            for f in resampler.resample(frame):
                chunks.append(f.to_ndarray().reshape(-1))
        for f in resampler.resample(None):
            chunks.append(f.to_ndarray().reshape(-1))
    if not chunks:
        raise ValueError("no sound could be decoded")
    return np.concatenate(chunks).astype(np.float32)


def kind_loudness(task: Task) -> Dict[str, Any]:
    """BS.1770 integrated loudness (torchaudio), the sample peak, a short-term curve and the silences"""
    import numpy as np  # type: ignore
    import torch  # type: ignore
    import torchaudio.functional as AF  # type: ignore

    p = task.payload
    path = str(p.get("path", ""))
    window = float(p.get("windowSec") or 3.0)
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    audio = _decode_mono(path, LOUD_RATE, task)
    task.progress(40, "measuring")
    wave = torch.from_numpy(audio).unsqueeze(0)
    peak = float(np.abs(audio).max()) if audio.size else 0.0
    peak_db = max(LOUD_FLOOR_DB, 20.0 * float(np.log10(peak))) if peak > 0 else LOUD_FLOOR_DB

    def lufs_of(w: Any) -> Any:
        if w.shape[-1] < int(0.4 * LOUD_RATE):
            return None  # BS.1770 needs a 400 ms block
        v = float(AF.loudness(w, LOUD_RATE))
        return v if np.isfinite(v) else None

    integrated = lufs_of(wave)
    windows = []
    step = int(window * LOUD_RATE)
    for k, s in enumerate(range(0, wave.shape[-1], step)):
        task.check()
        v = lufs_of(wave[:, s : s + step])
        if v is not None:
            windows.append({"start": round(s / LOUD_RATE, 3), "lufs": round(v, 2)})
    silences = []
    if integrated is not None:
        # K-weight once, then 100 ms blocks of mean power: a block is quiet when 20 LU under the integrated value
        k = AF.treble_biquad(wave, LOUD_RATE, 4.0, 1500.0, 1.0 / (2.0 ** 0.5))
        k = AF.highpass_biquad(k, LOUD_RATE, 38.13, 0.5)
        blk = int(0.1 * LOUD_RATE)
        nb = k.shape[-1] // blk
        if nb > 0:
            power = (k[0, : nb * blk].reshape(nb, blk) ** 2).mean(dim=1).numpy().astype(np.float64)
            level = -0.691 + 10.0 * np.log10(np.maximum(power, 1e-12))
            quiet = (level < integrated - LOUD_SILENCE_BELOW).tolist()
            times = [i * 0.1 for i in range(nb)]
            ends = [(i + 1) * 0.1 for i in range(nb)]
            silences = _spans(quiet, times, ends, LOUD_MIN_SILENCE)
    return {"integratedLufs": None if integrated is None else round(integrated, 2), "peakDb": round(peak_db, 2), "windows": windows, "silences": silences}


def _hist_diff(a: Any, b: Any) -> float:
    """half the L1 distance of two normalised luma histograms: 0 = same spread of light, 1 = nothing in common"""
    import numpy as np  # type: ignore

    return float(0.5 * np.abs(a - b).sum())


SHOTS_FPS = 10.0
SHOTS_BINS = 32


def kind_shots(task: Task) -> Dict[str, Any]:
    """cuts by the luma-histogram jump between decoded frames (at most 10 per second); optional mid-shot JPEGs"""
    import av  # type: ignore
    import numpy as np  # type: ignore

    p = task.payload
    path = str(p.get("path", ""))
    threshold = float(p.get("threshold") if p.get("threshold") is not None else 0.35)
    min_shot = float(p.get("minShotSec") if p.get("minShotSec") is not None else 0.4)
    keyframes_dir = p.get("keyframesDir")
    if not path or not os.path.isfile(path):
        raise FileNotFoundError(path)
    cuts: list = []
    with av.open(path) as container:
        streams = [s for s in container.streams if s.type == "video"]
        if not streams:
            raise ValueError(f"no picture in {os.path.basename(path)}")
        stream = streams[0]
        stream.thread_type = "AUTO"
        duration = _video_seconds(container, stream)
        fps = float(stream.average_rate) if stream.average_rate else 25.0
        small = (max(1, int(stream.codec_context.width) // 8), max(1, int(stream.codec_context.height) // 8))
        prev = None
        next_t = 0.0
        last_t = 0.0
        n = 0
        for frame in container.decode(stream):
            n += 1
            t = _frame_secs(frame, (n - 1) / fps)
            last_t = t
            if n % CHECK_EVERY == 0:
                task.check()
                if duration > 0:
                    task.progress(100.0 * t / duration, f"scanned {t:.1f} s")
            if t + 1e-9 < next_t:
                continue
            next_t += 1.0 / SHOTS_FPS
            while next_t <= t:
                next_t += 1.0 / SHOTS_FPS
            g = frame.reformat(width=small[0], height=small[1], format="gray").to_ndarray()
            h = np.bincount((g.reshape(-1) // (256 // SHOTS_BINS)).astype(np.int64), minlength=SHOTS_BINS).astype(np.float64)
            h /= h.sum()
            if prev is not None and _hist_diff(prev, h) > threshold:
                cuts.append(t)
            prev = h
        if duration <= 0:
            duration = last_t + 1.0 / fps
    if prev is None:
        raise ValueError("no picture could be decoded")
    # a cut that would leave a shot shorter than minShotSec is dropped (the earlier cut stays)
    bounds = [0.0]
    for c in cuts:
        if c - bounds[-1] >= min_shot and duration - c >= min_shot:
            bounds.append(c)
    bounds.append(duration)
    shots = [{"start": round(bounds[i], 3), "end": round(bounds[i + 1], 3)} for i in range(len(bounds) - 1)]
    if keyframes_dir:
        os.makedirs(str(keyframes_dir), exist_ok=True)
        with av.open(path) as container:
            stream = [s for s in container.streams if s.type == "video"][0]
            for i, s in enumerate(shots):
                task.check()
                out = os.path.join(str(keyframes_dir), f"shot-{i + 1:04d}.jpg")
                _write_jpeg(_decode_at(container, stream, (s["start"] + s["end"]) / 2.0).to_ndarray(format="rgb24"), out)
                s["keyframePath"] = out
    return {"durationSec": round(duration, 3), "shots": shots}


VAD_RATE = 16000
ENERGY_FRAME = 0.03
_vad_model: Any = None
_vad_failed = False


def _silero() -> Any:
    """onnx-asr's Silero VAD, loaded once; None when it cannot load (no files, no network)"""
    global _vad_model, _vad_failed
    if _vad_model is None and not _vad_failed:
        try:
            import onnx_asr  # type: ignore

            # CPU only: a tiny model on the LIGHT lane must not compete with the heavy lane's GPU nor depend on the CUDA arming order
            _vad_model = onnx_asr.load_vad("silero", providers=["CPUExecutionProvider"])
        except Exception as e:  # noqa: BLE001
            _vad_failed = True
            log("warn", f"Silero VAD did not load ({e}); using the energy rule")
    return _vad_model


def _energy_speech(audio: Any) -> list:
    """the energy rule: 30 ms frames above (the quiet floor + 12 dB, never under -45 dBFS), gaps under 0.2 s closed"""
    import numpy as np  # type: ignore

    n = int(ENERGY_FRAME * VAD_RATE)
    nf = len(audio) // n
    if nf == 0:
        return []
    rms = np.sqrt((audio[: nf * n].reshape(nf, n).astype(np.float64) ** 2).mean(axis=1))
    db = 20.0 * np.log10(np.maximum(rms, 1e-6))
    thr = max(float(np.percentile(db, 10)) + 12.0, -45.0)
    flags = (db > thr).tolist()
    times = [i * ENERGY_FRAME for i in range(nf)]
    ends = [(i + 1) * ENERGY_FRAME for i in range(nf)]
    spans = _spans(flags, times, ends, 0.0)
    merged: list = []
    for s in spans:
        if merged and s["start"] - merged[-1]["end"] < 0.2:
            merged[-1]["end"] = s["end"]
        else:
            merged.append(dict(s))
    return [s for s in merged if s["end"] - s["start"] >= 0.15]


def kind_voice_activity(task: Task) -> Dict[str, Any]:
    import numpy as np  # type: ignore

    path = str(task.payload.get("path", ""))
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    audio = _decode_mono(path, VAD_RATE, task)
    task.progress(50, "listening")
    vad = _silero()
    if vad is not None:
        try:
            segs = next(iter(vad.segment_batch(audio[None, :], np.array([len(audio)], dtype=np.int64), VAD_RATE)))
            speech = [{"start": round(s / VAD_RATE, 3), "end": round(e / VAD_RATE, 3)} for s, e in segs]
            task.check()
            return {"engine": "silero", "speech": speech}
        except Cancelled:
            raise
        except Exception as e:  # noqa: BLE001
            log("warn", f"Silero VAD failed ({e}); using the energy rule")
    task.check()
    return {"engine": "energy", "speech": [{"start": round(s["start"], 3), "end": round(s["end"], 3)} for s in _energy_speech(audio)]}


def kind_crop_frame(task: Task) -> Dict[str, Any]:
    """the frame at its FULL size (never the 480 px thumbnail), cropped to a box of 0..1 fractions, written as a JPEG"""
    p = task.payload
    path, out = str(p.get("path", "")), str(p.get("out", ""))
    _check_in_out(path, out)
    rgb = _rgb_at(path, float(p.get("timeSec") or 0.0))
    task.check()
    H, W = int(rgb.shape[0]), int(rgb.shape[1])
    box = p.get("box")
    if box:
        x0 = min(max(float(box.get("x", 0.0)), 0.0), 1.0)
        y0 = min(max(float(box.get("y", 0.0)), 0.0), 1.0)
        x1 = min(x0 + float(box.get("w", 1.0)), 1.0)
        y1 = min(y0 + float(box.get("h", 1.0)), 1.0)
        px0, py0 = int(round(x0 * W)), int(round(y0 * H))
        px1, py1 = max(px0 + 2, int(round(x1 * W))), max(py0 + 2, int(round(y1 * H)))
        rgb = rgb[py0:py1, px0:px1]
        if rgb.shape[0] < 2 or rgb.shape[1] < 2:
            raise ValueError("the box leaves no picture")
    _write_jpeg(rgb, out)
    return {"path": out, "width": int(rgb.shape[1]) & ~1, "height": int(rgb.shape[0]) & ~1}


HANDLERS: Dict[str, Callable[[Task], Dict[str, Any]]] = {"pyInfo": kind_py_info, "probeAudio": kind_probe_audio, "peaks": kind_peaks, "transcribe": kind_transcribe, "frameSheet": kind_frame_sheet, "compareImages": kind_compare_images, "scanVideo": kind_scan_video, "seedFault": kind_seed_fault, "loudness": kind_loudness, "shots": kind_shots, "voiceActivity": kind_voice_activity, "cropFrame": kind_crop_frame}


# --------------------------------------------------------------------------- the loop


def run_task(task: Task) -> None:
    handler = HANDLERS.get(task.kind)
    if handler is None:
        emit({"type": "result", "taskId": task.id, "ok": False, "error": {"code": "UNKNOWN_KIND", "message": f"python-worker does not answer {task.kind!r}"}})
        return
    try:
        value = handler(task)
        emit({"type": "result", "taskId": task.id, "ok": True, "value": value})
    except Cancelled:
        emit({"type": "result", "taskId": task.id, "ok": False, "error": {"code": "CANCELLED", "message": "the task was cancelled"}})
    except FileNotFoundError as e:
        emit({"type": "result", "taskId": task.id, "ok": False, "error": {"code": "NOT_FOUND", "message": f"no such file: {e}"}})
    except Exception as e:  # noqa: BLE001
        emit({"type": "result", "taskId": task.id, "ok": False, "error": {"code": "PY_ERROR", "message": str(e) or e.__class__.__name__, "detail": traceback.format_exc()[-4000:]}})


def main() -> None:
    emit({"type": "hello", "workerId": WORKER_ID, "kinds": KINDS, "pid": os.getpid(), "version": VERSION})

    def beat() -> None:
        while True:
            emit({"type": "heartbeat", "ts": int(time.time() * 1000)})
            time.sleep(HEARTBEAT_S)

    threading.Thread(target=beat, daemon=True).start()

    # two lanes: the HEAVY one (a transcription can run for hours) and the LIGHT one (LIGHT_KINDS) beside it
    heavy: "queue.Queue[Task]" = queue.Queue()
    light: "queue.Queue[Task]" = queue.Queue()
    live: Dict[str, Task] = {}
    live_lock = threading.Lock()

    def runner(tasks: "queue.Queue[Task]") -> None:
        while True:
            task = tasks.get()
            try:
                if task.cancelled.is_set():
                    # cancelled while it waited in the queue: answer it, never start it
                    emit({"type": "result", "taskId": task.id, "ok": False, "error": {"code": "CANCELLED", "message": "the task was cancelled"}})
                else:
                    # the app's run moves from Queued to Running on this line (a task behind a busy worker reads "Queued")
                    emit({"type": "started", "taskId": task.id})
                    run_task(task)
            finally:
                with live_lock:
                    live.pop(task.id, None)

    threading.Thread(target=runner, args=(heavy,), daemon=True).start()
    threading.Thread(target=runner, args=(light,), daemon=True).start()

    for raw in _stdin_lines():
        line = raw.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception:  # noqa: BLE001
            log("warn", "python-worker dropped an unparseable line")
            continue
        t = msg.get("type")
        if t == "shutdown":
            break
        if t == "task":
            task = Task(str(msg.get("taskId", "")), str(msg.get("kind", "")), msg.get("payload"))
            with live_lock:
                live[task.id] = task
            (light if task.kind in LIGHT_KINDS else heavy).put(task)
        elif t == "cancel":
            with live_lock:
                task = live.get(str(msg.get("taskId", "")))
            if task is not None:
                task.cancelled.set()
        else:
            log("warn", f"python-worker ignored a message of type {t!r}")


if __name__ == "__main__":
    main()
