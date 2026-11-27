#!/usr/bin/env python3
"""
DecodeX CTF - Asset Generator
Generates static assets for the challenge:
1. replay.csv (decoy)
2. telemetry.csv (real timing signal with on-off keying)
3. flap.wav (spectrogram audio with static flag)
"""

import os
import sys
import argparse
import random
import wave
import numpy as np
from PIL import Image, ImageDraw, ImageFont

DEFAULT_FLAG = os.environ.get("FLAG", "DecodeX{fl4p_s1gn4l_pr0c3ss1ng_m4st3r}")
PHRASE = "it was always in the flap"
PREAMBLE_BITS = [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0] # 16 bits

def generate_replay_csv(out_path: str, num_rows: int = 220, seed: int = 1337):
    """
    Generates replay.csv (decoy):
    Columns: click_index,timestamp_ms
    Uniformly random gaps between 150 - 450 ms with no hidden message.
    """
    rng = random.Random(seed)
    current_time = 1200
    rows = ["click_index,timestamp_ms"]
    rows.append(f"0,{current_time}")

    for idx in range(1, num_rows):
        gap = rng.randint(150, 450)
        current_time += gap
        rows.append(f"{idx},{current_time}")

    with open(out_path, "w", encoding="utf-8") as f:
        f.write("\n".join(rows) + "\n")


def generate_telemetry_csv(out_path: str, phrase: str = PHRASE, seed: int = 42):
    """
    Generates telemetry.csv (real):
    Columns: sample,value
    ~60 leading noise samples.
    16-bit preamble: 1010101010101010.
    Phrase as 8-bit ASCII (MSB first).
    Each bit is 40 samples (1 -> mean 1.0, 0 -> mean 0.0, Gaussian sigma 0.3).
    """
    rng = np.random.default_rng(seed)

    # 1. Leading noise (~60 samples)
    leading_samples = 60
    noise_lead = rng.normal(0.0, 0.3, leading_samples)

    # 2. Convert phrase to 8-bit ASCII bits
    phrase_bits = []
    for ch in phrase:
        val = ord(ch)
        for b in range(7, -1, -1):
            phrase_bits.append((val >> b) & 1)

    all_bits = PREAMBLE_BITS + phrase_bits

    # 3. Generate 40 samples per bit with Gaussian noise sigma 0.3
    bit_samples = []
    for b in all_bits:
        mean_val = 1.0 if b == 1 else 0.0
        samples = rng.normal(mean_val, 0.3, 40)
        bit_samples.append(samples)

    full_signal = np.concatenate([noise_lead] + bit_samples)

    # 4. Write CSV: sample,value
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("sample,value\n")
        for idx, val in enumerate(full_signal):
            f.write(f"{idx},{val:.4f}\n")


def generate_flap_wav(out_path: str, flag: str = DEFAULT_FLAG):
    """
    Renders flag as bold white-on-black text with Pillow (~80px tall),
    flips vertically, maps rows to 2 - 10 kHz, maps each image column to ~0.03s,
    sums sinusoids weighted by pixel brightness (keeps phase continuous using absolute time),
    normalizes, adds light noise, writes 16-bit PCM at 44.1 kHz.
    Total length under ~20s, modest volume.
    """
    sample_rate = 44100
    col_duration = 0.03 # 30 ms per column
    samples_per_col = int(col_duration * sample_rate)
    H = 80

    # Determine canvas width based on text length
    # Typical flag length ~35-40 chars -> W ~ 350-450 px
    # At 0.03s per column, 450 cols = 13.5 seconds (< 20s!)
    char_width = 11
    W = max(180, len(flag) * char_width + 40)

    img = Image.new("L", (W, H), color=0)
    draw = ImageDraw.Draw(img)

    # Try common bold truetype fonts, fallback to default font
    font = None
    for font_name in ["arialbd.ttf", "arial.ttf", "consola.ttf", "courbd.ttf", "DejaVuSans-Bold.ttf"]:
        try:
            font = ImageFont.truetype(font_name, 22)
            break
        except Exception:
            pass

    if font is None:
        font = ImageFont.load_default()

    draw.text((15, 26), flag, fill=255, font=font)

    # Flip vertically so lowest row corresponds to 2 kHz
    arr = np.array(img, dtype=np.float32)[::-1, :]

    freqs = np.linspace(2000, 10000, H)
    total_samples = W * samples_per_col
    t_global = np.arange(total_samples, dtype=np.float32) / sample_rate
    audio = np.zeros(total_samples, dtype=np.float32)

    # Continuous phase sinusoid synthesis
    for col_idx in range(W):
        weights = arr[:, col_idx] / 255.0
        active = np.where(weights > 0.08)[0]
        if len(active) == 0:
            continue

        f_act = freqs[active][:, None]
        w_act = weights[active][:, None]

        col_start = col_idx * samples_per_col
        col_end = (col_idx + 1) * samples_per_col
        t_slice = t_global[col_start:col_end][None, :]

        col_signal = np.sum(w_act * np.sin(2.0 * np.pi * f_act * t_slice), axis=0)
        audio[col_start:col_end] = col_signal

    # Add light noise (amplitude ~0.015)
    rng = np.random.default_rng(2026)
    noise = rng.normal(0, 0.015, total_samples).astype(np.float32)

    combined = audio + noise

    # Normalize to modest volume (peak ~0.75)
    peak = np.abs(combined).max()
    if peak > 0:
        combined = (combined / peak) * 0.75

    pcm_data = (combined * 32767.0).astype(np.int16)

    with wave.open(out_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_data.tobytes())


def main():
    parser = argparse.ArgumentParser(description="Generate DecodeX CTF static assets")
    parser.add_argument("--outdir", default="assets_private", help="Output directory (outside public folder)")
    parser.add_argument("--flag", default=DEFAULT_FLAG, help="Static flag for flap.wav")
    args = parser.parse_args()

    os.makedirs(args.outdir, exist_ok=True)

    replay_path = os.path.join(args.outdir, "replay.csv")
    telemetry_path = os.path.join(args.outdir, "telemetry.csv")
    flap_path = os.path.join(args.outdir, "flap.wav")

    print(f"[*] Generating decoy replay.csv -> {replay_path}")
    generate_replay_csv(replay_path)

    print(f"[*] Generating real telemetry.csv -> {telemetry_path}")
    generate_telemetry_csv(telemetry_path)

    print(f"[*] Generating flap.wav (Flag: {args.flag}) -> {flap_path}")
    generate_flap_wav(flap_path, args.flag)

    print("[+] All assets generated successfully in:", args.outdir)


if __name__ == "__main__":
    main()
