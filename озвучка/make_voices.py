"""Озвучивает реплики нейроголосами Piper и Silero и кладёт WAV в assets/voice."""
import json, re, subprocess, sys, wave
from pathlib import Path
from piper import PiperVoice, SynthesisConfig

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "assets" / "voice"
MODELS = HERE / "models"
SAMPLES = HERE / "образцы"
CHOICE = HERE / "voices.json"

PIPER = ["denis", "dmitri", "irina", "ruslan"]
SILERO = ["aidar", "eugene", "baya", "kseniya", "xenia"]
ROLES = {"narrator": "Рассказчик", "alexey": "Лёша", "shamil": "Шамиль", "liza": "Лиза",
         "zhanna": "Жанна", "artemy": "Артемий", "teacher": "Преподаватель", "guard": "Охранник"}
DEFAULT = {"narrator": "denis", "alexey": "dmitri", "shamil": "ruslan", "liza": "irina",
           "zhanna": "irina", "artemy": "denis", "teacher": "irina", "guard": "ruslan"}
# интонация: (длительность: больше — медленнее, громкость)
TONES = {"": (1.0, 1.0), "shout": (0.88, 1.0), "panic": (0.82, 1.0), "whisper": (1.15, 0.45),
         "sleepy": (1.4, 0.8), "grim": (1.15, 0.9), "think": (1.05, 0.7)}
# чтобы английские слова и сокращения читались по-русски
SAY = {"27 ноября 2026 года": "двадцать седьмое ноября две тысячи двадцать шестого года",
       "14 июля 2031 года": "четырнадцатое июля две тысячи тридцать первого года",
       "летом 2031 года": "летом две тысячи тридцать первого года",
       "2031-й": "две тысячи тридцать первый",
       "14 июля 2031": "четырнадцатое июля две тысячи тридцать первого",
       "Roblox": "Роблокс", "I have been waiting": "ай хэв бин вэйтинг",
       "VPN": "вэ пэ эн", "Brawl Stars": "Бравл Старс", "«": "", "»": ""}

_piper, _silero = {}, None

def load_silero():
    """Silero не обязателен: если он не установился, остаются голоса Piper."""
    global _silero
    try:
        from silero import silero_tts
        _silero, _ = silero_tts(language="ru", speaker="v5_ru")
        return True
    except Exception as error:
        print("Silero недоступен, работаю только с Piper:", error)
        return False

def synthesize(voice, text, tone, target):
    for old, new in SAY.items():
        text = text.replace(old, new)
    if re.search(r"[0-9A-Za-z]", text):
        print("  Внимание: цифры и латиницу голос может пропустить:", text)
    slow, volume = TONES.get(tone, TONES[""])
    temp = target.with_suffix(".part")
    if voice in PIPER:
        if voice not in _piper:
            name = f"ru_RU-{voice}-medium"
            model = MODELS / f"{name}.onnx"
            if not model.exists() or not Path(f"{model}.json").exists():
                print("Скачиваю голос", name)
                subprocess.run([sys.executable, "-m", "piper.download_voices", name], cwd=MODELS, check=True)
            _piper[voice] = PiperVoice.load(str(model))
        config = SynthesisConfig(length_scale=slow, volume=volume)
        with wave.open(str(temp), "wb") as wav:
            _piper[voice].synthesize_wav(text, wav, syn_config=config)
    else:
        rate = "slow" if slow > 1.1 else "fast" if slow < 0.9 else "medium"
        safe = text.replace("&", "и").replace("<", "").replace(">", "")
        try:
            audio = _silero.apply_tts(ssml_text=f'<speak><prosody rate="{rate}">{safe}</prosody></speak>',
                                      speaker=voice, sample_rate=48000)
        except Exception:
            audio = _silero.apply_tts(text=text, speaker=voice, sample_rate=48000)
        data = (audio.clamp(-1, 1) * volume * 32767).short().numpy().tobytes()
        with wave.open(str(temp), "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(48000)
            wav.writeframes(data)
    temp.replace(target)

def choose(available):
    try:
        saved = json.loads(CHOICE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {}
    print("\nОбразцы лежат в папке «образцы». Голоса:")
    for number, voice in enumerate(available, 1):
        print(f"  {number}. {voice}")
    cast = {}
    for role, title in ROLES.items():
        current = saved.get(role) if saved.get(role) in available else DEFAULT[role]
        while True:
            answer = input(f"{title}: номер голоса (Enter — {current}): ").strip()
            if not answer:
                cast[role] = current
                break
            if answer.isdigit() and 1 <= int(answer) <= len(available):
                cast[role] = available[int(answer) - 1]
                break
            print("Введите номер из списка.")
    CHOICE.write_text(json.dumps(cast, indent=1), encoding="utf-8")
    return cast

def main():
    lines = json.loads((HERE / "lines.json").read_text(encoding="utf-8"))
    for folder in (MODELS, SAMPLES, OUT):
        folder.mkdir(parents=True, exist_ok=True)
    available = PIPER + (SILERO if load_silero() else [])
    print("Записываю образцы голосов…")
    for voice in available:
        synthesize(voice, "Опа, кто у нас тут! Ну здравствуй, сообщница.", "", SAMPLES / f"{voice}.wav")
    if sys.platform == "darwin":
        subprocess.run(["open", str(SAMPLES)])
    cast = choose(available)
    for line in lines:
        synthesize(cast[line["who"]], line["text"], line["tone"], OUT / f"{line['n']}.wav")
        print(line["n"], line["who"], line["text"][:50])
    print(f"\nГотово: {len(lines)} реплик. Перезагрузите игру в браузере.")

if __name__ == "__main__":
    main()
