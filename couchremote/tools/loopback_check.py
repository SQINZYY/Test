"""Gegenprobe für die CI: hört eine unabhängige Loopback-Implementierung (Python "soundcard"),
was auf dem Standard-Ausgabegerät gespielt wird? Aufruf: python loopback_check.py <CouchRemote-PC.exe> <wav>"""
import subprocess
import sys
import threading
import time

import numpy as np
import soundcard as sc

exe, wav = sys.argv[1], sys.argv[2]
spk = sc.default_speaker()
print("Standard-Lautsprecher:", spk.name, "| Kanäle:", spk.channels)
mic = sc.get_microphone(id=str(spk.name), include_loopback=True)


def listen(seconds):
    with mic.recorder(samplerate=48000) as rec:
        d = rec.record(numframes=int(48000 * seconds))
    return float(np.abs(d).max()) if d.size else -1.0


print("ohne Wiedergabe: Spitze %.4f" % listen(1))

tone = 0.2 * np.sin(2 * np.pi * 440 * np.arange(48000 * 4) / 48000)
t = threading.Thread(target=lambda: spk.play(tone, samplerate=48000))
t.start()
time.sleep(0.5)
print("soundcard spielt 440 Hz: Spitze %.4f" % listen(2))
t.join()

p = subprocess.Popen([exe, "--play", wav, "--seconds", "5"])
time.sleep(1.5)
peak = listen(2)
print("CouchRemote --play spielt Musik: Spitze %.4f" % peak)
p.wait()
print("REF_PEAK=%.4f" % peak)
