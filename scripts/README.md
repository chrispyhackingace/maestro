# Maestro calibration

Run these commands from the repository root. Python 3.11 is recommended.
On a fresh machine install the dependencies in a virtual environment:

    python -m venv .venv
    .venv\Scripts\Activate.ps1
    python -m pip install pyserial

## Live setup

Upload a podium photo (including HEIC), drag the labels into place and record each gesture. Save setup stores one layout in this browser. Load setup restores the photo, section choices and gestures; recalibrate if the camera moves. Clearing site data removes the saved copy.

## USB wrist calibration

Flash firmware/maestro_wrist first. Close Serial Monitor and disconnect Web Serial in Maestro so Python can open the port.

    python -m serial.tools.list_ports
    python scripts/capture.py COM4 steady.csv --seconds 20
    python scripts/calibrate.py calibration-data/steady.csv 24

Replace COM4 with your device. Once recording starts, perform 24 evenly spaced strokes at 90 BPM, then hold still. Replace 24 with the number actually performed. Files are created exclusively: use a new name each time.

Compare the count and interval standard deviation for each gyro axis and sign. Infinite SD means too few intervals. Check which direction corresponds to your downstroke: the opposite sign may detect the return stroke just as consistently. Set the axis and direction manually in Setup. Repeat with a separate recording and check for false triggers at rest. These scripts mirror the current detector thresholds, not an independent timing reference.

## Report

CV = population standard deviation of positive inter-beat intervals divided by mean interval, in percent. Intensity SD uses normalized wrist energy sampled at beat detection. Beat log times are browser receipt times relative to session start, not device timestamps. The cue timeline records changes in stable targets independently of the beat log. Starting a new session replaces the report.
