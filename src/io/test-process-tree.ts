interface ProcessRow {
  pid: number;
  parent: number;
  group: number;
  zombie: boolean;
}

function processes(): ProcessRow[] | null {
  const { spawnSync } = process.getBuiltinModule('node:child_process');
  try {
    const result = spawnSync('ps', ['-ax', '-o', 'pid=', '-o', 'ppid=', '-o', 'pgid=', '-o', 'stat='], {
      env: { ...process.env, LC_ALL: 'C' }, encoding: 'utf8', timeout: 200, killSignal: 'SIGKILL',
    });
    if (result.error || result.status !== 0 || !result.stdout.trim()) return null;
    const rows: ProcessRow[] = [];
    for (const line of result.stdout.trim().split('\n')) {
      const row = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*$/.exec(line);
      if (!row) return null;
      rows.push({ pid: Number(row[1]), parent: Number(row[2]), group: Number(row[3]), zombie: row[4]?.startsWith('Z') === true });
    }
    return rows;
  } catch {
    return null;
  }
}

function send(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch {
    // The target may be gone or unsignalable; only the subsequent inspection proves exit.
  }
}

export function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid !== undefined && pid > 0) send(-pid, signal);
}

export function groupAbsent(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** Remember descendants we observe before signalling, even if they leave the group or are reparented. */
export function stopTimedOutTree(pid: number, signal: NodeJS.Signals = 'SIGTERM') {
  let known = new Set([pid]);
  const inspect = (): ProcessRow[] | null => {
    const rows = processes();
    if (rows === null) return null;
    const byParent = new Map<number, ProcessRow[]>();
    const tree = rows.filter((row) => row.group === pid || known.has(row.pid));
    const included = new Set(tree.map((row) => row.pid));
    for (const row of rows) {
      const siblings = byParent.get(row.parent);
      if (siblings) siblings.push(row);
      else byParent.set(row.parent, [row]);
    }
    for (const row of tree) {
      for (const child of byParent.get(row.pid) ?? []) {
        if (included.has(child.pid)) continue;
        included.add(child.pid);
        tree.push(child);
      }
    }
    known = included;
    return tree;
  };
  const terminate = (signal: NodeJS.Signals, tree: ProcessRow[] | null) => {
    signalGroup(pid, signal);
    for (const row of tree ?? []) {
      if (!row.zombie && row.group !== pid) send(row.pid, signal);
    }
  };

  const initial = inspect();
  terminate(signal, initial);
  return {
    allGone(): boolean {
      const tree = inspect();
      // A zombie has already exited but may retain its PID until another process reaps it.
      return initial !== null && tree !== null && tree.every((row) => row.zombie)
        && (tree.some((row) => row.group === pid) || groupAbsent(pid));
    },
    kill(): void { terminate('SIGKILL', inspect()); },
  };
}
