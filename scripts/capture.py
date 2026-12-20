"""Save timestamped raw Maestro IMU samples, without overwriting existing files."""
import argparse
import csv
import math
import time
from pathlib import Path
import serial

parser = argparse.ArgumentParser()
parser.add_argument("port")
parser.add_argument("filename")
parser.add_argument("--seconds", type=float, default=20)
args = parser.parse_args()
folder = Path("calibration-data")
folder.mkdir(exist_ok=True)
with serial.Serial(args.port, 115200, timeout=.25) as device, (folder / args.filename).open("x", newline="") as out:
    time.sleep(2)
    device.reset_input_buffer()
    writer = csv.writer(out)
    writer.writerow("time_ms,ax,ay,az,gx,gy,gz".split(","))
    print("Recording now", flush=True)
    end = time.monotonic() + args.seconds
    count = 0
    while time.monotonic() < end:
        try:
            row = list(map(float, device.readline().strip().split(b",")))
        except ValueError:
            continue
        if len(row) == 7 and all(map(math.isfinite, row)):
            writer.writerow(row)
            count += 1
    print(count, "samples saved")
    if not count:
        raise SystemExit("No valid readings. Check firmware and port.")
