"""How many meetings the media server carries on the production machine's two cores.

LiveKit runs on CPUs 0-1 (production: 2 arm64 cores), the simulated people (LiveKit's own `lk perf load-test`: simulcast 720p
cameras and microphones) on CPUs 2-3. Each ladder grows until the server or the picture gives in. A step holds when every
subscriber gets every track, packet loss is under 1 % and the server stays under 85 % of its two cores.
When the generator's own cores are full the step says so: the limit found is then the generator's, not the server's.

    LIVEKIT_API_KEY=.. LIVEKIT_API_SECRET=.. python3 media.py --lk ./lk --url ws://IP:7880 --container livekit
"""
import argparse
import os
import re
import subprocess
import threading
import time

SECONDS = 20
MAX_CPU = 170.0  # of 200 %
MAX_LOSS = 1.0

# name, rooms, people who send camera and microphone (per room), people who watch (per room), layout of the watchers
LADDERS = {
    "Meetings of 6, everybody on camera": [(r, 6, 6, "3x3") for r in (2, 5, 8, 12, 16, 20)],
    "One large meeting, 6 on camera, the rest watch": [(1, 6, n, "speaker") for n in (50, 100, 150, 200, 280)],
    "Meetings of 2 (one to one)": [(r, 2, 2, "speaker") for r in (10, 25, 50, 80)],
}


def cpu_times(cpus):
    """Busy and total jiffies of the given CPUs."""
    busy = total = 0
    with open("/proc/stat") as f:
        for line in f:
            p = line.split()
            if p[0] in cpus:
                v = list(map(int, p[1:9]))
                total += sum(v)
                busy += sum(v) - v[3] - v[4]
    return busy, total


def container_load(container):
    out = subprocess.run(["docker", "stats", "--no-stream", "--format", "{{.CPUPerc}}|{{.MemUsage}}", container], capture_output=True, text=True).stdout
    m = re.match(r"([\d.]+)%\|([\d.]+)([KMG]iB)", out)
    if not m:
        return 0.0, 0.0
    return float(m[1]), float(m[2]) * {"KiB": 1 / 1024, "MiB": 1, "GiB": 1024}[m[3]]


def loss_of(cell):
    m = re.search(r"\(([\d.]+)%\)", cell)
    return float(m[1]) if m else 0.0


def mbps(cell):
    m = re.search(r"([\d.]+)\s*([kKmMgG]?)bps", cell)
    return float(m[1]) * {"": 1e-6, "k": 1e-3, "m": 1, "g": 1e3}[m[2].lower()] if m else 0.0


def step(a, rooms, pubs, subs, layout):
    env = {**os.environ, "LIVEKIT_URL": a.url, "LIVEKIT_LEGACY_AUTH": "1", "LK_NO_SKILLS_PROMPT": "1"}  # API keys, no cloud sign-in
    names = [f"load-{int(time.time())}-{i}" for i in range(rooms)]
    for n in names:  # the server does not create rooms by itself (auto_create: false), like production
        c = subprocess.run([a.lk, "room", "create", "--empty-timeout", "60", n], env=env, capture_output=True, text=True)
        if c.returncode:
            raise SystemExit(f"room create: {c.stdout}{c.stderr}")
    outs = {}

    def tester(name):
        r = subprocess.run(
            ["taskset", "-c", "2,3", a.lk, "perf", "load-test", "--room", name, "--video-publishers", str(pubs), "--audio-publishers", str(pubs), "--subscribers", str(subs),
             "--layout", layout, "--video-codec", "vp8", "--num-per-second", "10", "--duration", f"{SECONDS + 5}s"],
            env=env, capture_output=True, text=True, timeout=240)
        outs[name] = r.stdout + r.stderr

    threads = [threading.Thread(target=tester, args=(n,)) for n in names]
    for t in threads:
        t.start()
    time.sleep((pubs + subs) / 10 + 6)  # everybody has joined
    sfu, mem = [], []
    b0, t0 = cpu_times({"cpu2", "cpu3"})
    end = time.time() + SECONDS - 6
    while time.time() < end:
        c, m = container_load(a.container)
        sfu.append(c)
        mem.append(m)
    b1, t1 = cpu_times({"cpu2", "cpu3"})
    for t in threads:
        t.join()
    got = want = errors = 0
    loss, rate = [], 0.0
    for n in names:
        total = next((l for l in outs[n].splitlines() if re.search(r"\bTotal\b.*\d+/\d+", l)), None)
        want += subs * pubs * 2
        if not total:
            errors += 1
            print(outs[n][-1500:])
            continue
        cells = [c.strip() for c in re.split(r"[│|]", total) if c.strip()]
        g = re.match(r"(\d+)/(\d+)", cells[1])
        got += int(g[1])
        rate += mbps(cells[2].split("(")[0])
        loss.append(loss_of(cells[3]))
    for n in names:
        subprocess.run([a.lk, "room", "delete", n], env=env, capture_output=True)
    r = {"people": rooms * (pubs + subs), "sfu": sum(sfu) / max(1, len(sfu)), "sfu_max": max(sfu or [0]), "mem": max(mem or [0]), "gen": 100 * (b1 - b0) / max(1, t1 - t0),
         "got": got, "want": want, "loss": max(loss or [100.0]), "mbps": rate, "errors": errors}
    r["ok"] = got >= want and errors == 0 and r["loss"] < MAX_LOSS and r["sfu"] < MAX_CPU
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lk", required=True)
    ap.add_argument("--url", required=True)
    ap.add_argument("--container", required=True)
    ap.add_argument("--ladder", type=int, required=True)
    a = ap.parse_args()
    title, steps = list(LADDERS.items())[a.ladder]
    lines = [f"### {title}", "", "| meetings | on camera | watching (each meeting) | server CPU of 200 % (avg / max) | memory | sent | tracks | loss | generator CPU | holds |", "|--:|--:|--:|--:|--:|--:|--:|--:|--:|:-:|"]
    held = 0
    for rooms, pubs, subs, layout in steps:
        r = step(a, rooms, pubs, subs, layout)
        lines.append(f"| {rooms} | {pubs} | {subs} | {r['sfu']:.0f} / {r['sfu_max']:.0f} | {r['mem']:.0f} MB | {r['mbps']:.0f} Mbit/s | {r['got']}/{r['want']} | {r['loss']:.2f} % | {r['gen']:.0f} % | {'yes' if r['ok'] else 'no'}{' (generator full)' if r['gen'] > 92 else ''} |")
        print(lines[-1], flush=True)
        held += r["ok"]
        if not r["ok"]:
            break
        time.sleep(3)
    text = "\n".join(lines) + "\n\n"
    print(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
            f.write(text)
    raise SystemExit(0 if held else 1)  # not even the smallest step: the test itself is broken


main()
