# Bangla voice, offline (Piper). Reads one JSON request per line, answers one line.
import json, sys, wave, warnings
warnings.filterwarnings("ignore")
from piper import PiperVoice, SynthesisConfig
voice = PiperVoice.load(sys.argv[1])
print("ready", flush=True)
for line in sys.stdin:
    try:
        r = json.loads(line)
        with wave.open(r["out"], "wb") as w:
            voice.synthesize_wav(r["text"], w, syn_config=SynthesisConfig(speaker_id=r["speaker"], length_scale=r.get("slow", 1.0)))
        print("ok", flush=True)
    except Exception as e:
        print("error " + str(e).replace("\n", " "), flush=True)
