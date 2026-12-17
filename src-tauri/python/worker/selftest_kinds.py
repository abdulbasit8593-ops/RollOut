"""Manual self-test of the harness worker kinds (frameSheet, compareImages, scanVideo, seedFault, loudness, shots,
voiceActivity, cropFrame).

NOT part of `npm run check`. Run with the worker venv:
    src-tauri/python/.venv/Scripts/python.exe -I src-tauri/python/worker/selftest_kinds.py
It makes a 3 s test clip (colour second, BLACK second, FROZEN second) in a temp folder, calls the four handlers
directly (no pipes) and prints PASS / FAIL lines. Exit code 1 when any line fails.
"""
import importlib.util
import os
import shutil
import sys
import tempfile
from fractions import Fraction

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
spec = importlib.util.spec_from_file_location("broll_worker", os.path.join(HERE, "broll_worker.py"))
bw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bw)
bw.emit = lambda *_a, **_k: None  # no pipes: progress lines are dropped

import av  # noqa: E402
import numpy as np  # noqa: E402

FAILS = []


def check(name, ok, extra=""):
    print(("PASS " if ok else "FAIL ") + name + (f"  [{extra}]" if extra else ""))
    if not ok:
        FAILS.append(name)


def run(handler, payload, cancel_after=None):
    t = bw.Task("t", "x", payload)
    return handler(t)


