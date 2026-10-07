"""Download public local models; no microphone audio or credentials leave here."""
import pathlib, requests, tarfile, zipfile, tempfile, shutil
root = pathlib.Path(__file__).resolve().parents[3] / ".cache/nexus-voice"
root.mkdir(parents=True, exist_ok=True)
def download(url, dest):
    if dest.exists(): return
    tmp = dest.with_suffix(dest.suffix + ".part")
    with requests.get(url, stream=True, timeout=120) as r:
        r.raise_for_status()
        with tmp.open("wb") as f:
            for chunk in r.iter_content(1024*1024): f.write(chunk)
    tmp.replace(dest)
base = "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ljspeech/medium/"
for name in ["en_US-ljspeech-medium.onnx", "en_US-ljspeech-medium.onnx.json"]:
    download(base + name, root / name)
download(base + "MODEL_CARD", root / "LJSPEECH_MODEL_CARD")
if not (root / "model.tar.gz").exists():
    archive = root / "vosk.zip"
    download("https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip", archive)
    with tempfile.TemporaryDirectory() as d:
        with zipfile.ZipFile(archive) as z:
            for member in z.infolist():
                target = pathlib.Path(d, member.filename).resolve()
                if not target.is_relative_to(pathlib.Path(d).resolve()): raise ValueError("Invalid archive path")
            z.extractall(d)
        with tarfile.open(root / "model.tar.gz.part", "w:gz") as out:
            out.add(pathlib.Path(d) / "vosk-model-small-en-us-0.15", arcname="model")
    (root / "model.tar.gz.part").replace(root / "model.tar.gz")
lessac = "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/"
for name in ["en_US-lessac-medium.onnx", "en_US-lessac-medium.onnx.json"]:
    download(lessac + name, root / name)
download(lessac + "MODEL_CARD", root / "LESSAC_MODEL_CARD")
print("Local voice models ready")
