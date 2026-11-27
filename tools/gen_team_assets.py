#!/usr/bin/env python3
"""
DecodeX CTF - Deterministic Team Asset Generator
Generates replay.csv (timing signal) and flap.wav (spectrogram flag) for any team.
"""

import os
import sys
import argparse
import hashlib
import hmac
import random
import wave
import numpy as np
from PIL import Image, ImageDraw, ImageFont

DEFAULT_SECRET = os.environ.get("DECODEX_SECRET", "DECODEX_DEFAULT_SECRET_2026")
MESSAGE = "LISTEN TO THE FLAP"

def derive_team_seed(team_name: str, secret: str = DEFAULT_SECRET) -> dict:
    normalized = team_name.strip().lower()
    h = hmac.new(secret.encode("utf-8"), normalized.encode("utf-8"), hashlib.sha256)
    seed_bytes = h.digest()
    seed_hex = seed_bytes.hex()
    seed_int = int.from_bytes(seed_bytes[:8], "big")

    # Derived parameters
    expected_clicks = (int(seed_hex[0:4], 16) % 8) + 5    # 5 to 12 clicks
    ghost_score = (int(seed_hex[4:8], 16) % 6) + 10        # 10 to 15 pillars
    flag = f"DecodeX{{{seed_hex[8:24]}}}"                  # Unique 16-hex flag

    return {
        "team": normalized,
        "seed_hex": seed_hex,
        "seed_int": seed_int,
        "expected_clicks": expected_clicks,
        "ghost_score": ghost_score,
        "flag": flag,
        "message": MESSAGE
    }

def generate_replay_csv(seed_int: int, message: str = MESSAGE) -> str:
    """
    Generates replay.csv contents with timing on-off keying:
    Bit 0: ~200ms gap (nominal)
    Bit 1: ~400ms gap (nominal)
    Jitter: +/- 30ms
    Plus fake glitch clicks (<50ms) to require filtering.
    """
    rng = random.Random(seed_int)
    
    # Convert message to 8-bit ASCII bits
    bits = []
    for ch in message:
        b = ord(ch)
        for i in range(7, -1, -1):
            bits.append((b >> i) & 1)
            
    rows = ["click_index,timestamp_ms"]
    current_time = 1000 + rng.randint(50, 200) # Initial start delay
    click_index = 0
    
    rows.append(f"{click_index},{current_time}")
    
    for i, bit in enumerate(bits):
        click_index += 1
        nominal = 200 if bit == 0 else 400
        jitter = rng.randint(-30, 30)
        gap = nominal + jitter
        current_time += gap
        rows.append(f"{click_index},{current_time}")
        
        # Insert a deterministic glitch click every ~15-20 bits
        if (i + 1) % 16 == 0:
            click_index += 1
            glitch_gap = rng.randint(15, 45) # Clearly < 100ms
            current_time += glitch_gap
            rows.append(f"{click_index},{current_time}")
            
    return "\n".join(rows) + "\n"

def generate_flap_wav(flag: str, output_path: str):
    """
    Renders flag to high-contrast white-on-black image (80px tall),
    flips vertically, maps rows to 2 kHz - 10 kHz, columns to ~0.05s,
    sums sinusoids weighted by pixel brightness, mixes light noise,
    and writes 16-bit PCM at 44.1 kHz.
    """
    sample_rate = 44100
    col_duration = 0.05 # 50ms per column
    samples_per_col = int(col_duration * sample_rate)
    H = 80
    
    # Measure and draw image
    # Standard 16-hex flag format: DecodeX{0123456789abcdef} is 25 chars
    W = max(180, len(flag) * 9 + 40)
    img = Image.new("L", (W, H), color=0)
    draw = ImageDraw.Draw(img)
    
    # Try system fonts, fallback to default font
    font = None
    try:
        # Common Windows fonts
        for font_name in ["arialbd.ttf", "arial.ttf", "consola.ttf", "courbd.ttf"]:
            try:
                font = ImageFont.truetype(font_name, 20)
                break
            except Exception:
                pass
    except Exception:
        font = None
    if font is None:
        font = ImageFont.load_default()
        
    draw.text((15, 28), flag, fill=255, font=font)
    
    # Vertical flip so row 0 is bottom (lowest frequency 2kHz)
    arr = np.array(img, dtype=np.float32)[::-1, :]
    
    freqs = np.linspace(2000, 10000, H)
    t_col = np.arange(samples_per_col, dtype=np.float32) / sample_rate
    audio = np.zeros(W * samples_per_col, dtype=np.float32)
    
    for col_idx in range(W):
        weights = arr[:, col_idx] / 255.0
        active = np.where(weights > 0.08)[0]
        if len(active) == 0:
            continue
        f_act = freqs[active][:, None]
        w_act = weights[active][:, None]
        t_global = col_idx * col_duration + t_col[None, :]
        col_signal = np.sum(w_act * np.sin(2.0 * np.pi * f_act * t_global), axis=0)
        audio[col_idx * samples_per_col : (col_idx + 1) * samples_per_col] = col_signal
        
    # Light background noise & soft flap hum
    total_samples = len(audio)
    rng = np.random.default_rng(1337)
    noise = rng.normal(0, 0.015, total_samples).astype(np.float32)
    
    # Quiet flap thumps at 0.5s intervals
    t_full = np.arange(total_samples, dtype=np.float32) / sample_rate
    flap_carrier = np.sin(2.0 * np.pi * 320.0 * t_full) * np.exp(-((t_full % 0.6) / 0.08)) * 0.04
    
    combined = audio + noise + flap_carrier
    
    # Normalize to 90% peak amplitude
    peak = np.abs(combined).max()
    if peak > 0:
        combined = (combined / peak) * 0.90
        
    # Convert to 16-bit PCM
    pcm_data = (combined * 32767.0).astype(np.int16)
    
    with wave.open(output_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_data.tobytes())

def generate_assets_for_team(team_name: str, secret: str = DEFAULT_SECRET, out_dir: str = ".") -> dict:
    meta = derive_team_seed(team_name, secret)
    os.makedirs(out_dir, exist_ok=True)
    
    csv_path = os.path.join(out_dir, "replay.csv")
    csv_content = generate_replay_csv(meta["seed_int"], meta["message"])
    with open(csv_path, "w", encoding="utf-8") as f:
        f.write(csv_content)
        
    wav_path = os.path.join(out_dir, "flap.wav")
    generate_flap_wav(meta["flag"], wav_path)
    
    meta["csv_path"] = csv_path
    meta["wav_path"] = wav_path
    return meta

def main():
    parser = argparse.ArgumentParser(description="Generate DecodeX CTF assets for a team")
    parser.add_argument("--team", required=True, help="Team name")
    parser.add_argument("--secret", default=DEFAULT_SECRET, help="Server secret key")
    parser.add_argument("--outdir", default=".", help="Output directory")
    args = parser.parse_args()
    
    meta = generate_assets_for_team(args.team, args.secret, args.outdir)
    print(f"[+] Team: {meta['team']}")
    print(f"[+] Seed Hex: {meta['seed_hex']}")
    print(f"[+] Expected Clicks: {meta['expected_clicks']}")
    print(f"[+] Ghost Score: {meta['ghost_score']}")
    print(f"[+] Flag: {meta['flag']}")
    print(f"[+] Generated: {meta['csv_path']}")
    print(f"[+] Generated: {meta['wav_path']}")

if __name__ == "__main__":
    main()