def make_clip(path, w=160, h=90, fps=25):
    """second 0-1 moving gradient, second 1-2 black, second 2-3 one frozen non-black picture"""
    with av.open(path, "w", format="mp4") as c:
        s = c.add_stream("libx264", rate=fps)
        s.width, s.height, s.pix_fmt = w, h, "yuv420p"
        frozen = (np.random.RandomState(1).rand(h, w, 3) * 120 + 60).astype(np.uint8)
        for i in range(3 * fps):
            sec = i // fps
            if sec == 0:
                img = np.zeros((h, w, 3), np.uint8)
                img[..., 0] = (np.arange(w)[None, :] * 255 // w + i * 9) % 256
                img[..., 1] = 200 - (i * 7) % 150
                img[..., 2] = np.arange(h)[:, None] * 255 // h
            elif sec == 1:
                img = np.zeros((h, w, 3), np.uint8)
            else:
                img = frozen
            f = av.VideoFrame.from_ndarray(img, format="rgb24").reformat(format="yuv420p")
            f.pts, f.time_base = i, Fraction(1, fps)
            for p in s.encode(f):
                c.mux(p)
        for p in s.encode(None):
            c.mux(p)


def has(spans, lo, hi, tol=0.25):
    return any(abs(s["start"] - lo) <= tol and abs(s["end"] - hi) <= tol for s in spans)


tmp = tempfile.mkdtemp(prefix="bcv_selftest_")
try:
    clip = os.path.join(tmp, "in", "clip.mp4")
    os.makedirs(os.path.dirname(clip))
    make_clip(clip)
    before = os.path.getsize(clip)

    # ---- scanVideo
    r = run(bw.kind_scan_video, {"path": clip})
    print("scan:", r)
    check("scanVideo: duration about 3 s", abs(r["durationSec"] - 3.0) < 0.2, str(r["durationSec"]))
    check("scanVideo: size and fps", (r["width"], r["height"], round(r["fps"])) == (160, 90, 25))
    check("scanVideo: finds the black second (1..2)", has(r["black"], 1.0, 2.0), str(r["black"]))
    check("scanVideo: finds the frozen second (2..3)", has(r["frozen"], 2.0, 3.0, 0.3), str(r["frozen"]))
    check("scanVideo: black is not also reported frozen", not any(s["start"] < 1.5 < s["end"] for s in r["frozen"]), str(r["frozen"]))
    check("scanVideo: the moving second is neither", not any(s["start"] < 0.4 for s in r["black"] + r["frozen"]))
    check("scanVideo: no audio", r["hasAudio"] is False)
    check("scanVideo: sampled about 10 per second", 25 <= r["sampled"] <= 35, str(r["sampled"]))

    # ---- frameSheet
    sheet = os.path.join(tmp, "out", "deep", "sheet.jpg")
    r = run(bw.kind_frame_sheet, {"path": clip, "out": sheet, "count": 6, "cols": 3, "width": 120})
    print("sheet:", r)
    check("frameSheet: written (output folder created)", os.path.getsize(sheet) > 1000)
    check("frameSheet: 6 times, centres of slices", r["times"] == [0.25, 0.75, 1.25, 1.75, 2.25, 2.75], str(r["times"]))
    check("frameSheet: size = 3 cols of 120 + 4 gaps of 4", r["width"] == 3 * 120 + 4 * 4, str(r["width"]))
    with av.open(sheet) as c:
        img = next(c.decode(video=0)).to_ndarray(format="rgb24")
    check("frameSheet: the JPEG decodes at the reported size", (img.shape[1], img.shape[0]) == (r["width"], r["height"]))
    check("frameSheet: dark gray gap, black tile (tile 3 is in second 1..2... centre 1.25)", abs(int(img[1, 1].mean()) - 32) < 8)
    check("frameSheet: no .part left behind", not os.path.exists(sheet + ".part"))

    # ---- compareImages
    f0 = os.path.join(tmp, "f0.jpg")
    bw._write_jpeg(bw._rgb_at(clip, 0.0), f0)  # a plain picture file: the clip's first frame
    same = run(bw.kind_compare_images, {"a": clip, "b": clip, "aAtSec": 0.2, "bAtSec": 0.2})
    check("compareImages: a frame against itself is 0 / 0", same["diff"] == 0 and same["hamming"] == 0, str(same))
    other = os.path.join(tmp, "side.jpg")
    diff = run(bw.kind_compare_images, {"a": clip, "b": clip, "aAtSec": 0.2, "bAtSec": 2.5, "out": other})
    print("compare:", diff)
    check("compareImages: colour vs frozen noise differs", diff["diff"] > 0.05 and diff["hamming"] > 5, str(diff))
    check("compareImages: size reported (w, h)", diff["aSize"] == [160, 90])
    check("compareImages: side-by-side written", os.path.isfile(other) and os.path.getsize(other) > 1000)
    with av.open(other) as c:
        sbs = next(c.decode(video=0))
    check("compareImages: side-by-side is 360 high", sbs.height == 360, f"{sbs.width}x{sbs.height}")
    pic = run(bw.kind_compare_images, {"a": f0, "b": clip})  # a picture against a video's first frame
    check("compareImages: picture vs video works and is close", pic["diff"] < 0.1, str(pic))
    blk = run(bw.kind_compare_images, {"a": clip, "b": clip, "aAtSec": 1.5, "bAtSec": 1.6})
    check("compareImages: two black frames are identical", blk["diff"] < 0.005, str(blk))

    # ---- seedFault
    for fault in ("black", "freeze", "cut"):
        out = os.path.join(tmp, "seed", f"{fault}.mp4")
        r = run(bw.kind_seed_fault, {"path": clip, "out": out, "fault": fault})
        print("seed:", r)
        check(f"seedFault {fault}: written, fault echoed", os.path.getsize(out) > 1000 and r["fault"] == fault)
        with av.open(out) as c:
            check(f"seedFault {fault}: no audio track", not any(s.type == "audio" for s in c.streams))
    # the clip above has its own black and frozen seconds, so the planted faults are judged on a clean clip
    clean = os.path.join(tmp, "clean.mp4")
    with av.open(clean, "w", format="mp4") as c:
        s = c.add_stream("libx264", rate=25)
        s.width, s.height, s.pix_fmt = 160, 90, "yuv420p"
        for i in range(75):
            img = np.zeros((90, 160, 3), np.uint8)
            img[..., 0] = (np.arange(160)[None, :] * 255 // 160 + i * 9) % 256
            img[..., 1] = 200 - (i * 7) % 150
            img[..., 2] = np.arange(90)[:, None] * 255 // 90
            f = av.VideoFrame.from_ndarray(img, format="rgb24").reformat(format="yuv420p")
            f.pts, f.time_base = i, Fraction(1, 25)
            for p in s.encode(f):
                c.mux(p)
        for p in s.encode(None):
            c.mux(p)
    c0 = run(bw.kind_scan_video, {"path": clean})
    check("clean clip: no black, no frozen", not c0["black"] and not c0["frozen"], str(c0))
    sb = run(bw.kind_seed_fault, {"path": clean, "out": os.path.join(tmp, "seed", "cb.mp4"), "fault": "black", "atSec": 1.0, "lenSec": 0.8})
    rb = run(bw.kind_scan_video, {"path": os.path.join(tmp, "seed", "cb.mp4")})
    check("seedFault black: the scan finds black at 1.0..1.8", has(rb["black"], 1.0, 1.8), str(rb["black"]))
    check("seedFault black: same duration", abs(sb["durationSec"] - 3.0) < 0.1, str(sb))
    sf = run(bw.kind_seed_fault, {"path": clean, "out": os.path.join(tmp, "seed", "cf.mp4"), "fault": "freeze", "atSec": 1.0, "lenSec": 1.0})
    rf = run(bw.kind_scan_video, {"path": os.path.join(tmp, "seed", "cf.mp4")})
    check("seedFault freeze: the scan finds a freeze at 1.0..2.0", has(rf["frozen"], 1.0, 2.0, 0.3), str(rf["frozen"]))
    check("seedFault freeze: same duration", abs(sf["durationSec"] - 3.0) < 0.1, str(sf))
    sc = run(bw.kind_seed_fault, {"path": clean, "out": os.path.join(tmp, "seed", "cc.mp4"), "fault": "cut", "lenSec": 1.0})
    check("seedFault cut: 3 s minus 1 s = 2 s", abs(sc["durationSec"] - 2.0) < 0.1, str(sc))

    def raises(exc, fn):
        try:
            fn()
        except exc:
            return True
        except Exception as e:  # noqa: BLE001
            return False
        return False


    # ---- loudness / voiceActivity: a 3 s mono wav, tone 0-1 s, silence 1-2 s, tone 2-3 s
    wav = os.path.join(tmp, "tone.wav")
    sr = 48000
    t = np.arange(3 * sr) / sr
    sig = (0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    sig[sr : 2 * sr] = 0
    with av.open(wav, "w", format="wav") as c:
        a = c.add_stream("pcm_s16le", rate=sr)
        a.layout = "mono"
        pcm = (sig * 32767).astype(np.int16).reshape(1, -1)
        frame = av.AudioFrame.from_ndarray(pcm, format="s16", layout="mono")
        frame.sample_rate = sr
        for pkt in a.encode(frame):
            c.mux(pkt)
        for pkt in a.encode(None):
            c.mux(pkt)
    r = run(bw.kind_loudness, {"path": wav})
    print("loudness:", r)
    check("loudness: integrated is a number around -14..-8 LUFS for a 0.3 sine", r["integratedLufs"] is not None and -16 < r["integratedLufs"] < -6, str(r["integratedLufs"]))
    check("loudness: peak about -10.5 dB", abs(r["peakDb"] - 20 * np.log10(0.3)) < 0.3, str(r["peakDb"]))
    check("loudness: windows of 3 s -> one", len(r["windows"]) == 1)
    check("loudness: finds the silent second (1..2)", has(r["silences"], 1.0, 2.0, 0.35), str(r["silences"]))
    check("loudness: a file with no sound raises", raises(ValueError, lambda: run(bw.kind_loudness, {"path": clip})))
    check("loudness: a missing file raises", raises(FileNotFoundError, lambda: run(bw.kind_loudness, {"path": os.path.join(tmp, "nope.wav")})))
    v = run(bw.kind_voice_activity, {"path": wav})
    print("voice:", v)
    if importlib.util.find_spec("onnx_asr") is not None:
        check("voiceActivity: onnx_asr is installed, so the engine is silero (CPU)", v["engine"] == "silero", v["engine"])
    else:
        print("SKIP voiceActivity: onnx_asr not importable, silero not asserted")
        check("voiceActivity: names its engine", v["engine"] in ("silero", "energy"), v["engine"])
    e = bw._energy_speech(bw._decode_mono(wav, 16000, bw.Task("e", "x", {})))
    check("voiceActivity: the energy rule finds both tones", has(e, 0.0, 1.0, 0.2) and has(e, 2.0, 3.0, 0.2) and len(e) == 2, str(e))

    # ---- shots
    r = run(bw.kind_shots, {"path": clip, "keyframesDir": os.path.join(tmp, "kf")})
    print("shots:", r)
    check("shots: three shots (moving, black, frozen)", len(r["shots"]) == 3, str(r["shots"]))
    check("shots: cuts at about 1 s and 2 s", abs(r["shots"][0]["end"] - 1.0) < 0.25 and abs(r["shots"][1]["end"] - 2.0) < 0.25, str(r["shots"]))
    check("shots: a keyframe JPEG for each shot", all(os.path.getsize(s["keyframePath"]) > 500 for s in r["shots"]))
    calm = os.path.join(tmp, "calm.mp4")
    with av.open(calm, "w", format="mp4") as c:
        s = c.add_stream("libx264", rate=25)
        s.width, s.height, s.pix_fmt = 160, 90, "yuv420p"
        for i in range(75):
            img = np.zeros((90, 160, 3), np.uint8)
            img[..., 0] = (np.arange(160)[None, :] * 255 // 160 + i) % 256
            img[..., 1] = 120
            img[..., 2] = np.arange(90)[:, None] * 255 // 90
            f = av.VideoFrame.from_ndarray(img, format="rgb24").reformat(format="yuv420p")
            f.pts, f.time_base = i, Fraction(1, 25)
            for p in s.encode(f):
                c.mux(p)
        for p in s.encode(None):
            c.mux(p)
    r = run(bw.kind_shots, {"path": calm})
    check("shots: a clip with no cut is one shot", len(r["shots"]) == 1, str(r["shots"]))
    check("shots: a clip with no picture raises", raises(ValueError, lambda: run(bw.kind_shots, {"path": wav})))

    # ---- cropFrame
    r = run(bw.kind_crop_frame, {"path": clip, "timeSec": 0.2, "out": os.path.join(tmp, "crop", "full.jpg")})
    check("cropFrame: no box = the whole frame at full size", (r["width"], r["height"]) == (160, 90), str(r))
    r = run(bw.kind_crop_frame, {"path": clip, "timeSec": 0.2, "box": {"x": 0.5, "y": 0.0, "w": 0.5, "h": 0.5}, "out": os.path.join(tmp, "crop", "q.jpg")})
    with av.open(r["path"]) as c:
        got = next(c.decode(video=0))
    check("cropFrame: a quarter box is 80x44 and the JPEG decodes at that size", (r["width"], r["height"]) == (80, 44) and (got.width, got.height) == (80, 44), str(r))
    check("cropFrame: out == input is refused", raises(ValueError, lambda: run(bw.kind_crop_frame, {"path": clip, "out": clip})))

    # ---- guards
    check("guard: missing input -> FileNotFoundError", raises(FileNotFoundError, lambda: run(bw.kind_scan_video, {"path": os.path.join(tmp, "nope.mp4")})))
    check("guard: out == input is refused", raises(ValueError, lambda: run(bw.kind_seed_fault, {"path": clip, "out": clip, "fault": "cut"})))
    check("guard: the input is untouched", os.path.getsize(clip) == before)
    check("guard: frameSheet out == input is refused", raises(ValueError, lambda: run(bw.kind_frame_sheet, {"path": clip, "out": clip})))
    ct = bw.Task("c", "frameSheet", {"path": clip, "out": os.path.join(tmp, "c.jpg")})
    ct.cancelled.set()
    check("guard: a cancelled task raises Cancelled and leaves no file", raises(bw.Cancelled, lambda: bw.kind_frame_sheet(ct)) and not os.path.exists(os.path.join(tmp, "c.jpg")))
    check("wire: kinds and lanes", set(["frameSheet", "compareImages", "scanVideo"]) <= bw.LIGHT_KINDS and "seedFault" not in bw.LIGHT_KINDS and all(k in bw.HANDLERS for k in bw.KINDS) and set(["loudness", "shots", "voiceActivity", "cropFrame"]) <= bw.LIGHT_KINDS)
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print("\n%d failed" % len(FAILS) if FAILS else "\nALL PASS")
sys.exit(1 if FAILS else 0)
