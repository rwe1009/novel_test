#!/bin/bash
cd "$(dirname "$0")" || exit 1
command -v python3 >/dev/null || { echo "Нужен Python 3: скачайте с python.org и запустите снова."; exit 1; }
[ -x venv/bin/python ] || python3 -m venv venv || exit 1
venv/bin/python -m pip install --upgrade pip piper-tts || { echo "Не удалось установить piper-tts. Проверьте интернет."; exit 1; }
venv/bin/python -m pip install silero torch numpy || echo "Silero не установился — будут только голоса Piper."
venv/bin/python make_voices.py
