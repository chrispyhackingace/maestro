"""Rank the six axis/sign combinations against a known stroke count."""
import argparse
import csv
import statistics


def replay(rows, axis, sign):
    armed = False
    beats = []
    for row in rows:
        t = row[0]
        velocity = sign * row[axis+4]
        if velocity > .8:
            armed = True
        if armed and velocity < -.25:
            armed = False
            if not beats or t - beats[-1] >= 260:
                beats.append(t)
    return beats


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("csv")
    parser.add_argument("strokes", type=int)
    args = parser.parse_args()
    with open(args.csv, newline="") as source:
        reader = csv.reader(source)
        next(reader)
        rows = [list(map(float, row)) for row in reader]
    if not rows or any(len(r) != 7 for r in rows) or any(a[0]>=b[0] for a,b in zip(rows,rows[1:])):
        raise SystemExit("Need seven columns with increasing timestamps.")
    scores = []
    for axis in range(3):
        for sign in [1,-1]:
            beats = replay(rows, axis, sign)
            gaps = [b-a for a,b in zip(beats,beats[1:])]
            sd = statistics.pstdev(gaps) if len(gaps)>1 else float("inf")
            scores.append((abs(len(beats)-args.strokes), sd, axis, sign, beats))
    for error, sd, axis, sign, beats in sorted(scores):
        print("XYZ"[axis], "positive first" if sign>0 else "negative first",
              len(beats), "beats; interval SD", round(sd,1), "ms; first timestamps", beats[:4])
    print("Verify stroke direction by observation. Matching counts alone cannot establish beat timing.")
