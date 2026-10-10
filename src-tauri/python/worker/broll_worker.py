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
KINDS = ["pyInfo", "probeAudio", "peaks", "transcribe"]
# the kinds that run on the LIGHT runner thread (never queued behind a transcription)
LIGHT_KINDS = {"pyInfo", "probeAudio", "peaks"}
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


HANDLERS: Dict[str, Callable[[Task], Dict[str, Any]]] = {"pyInfo": kind_py_info, "probeAudio": kind_probe_audio, "peaks": kind_peaks, "transcribe": kind_transcribe}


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
