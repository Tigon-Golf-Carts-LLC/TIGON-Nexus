# Local NEXUS voice

Wake detection and English transcription use Vosk in a browser worker.
Only recognized post-activation text is sent to the authenticated NEXUS API.
Raw ambient audio stays in the browser. There is no network-recognition fallback.
The page must be open/visible; a website cannot promise always-on listening
after it closes. Stopping voice or leaving the view releases the microphone.

Replies use the existing local Ollama brain and Piper TTS. The speech route is
authenticated, length/rate limited, permits one synthesis at a time, kills the
process after 45 seconds, and deletes temporary WAV files. No audio is persisted
in the database. Local voice never automatically chooses Claude.

Models are downloaded from fixed public URLs by setup_voice.py to .cache:
- Vosk small en-US 0.15, Apache 2.0:
  https://alphacephei.com/vosk/models
- Piper en_US-ljspeech-medium: public-domain LJ Speech dataset, model card
  downloaded beside the voice. Piper/runtime licenses also apply.

No OpenClaw source was copied; its microphone ownership and explicit local
privacy behavior informed this integration.

First initialization downloads approximately 100 MB server-side, and each new
browser downloads about 40 MB. Vosk caches its model in browser storage.
Cold-start setup, RAM/CPU, executable availability and model cache persistence
must be verified separately on the intended published machine. Workspace
capacity does not establish production capacity.

Speech recognition can mishear words. Local voice is read-only and cannot
approve business changes. Type a requested change using Claude and review
the separate approval card. Server hosting costs remain even with no AI API fee.
