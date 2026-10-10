#!/usr/bin/env node
/**
 * PY-2: make the Python environment the model worker runs in —
 * src-tauri/python/.venv, from src-tauri/python/requirements.txt. The Rust
 * supervisor looks for exactly this venv (python/.venv next to the app exe,
 * in the resources, or — dev builds — in the repo); nothing on PATH is ever
 * used as the worker. Run once; re-run after editing requirements.txt.
 *
 *   node scripts/setup-python.mjs            # CPU torch (works everywhere, slow for large-v3)
 *   node scripts/setup-python.mjs --cuda     # NVIDIA GPU: the CUDA 13 torch wheels (cu130, driver 580+)
 *   node scripts/setup-python.mjs --cuda=cu126   # the CUDA 12.6 index (an older driver) — Parakeet then runs on the CPU
 *
 * ONE CUDA generation per venv: onnxruntime-gpu (Parakeet) is built for CUDA 13
 * and torch must match it, because cudnn64_9.dll ships in both torch/lib and
 * the nvidia-cudnn pip package and Windows loads that name once per process —
 * a CUDA 12 torch beside the CUDA 13 ONNX Runtime made the loader refuse the
 * second cuDNN's helper DLLs with "Entry Point Not Found" boxes (2026-10-11).
 *
 * Re-running with --cuda on a venv that already has the CPU torch works: pip
 * treats 2.x+cpu and 2.x+cu130 as the same version and would keep the CPU one,
 * so the script uninstalls torch / torchaudio first.
 *
 * A RELEASE build looks for the venv only beside its own exe (never outside
 * its folder), so the script also links this venv into the repo's release
 * folder: src-tauri/target/release/python/.venv (a junction on Windows, a
 * symlink elsewhere; the same files, nothing copied). An installed MSI still
 * needs its own venv beside the exe, or PYTHON_WORKER_EXE.
 *
 * The first transcription downloads the model into the HuggingFace cache
 * (Parakeet ~2.5 GB — the default; Whisper large-v3 ~3 GB, large-v3-turbo
 * ~1.6 GB); Demucs downloads htdemucs (~80 MB) on first use.
 */
import { execSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, symlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const pyDir = join(root, "src-tauri", "python");
const venv = join(pyDir, ".venv");
const win = process.platform === "win32";
const venvPy = win ? join(venv, "Scripts", "python.exe") : join(venv, "bin", "python");
const cudaArg = process.argv.find((a) => a === "--cuda" || a.startsWith("--cuda="));
const cuda = cudaArg ? (cudaArg.includes("=") ? cudaArg.split("=")[1] : "cu130") : null;

/** the first interpreter that answers: the Windows launcher, then python3 / python */
function findPython() {
  const tries = win ? [["py", ["-3"]], ["python", []]] : [["python3", []], ["python", []]];
  for (const [cmd, args] of tries) {
    const r = spawnSync(cmd, [...args, "--version"], { encoding: "utf8" });
    if (r.status === 0 && /Python 3\.(1[0-9]|9)/.test(r.stdout + r.stderr)) return { cmd, args };
  }
  return null;
}

if (!existsSync(venvPy)) {
  const py = findPython();
  if (!py) {
    console.error("No Python 3.9+ found. Install Python 3.11 from python.org (tick 'Add to PATH'), then run this again.");
    process.exit(1);
  }
  console.log(`== creating ${venv} with ${py.cmd} ${py.args.join(" ")}`);
  execSync(`${py.cmd} ${py.args.join(" ")} -m venv "${venv}"`, { stdio: "inherit" });
}
console.log("== upgrading pip");
execSync(`"${venvPy}" -m pip install --upgrade pip`, { stdio: "inherit" });
if (cuda) {
  console.log(`== installing CUDA torch (${cuda} wheels) — removing any CPU torch first`);
  spawnSync(venvPy, ["-m", "pip", "uninstall", "-y", "torch", "torchaudio"], { stdio: "inherit" });
  execSync(`"${venvPy}" -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/${cuda}`, { stdio: "inherit" });
}
console.log("== installing the requirements");
execSync(`"${venvPy}" -m pip install -r "${join(pyDir, "requirements.txt")}"`, { stdio: "inherit" });
// ONNX Runtime (Parakeet): the GPU build cannot share the venv with the CPU build, so exactly one is installed.
// The GPU build is made for CUDA 13 and finds its libraries in the nvidia-* pip packages (the app's worker preloads
// them; nothing on the machine's PATH matters) — they are about 1.5 GB more. The worker preloads every one of them
// EXCEPT cuDNN when torch carries its own (the cu130 torch does): one cuDNN per process.
spawnSync(venvPy, ["-m", "pip", "uninstall", "-y", "onnxruntime", "onnxruntime-gpu"], { stdio: "ignore" });
if (cuda) {
  console.log("== installing ONNX Runtime for the GPU (Parakeet) with its CUDA 13 libraries");
  execSync(`"${venvPy}" -m pip install onnxruntime-gpu nvidia-cuda-runtime nvidia-cublas nvidia-cudnn-cu13 nvidia-cufft nvidia-curand nvidia-cuda-nvrtc`, { stdio: "inherit" });
} else {
  console.log("== installing ONNX Runtime for the CPU (Parakeet)");
  execSync(`"${venvPy}" -m pip install onnxruntime`, { stdio: "inherit" });
}
console.log("== checking the worker starts");
const r = spawnSync(venvPy, ["-c", "import faster_whisper, sys; print('faster-whisper', faster_whisper.__version__); import importlib; print('demucs', bool(importlib.util.find_spec('demucs'))); import onnx_asr, onnxruntime; onnxruntime.preload_dlls() if hasattr(onnxruntime, 'preload_dlls') else None; print('onnx-asr', onnx_asr.__version__, 'onnxruntime', onnxruntime.__version__, 'providers', onnxruntime.get_available_providers()); import torch; print('torch', torch.__version__, 'cuda available:', torch.cuda.is_available())"], { encoding: "utf8" });
process.stdout.write(r.stdout + r.stderr);
if (cuda && !/cuda available: True/.test(r.stdout)) console.warn("!! torch does not see a CUDA GPU — check the NVIDIA driver (nvidia-smi); the worker will run on the CPU.");
if (!cuda && /cuda available: False/.test(r.stdout)) console.log("   (an NVIDIA GPU? re-run with --cuda for the CUDA torch — large-v3 is 10x faster on it)");
linkForReleaseBuild();
console.log(`== ready: ${venvPy}\n   Restart the app — the Processes tab lists python-worker, and the Transcribe node can run.`);

/** the repo's release exe (src-tauri/target/release) looks only beside itself: link the venv there */
function linkForReleaseBuild() {
  const relPython = join(root, "src-tauri", "target", "release", "python");
  const link = join(relPython, ".venv");
  let exists = false;
  try {
    lstatSync(link);
    exists = true;
  } catch {
    /* no link yet */
  }
  if (exists) {
    console.log(`== the release build already sees a venv at ${link}`);
    return;
  }
  mkdirSync(relPython, { recursive: true });
  symlinkSync(venv, link, win ? "junction" : "dir");
  console.log(`== linked ${link} -> ${venv} (what a release build of this repo runs)`);
}
