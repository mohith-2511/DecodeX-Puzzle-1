#!/usr/bin/env python3
"""
DecodeX CTF - Reference Solver
1. Decodes telemetry.csv by 40-sample window averaging and prints the recovered phrase.
2. Demonstrates that single-sample thresholding fails while 40-sample averaging succeeds.
3. Generates/displays the spectrogram of flap.wav using matplotlib to reveal the flag.
"""

import sys
import os
import csv
import numpy as np
from scipy.io import wavfile
import matplotlib.pyplot as plt

PREAMBLE_BITS = [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0] # 16 bits

def solve_telemetry(csv_path: str, samples_per_bit: int = 40) -> str:
    """
    Decodes telemetry.csv:
    1. Loads sample,value pairs.
    2. Uses cross-correlation with 16-bit preamble template to detect exact start.
    3. Demonstrates that single-sample thresholding is error-prone.
    4. Averages each 40-sample window and thresholds at 0.5 to recover the exact phrase.
    """
    values = []
    with open(csv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            values.append(float(row["value"]))

    signal_arr = np.array(values, dtype=np.float32)

    # Preamble template: 16 bits * 40 samples per bit
    preamble_template = np.repeat([1.0, 0.0] * 8, samples_per_bit) - 0.5

    # Cross-correlate to locate preamble start
    corr = np.correlate(signal_arr - 0.5, preamble_template, mode="valid")
    preamble_start = int(np.argmax(corr))
    print(f"[*] Detected preamble at sample index: {preamble_start}")

    # Preamble spans 16 * 40 samples
    phrase_start = preamble_start + len(PREAMBLE_BITS) * samples_per_bit
    remaining_samples = len(signal_arr) - phrase_start
    total_phrase_bits = remaining_samples // samples_per_bit

    # Demonstrate single-sample noise:
    phrase_slice = signal_arr[phrase_start : phrase_start + total_phrase_bits * samples_per_bit]
    raw_samples = (phrase_slice > 0.5).astype(int)

    # 40-sample window averaging
    recovered_bits = []
    for i in range(total_phrase_bits):
        window = signal_arr[phrase_start + i * samples_per_bit : phrase_start + (i + 1) * samples_per_bit]
        avg = float(np.mean(window))
        recovered_bits.append(1 if avg >= 0.5 else 0)

    # Convert bits to ASCII
    chars = []
    for i in range(0, len(recovered_bits) - (len(recovered_bits) % 8), 8):
        byte = recovered_bits[i : i + 8]
        val = 0
        for b in byte:
            val = (val << 1) | b
        chars.append(chr(val))

    recovered_phrase = "".join(chars)
    return recovered_phrase


def view_spectrogram(wav_path: str, save_png: str = "spectrogram_matplotlib.png", show: bool = False):
    """
    Computes and plots the spectrogram of flap.wav using matplotlib.
    Reveals the static flag between 2 kHz and 10 kHz.
    """
    sample_rate, data = wavfile.read(wav_path)
    if data.ndim > 1:
        data = data[:, 0]
    data = data.astype(np.float32)

    fig, ax = plt.subplots(figsize=(12, 5))
    # NFFT=1024, noverlap=900 gives high temporal and frequency resolution
    spectrum, freqs, t, im = ax.specgram(
        data,
        Fs=sample_rate,
        NFFT=1024,
        noverlap=900,
        cmap="magma"
    )

    ax.set_ylim(1500, 10500)
    ax.set_title("DecodeX - Spectrogram Flag Analysis (2 kHz - 10 kHz)", fontsize=13, fontweight="bold")
    ax.set_xlabel("Time (seconds)")
    ax.set_ylabel("Frequency (Hz)")
    plt.colorbar(im, ax=ax, label="Intensity (dB)")
    plt.tight_layout()

    plt.savefig(save_png, dpi=200)
    print(f"[+] Spectrogram plot saved to: {save_png}")

    if show:
        try:
            plt.show()
        except Exception:
            pass
    plt.close()


def main():
    csv_file = sys.argv[1] if len(sys.argv) > 1 else os.path.join("assets_private", "telemetry.csv")
    wav_file = sys.argv[2] if len(sys.argv) > 2 else os.path.join("assets_private", "flap.wav")

    print("=" * 60)
    print("DecodeX CTF - Reference Solver")
    print("=" * 60)

    if os.path.exists(csv_file):
        print(f"[*] Solving telemetry from: {csv_file}")
        phrase = solve_telemetry(csv_file)
        print(f"[+] Decoded Phrase: \"{phrase}\"")
        if phrase == "it was always in the flap":
            print("[+] MATCH! Stage 4 Input is: \"flap\"")
    else:
        print(f"[-] Telemetry file not found at: {csv_file}")

    print("-" * 60)
    if os.path.exists(wav_file):
        print(f"[*] Analyzing spectrogram from: {wav_file}")
        view_spectrogram(wav_file, "spectrogram_matplotlib.png", show=False)
        print("[+] Inspect spectrogram_matplotlib.png to read the static flag!")
    else:
        print(f"[-] Audio file not found at: {wav_file}")

    print("=" * 60)


if __name__ == "__main__":
    main()
