#!/usr/bin/env python3
"""Summarize benchmark replays: the pre-registered outcome per arm, plus a per-finding view.

Pre-registered (README): CAUGHT = findings on pre-fix, clean pass on the fix, same case set.
Per-finding view (added after the run, reported separately): a finding name that appears on the
pre-fix side and not on the fix side, with both sides running the same cases, is a
"discriminating finding": the checks detected something the fix changed."""
import json, os, tempfile, re, collections
from pathlib import Path

C = Path(os.environ.get('SPEC_BENCH_DIR', Path(tempfile.gettempdir()) / 'spec-bench')) / 'coord'
mapping = {m['n']: m for m in json.load(open(C / 'mapping.json'))}
LINE = re.compile(r'^BENCH_(CASE|FINDING) ([A-Za-z0-9][A-Za-z0-9._-]*)$')

def sides(text):
    out = {}
    cur = None
    for line in text.splitlines():
        m = re.match(r'^--- (pre|fix) ---$', line)
        if m:
            cur = m[1]; out[cur] = {'cases': set(), 'findings': set(), 'state': None}; continue
        s = re.match(r'^(pre|fix) exit=(\S+) outcome=(\S+) cases=(\d+)', line)
        if s:
            out[s[1]]['state'] = s[3]; out[s[1]]['exit'] = s[2]; cur = None; continue
        if cur:
            mm = LINE.match(line.strip())
            if mm: out[cur]['cases' if mm[1] == 'CASE' else 'findings'].add(mm[2])
    return out

rows = []
for n, m in sorted(mapping.items()):
    p = C / 'logs' / f'{n}.log'
    if not p.exists():
        rows.append({'n': n, 'case': m['case'], 'arm': m['arm'], 'official': 'NOT RUN'}); continue
    text = p.read_text(errors='replace')
    off = re.search(r'^(CAUGHT|MISSED|INVALID)\b(.*)$', text, re.M)
    sz = re.search(r'checks_lines=(\d+) covered_lines=(\d+) within_half=(\w+)', text)
    s = sides(text)
    pre, fix = s.get('pre'), s.get('fix')
    disc = sorted((pre['findings'] - fix['findings'])) if pre and fix and pre['state'] and fix['state'] and pre['cases'] == fix['cases'] else []
    persist = sorted(pre['findings'] & fix['findings']) if pre and fix else []
    rows.append({
        'n': n, 'case': m['case'], 'arm': m['arm'],
        'official': off[1] if off else 'ERROR',
        'reason': (off[2].strip() if off else text.strip().splitlines()[-1] if text.strip() else '')[:160],
        'pre_state': pre and pre['state'], 'fix_state': fix and fix['state'],
        'pre_findings': sorted(pre['findings']) if pre else [], 'fix_findings': sorted(fix['findings']) if fix else [],
        'discriminating': disc, 'persisting': persist,
        'checks_lines': int(sz[1]) if sz else None, 'covered_lines': int(sz[2]) if sz else None,
    })

json.dump(rows, open(C / 'results.json', 'w'), indent=1)
by = collections.defaultdict(dict)
for r in rows: by[r['case']][r['arm']] = r
print(f"{'case':16} {'M official':10} {'P official':10} {'M discriminating':40} {'P discriminating':40}")
tot = collections.Counter()
for case, arms in sorted(by.items()):
    M, P = arms.get('M', {}), arms.get('P', {})
    for a, r in (('M', M), ('P', P)):
        tot[(a, 'official', r.get('official'))] += 1
        if r.get('discriminating'): tot[(a, 'disc')] += 1
    print(f"{case:16} {M.get('official','-'):10} {P.get('official','-'):10} {','.join(M.get('discriminating',[]))[:40]:40} {','.join(P.get('discriminating',[]))[:40]:40}")
print()
for a in 'MP':
    print(a, 'official:', {k[2]: v for k, v in tot.items() if k[0] == a and k[1] == 'official'},
          '| cases with a discriminating finding:', tot[(a, 'disc')])
for a in 'MP':
    ls = [r for r in rows if r['arm'] == a and r.get('checks_lines') is not None]
    cl = sum(r['checks_lines'] for r in ls); cov = sum(r['covered_lines'] for r in ls)
    print(a, f'size: checks {cl} lines vs covered {cov} lines -> within half: {2*cl <= cov}')
