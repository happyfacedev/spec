#!/usr/bin/env python3
"""Print an ITF trace from `quint run --out-itf` as one line per step: what changed in the state.
usage: trace.py file.itf"""
import json, sys

def dec(v):
    if isinstance(v, dict):
        if '#map' in v: return {dec(k): dec(x) for k, x in v['#map']}
        if '#set' in v: return frozenset(dec(x) for x in v['#set'])
        if '#tup' in v: return tuple(dec(x) for x in v['#tup'])
        if '#bigint' in v: return int(v['#bigint'])
        return {k: dec(x) for k, x in v.items()}
    if isinstance(v, list): return [dec(x) for x in v]
    return v

def diff(a, b, path=''):
    out = []
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(set(a) | set(b), key=str):
            if k not in a: out.append(f'{path}{k}+={b[k]}')
            elif k not in b: out.append(f'{path}{k} removed')
            else: out += diff(a[k], b[k], f'{path}{k}.')
    elif isinstance(a, frozenset) and isinstance(b, frozenset):
        for x in sorted(b - a, key=str): out.append(f'{path[:-1]}+{x}')
    elif a != b:
        out.append(f'{path[:-1]}: {a} -> {b}')
    return out

d = json.load(open(sys.argv[1]))
states = [dec(s)['st'] for s in d['states']]
print('conflicts:', sorted(sorted(c) for c in states[0]['conf']))
for i in range(1, len(states)):
    ch = [c for c in diff(states[i-1], states[i]) if not c.startswith('seen') and not c.startswith('clock')]
    seen = [c for c in diff(states[i-1], states[i]) if c.startswith('seen')]
    print(f'{i:3}: ' + '; '.join(ch) + ('   [' + '; '.join(seen) + ']' if seen else ''))
