#!/usr/bin/env python3
"""Replay one benchmark arm (pre-fix and fix) with the kit's runner and keep the full log.
usage: score.py <n> [<n> ...]"""
import json, subprocess, sys, time
from pathlib import Path

C = Path('/private/tmp/claude-501/spec-bench/coord')
KIT = Path('/Users/alexpavelm/dev/happyface/spec.worktrees/model-check')
mapping = {m['n']: m for m in json.load(open(C / 'mapping.json'))}
(C / 'logs').mkdir(exist_ok=True)
for n in map(int, sys.argv[1:]):
    m = mapping[n]
    checks = f'/private/tmp/claude-501/spec-bench/author-{n:03d}/bench-checks'
    start = time.time()
    with open(C / 'logs' / f'{n}.log', 'w') as log:
        code = subprocess.call(['python3', 'models/bench/bench.py', 'run', m['case'], m['arm'], checks],
                               cwd=KIT, stdout=log, stderr=subprocess.STDOUT)
        log.write(f'\nRUNNER exit={code} seconds={int(time.time() - start)}\n')
