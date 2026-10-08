"""Install public local models atomically; emit only structured, safe progress."""
import fcntl
import json
import pathlib
import subprocess
import os
import wave
import tarfile
import tempfile
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[3] / ".cache/nexus-voice"
VOICES = ["en_US-ljspeech-medium", "en_US-lessac-medium",
          "en_GB-northern_english_male-medium", "en_GB-vctk-medium"]
REQUIRED = ["am/final.mdl", "conf/mfcc.conf", "conf/model.conf",
            "graph/HCLr.fst", "graph/Gr.fst", "graph/phones/word_boundary.int"]


def emit(state, model, error=None):
    print(json.dumps({"state": state, "model": model, "error": error}), flush=True)


def download(url, dest):
    import requests
    with requests.get(url, stream=True, timeout=(20, 120)) as response:
        response.raise_for_status()
        with dest.open("wb") as out:
            for chunk in response.iter_content(1024 * 1024):
                out.write(chunk)
    if dest.stat().st_size == 0:
        raise ValueError("Empty download")


def verify_voice(directory, voice):
    config = json.loads((directory / (voice + ".onnx.json")).read_text())
    if not config.get("phoneme_id_map") or not config.get("audio", {}).get("sample_rate"):
        raise ValueError("Invalid voice configuration")
    # Validate with the actual speech runtime, including its model/config compatibility.
    # Nix supplies a standalone piper executable, not an importable Python package.
    with tempfile.TemporaryDirectory(dir=directory) as work:
        output = pathlib.Path(work) / "check.wav"
        subprocess.run(
            ["piper", "--model", str(directory / (voice + ".onnx")), "--output_file", str(output)],
            input=b"Voice check.\n", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            env={**os.environ, "OMP_NUM_THREADS": "2"}, timeout=45, check=True,
        )
        with wave.open(str(output), "rb") as audio:
            if audio.getnframes() <= 0 or audio.getframerate() != config["audio"]["sample_rate"]:
                raise ValueError("Invalid model audio")


def verify_archive(path):
    with tarfile.open(path, "r:gz") as archive:
        members = {m.name: m for m in archive.getmembers()}
        for name in REQUIRED:
            member = members.get("model/" + name)
            if not member or not member.isfile() or member.size <= 0:
                raise ValueError("Incomplete recognition model")
        for member in members.values():
            if member.issym() or member.islnk() or ".." in pathlib.PurePosixPath(member.name).parts or member.name.startswith("/"):
                raise ValueError("Unsafe archive")
            if member.isfile():
                with archive.extractfile(member) as stream:
                    while stream.read(1024 * 1024):
                        pass


def install_voice(root, voice):
    try:
        verify_voice(root, voice)
        return
    except Exception:
        pass
    locale, speaker, quality = voice.split("-")
    language = locale.split("_")[0]
    base = f"https://huggingface.co/rhasspy/piper-voices/resolve/main/{language}/{locale}/{speaker}/{quality}/"
    with tempfile.TemporaryDirectory(dir=root) as staging:
        stage = pathlib.Path(staging)
        emit("downloading", voice)
        for suffix in [".onnx", ".onnx.json"]:
            download(base + voice + suffix, stage / (voice + suffix))
        download(base + "MODEL_CARD", stage / "MODEL_CARD")
        emit("verifying", voice)
        verify_voice(stage, voice)
        # No working pair is ever replaced: only invalid/missing pairs reach here.
        for suffix in [".onnx", ".onnx.json"]:
            (stage / (voice + suffix)).replace(root / (voice + suffix))
        (stage / "MODEL_CARD").replace(root / (speaker.upper() + "_MODEL_CARD"))


def install_recognition(root):
    try:
        verify_archive(root / "model.tar.gz")
        return
    except Exception:
        pass
    with tempfile.TemporaryDirectory(dir=root) as staging:
        stage = pathlib.Path(staging)
        emit("downloading", "recognition")
        download("https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip", stage / "vosk.zip")
        with zipfile.ZipFile(stage / "vosk.zip") as archive:
            for member in archive.infolist():
                if not (stage / member.filename).resolve().is_relative_to(stage.resolve()):
                    raise ValueError("Unsafe archive")
            archive.extractall(stage)
        with tarfile.open(stage / "model.tar.gz", "w:gz") as archive:
            archive.add(stage / "vosk-model-small-en-us-0.15", arcname="model")
        emit("verifying", "recognition")
        verify_archive(stage / "model.tar.gz")
        (stage / "model.tar.gz").replace(root / "model.tar.gz")


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    with (ROOT / ".setup.lock").open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            emit("failed", "setup", "busy")
            return 1
        failed = False
        for model in [*VOICES, "recognition"]:
            emit("verifying", model)
            try:
                if model == "recognition":
                    install_recognition(ROOT)
                else:
                    install_voice(ROOT, model)
                emit("ready", model)
            except Exception:
                # Never expose URLs, paths, response bodies, or exception text.
                emit("failed", model, "install_failed")
                failed = True
        return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
