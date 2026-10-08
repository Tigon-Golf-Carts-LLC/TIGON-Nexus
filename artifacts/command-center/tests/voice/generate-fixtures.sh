#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../../.."
model=".cache/nexus-voice/en_US-ljspeech-medium.onnx"
out="artifacts/command-center/tests/voice"
test -f "$model" || { echo "Run the existing local voice setup first" >&2; exit 1; }
for name in one-shot wake ambient; do
  case "$name" in
    one-shot) text="Hello. Please say hello." ;;
    wake) text="Nexus. Hello. Please say hello." ;;
    ambient) text="The weather is sunny today." ;;
  esac
  printf '%s\n' "$text" | OMP_NUM_THREADS=2 piper --model "$model" --output_file "$out/$name.wav"
done
sha256sum "$out/"*.wav
