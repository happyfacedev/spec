#!/usr/bin/env python3
"""Replay turn races against a fresh bundle of the real CLI in disposable Git repositories."""

import json
import os
from pathlib import Path
import select
import shutil
import signal
import subprocess
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]

# Watch before checking the marker so a release just before subscription is also observed.
# Some volumes deliver no directory events, so a slow recheck backs the watcher up.
ON_FILE = r"""
const fs = require('node:fs');
const path = require('node:path');
function onFile(directory, ready, done) {
  const watcher = fs.watch(directory, check);
  const recheck = setInterval(check, 50);
  function check() {
    if (!ready()) return;
    clearInterval(recheck);
    watcher.close();
    done();
  }
  check();
}
"""

# These hooks pause at real filesystem calls and always execute the original operation.
PRELOAD = r"""
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { TURN_REPRO_DIR: dir, TURN_REPRO_RUN: label } = process.env;
const pauses = new Set((process.env.TURN_REPRO_PAUSES || '').split(','));
function pause(point) {
  if (!pauses.delete(point)) return;
  fs.writeFileSync(path.join(dir, label + '-' + point), '');
  const resume = path.join(dir, label + '-resume-' + point);
  const result = spawnSync(process.execPath, ['-e', process.env.TURN_REPRO_ON_FILE +
    'onFile(path.dirname(process.argv[1]), () => fs.existsSync(process.argv[1]), () => {});', resume],
  { timeout: 20000 });
  if (result.status !== 0) throw Error('barrier failed: ' + point, { cause: result.error });
}
let gateCollisions = 0;
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (path.basename(from).startsWith('.tmp-') && /^\d+$/.test(path.basename(to)) && path.basename(path.dirname(to)) === 'spec-test-runs') {
    pause('publish');
  }
  const movingGate = path.basename(from) === '.turn-gate' && path.basename(to).includes('-stale-');
  if (movingGate) pause('displace');
  let result;
  try {
    result = rename(from, to);
  } catch (error) {
    if (path.basename(to) === '.turn-gate' && ['EEXIST', 'ENOTEMPTY'].includes(error.code)) {
      ++gateCollisions;
      if (gateCollisions === 1 || gateCollisions === 2) {
        fs.writeFileSync(path.join(dir, label + '-collision-' + gateCollisions), '');
      }
    }
    throw error;
  }
  if (movingGate) pause('displaced');
  return result;
};
const mkdtemp = fs.mkdtempSync;
fs.mkdtempSync = (prefix, ...args) => {
  if (path.basename(prefix) === 'spec-tests-') pause('before-test');
  return mkdtemp(prefix, ...args);
};
"""

RUNNER = ON_FILE + r"""
const { TURN_REPRO_DIR: dir, TURN_REPRO_RUN: label } = process.env;
const active = path.join(dir, label + '-active');
if (process.env.TURN_REPRO_ESCAPE === 'yes') {
  const child = require('node:child_process').spawn(process.execPath, ['-e', `
    ${process.env.TURN_REPRO_ON_FILE}
    const active = path.join(process.env.TURN_REPRO_DIR, 'escaped-active');
    fs.writeFileSync(active, String(process.pid));
    onFile(path.dirname(active), () => fs.existsSync(path.join(path.dirname(active), 'release-all')),
      () => fs.unlinkSync(active));
  `], {detached: true, stdio: 'ignore'});
  child.unref();
}
fs.writeFileSync(active, String(process.pid));
onFile(dir, () => fs.existsSync(path.join(dir, 'release-all')) ||
  fs.existsSync(path.join(dir, label + '-release')), () => {
  fs.unlinkSync(active);
  fs.writeFileSync(process.argv[2], JSON.stringify({testResults: [{assertionResults: [
    {title: 'PRV-001/S1 Streams tokens', status: 'passed'}
  ]}]}));
});
"""


class Repository:
    def __init__(self, base, cli, env):
        self.base = base
        self.cli = cli
        self.env = env
        self.repo = base / "repo"
        self.turns = self.repo / ".git" / "spec-test-runs"
        self.children = {}
        shutil.copytree(ROOT / "fixtures" / "chat-mini", self.repo)
        config_file = self.repo / "spec" / "config.json"
        config = json.loads(config_file.read_text())
        config.update(testCommand='exec node runner.cjs "{report}" "{filter}"')
        config_file.write_text(json.dumps(config))
        (self.repo / "runner.cjs").write_text(RUNNER)
        ticket = self.repo / "tickets" / "TASK-103.md"
        ticket.write_text(ticket.read_text().replace("status: open", "status: done"))
        self.git("init", "-q", "-b", "main")
        self.git("config", "core.hooksPath", "/dev/null")
        self.git("config", "user.name", "Turn repro")
        self.git("config", "user.email", "repro@example.invalid")
        self.git("add", "-A")
        self.git("commit", "-qm", "fixture")
        (base / "barriers.cjs").write_text(PRELOAD)
        self.watcher = subprocess.Popen(
            ["node", "-e", "require('node:fs').watch(process.argv[1], () => process.stdout.write('.'));"
             "process.stdout.write('.'); process.stdin.resume()", str(base)],
            env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        )
        self.watcher.stdout.read(1)

    def git(self, *args):
        subprocess.run(["git", "-c", "core.hooksPath=/dev/null", *args], cwd=self.repo, env=self.env, check=True)

    def candidate(self):
        tree = self.base / "candidate"
        self.git("worktree", "add", "-qb", "ticket/TASK-103", str(tree))
        (tree / "candidate.md").write_text("candidate change\n")
        self.git("-C", str(tree), "add", "candidate.md")
        self.git("-C", str(tree), "commit", "-qm", "candidate")

    def start(self, label, *pauses, repo=None, escape=False, command=("test",)):
        target = self.repo if repo is None else repo
        env = dict(self.env, TURN_REPRO_DIR=str(self.base), TURN_REPRO_RUN=label, TURN_REPRO_PAUSES=",".join(pauses),
                   SPEC_TEST_RUN_POLL_INTERVAL_MS="10", SPEC_TEST_RUN_NOTICE_INTERVAL_MS="100",
                   TURN_REPRO_ESCAPE="yes" if escape else "no", TURN_REPRO_ON_FILE=ON_FILE)
        stderr = self.mark(label, "stderr")
        with stderr.open("w") as log:
            child = subprocess.Popen(
                ["node", "--require", str(self.base / "barriers.cjs"), str(self.cli),
                 "--root", str(target / "spec"), *command],
                cwd=target, env=env, stdout=subprocess.DEVNULL, stderr=log,
            )
        self.children[label] = child
        return child.pid

    def mark(self, label, event):
        return self.base / f"{label}-{event}"

    def wait(self, label, event):
        self.until(self.mark(label, event).exists, label, f"never reached {event}")

    def until(self, predicate, label, message):
        deadline = time.monotonic() + 10
        while not predicate():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise RuntimeError(f"{label} {message}\n{self.mark(label, 'stderr').read_text()}")
            # Wake on a folder event, or recheck after 50 ms on volumes that deliver none.
            readable, _, _ = select.select([self.watcher.stdout], [], [], min(remaining, 0.05))
            if readable and not os.read(self.watcher.stdout.fileno(), 4096):
                raise RuntimeError(f"{label} {message}: the folder watcher ended")

    def resume(self, label, event):
        self.mark(label, f"resume-{event}").touch()

    def waiting(self, label, text="waiting for a test run to finish"):
        self.until(lambda: text in self.mark(label, "stderr").read_text(), label, f"never reported {text!r}")

    def finish(self, label):
        self.mark(label, "release").touch()
        child = self.children[label]
        if child.wait(timeout=10) != 0:
            raise RuntimeError(self.mark(label, "stderr").read_text())

    def cleanup(self):
        (self.base / "release-all").touch()
        for barrier in list(self.base.iterdir()):
            label, _, event = barrier.name.partition("-")
            if event in {"publish", "displace", "displaced", "before-test"}:
                self.resume(label, event)
        for label, child in self.children.items():
            try:
                child.wait(timeout=2)
            except subprocess.TimeoutExpired:
                child.terminate()
                try:
                    child.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=2)
                marker = self.mark(label, "active")
                if marker.exists():
                    try:
                        os.kill(int(marker.read_text()), signal.SIGKILL)
                    except ProcessLookupError:
                        pass
        self.watcher.terminate()
        self.watcher.wait(timeout=2)
        self.watcher.stdout.close()
        self.watcher.stdin.close()


def removed_waiter(repo):
    repo.start("holder")
    repo.wait("holder", "active")
    first = repo.start("first", "before-test")
    repo.waiting("first")
    second = repo.start("second", "publish")
    repo.waiting("second")

    # Begin a recursive deletion, but let the holder finish and unlink its own entry before
    # the remover enumerates the folder. The first waiter publishes into the emptied folder.
    repo.finish("holder")
    repo.wait("first", "before-test")
    assert (repo.turns / str(first)).is_file()
    subprocess.run(["rm", "-rf", str(repo.turns)], check=True)
    assert not repo.turns.exists()
    repo.resume("first", "before-test")
    repo.wait("second", "publish")
    assert not repo.mark("first", "active").exists()
    repo.resume("second", "publish")
    repo.wait("second", "active")
    assert not (repo.turns / str(first)).exists()
    assert (repo.turns / str(second)).is_file()
    repo.finish("second")
    repo.wait("first", "active")
    assert (repo.turns / str(first)).is_file()
    print("T1 original trace is prevented by the pre-launch ownership check")
    repo.finish("first")


def stale_gate_reclaim(repo, merge=False):
    if merge:
        repo.candidate()
    gate = repo.turns / ".turn-gate"
    gate.mkdir(parents=True)
    with subprocess.Popen(["true"]) as stopped:
        stopped.wait()
        (gate / "owner").write_text(str(stopped.pid))

    first = repo.start("first", "displace", "publish")
    repo.wait("first", "displace")
    repo.start("reclaimer", "displace", "displaced")
    repo.wait("reclaimer", "displace")
    repo.resume("first", "displace")
    repo.wait("first", "publish")
    assert (gate / "owner").read_text() == str(first)
    repo.resume("reclaimer", "displace")
    repo.wait("reclaimer", "displaced")
    assert not gate.exists()
    if not merge:
        repo.start("third")
        repo.waiting("third", "waiting for a test turn")
        assert not repo.mark("third", "active").exists()
        repo.resume("reclaimer", "displaced")
        repo.resume("first", "publish")
        repo.wait("first", "active")
        repo.finish("first")
        print("T2 prevented (equal priority): ordered admission deferred the third run")
        return
    third = repo.start("third", "publish", command=("merge", "TASK-103"))
    repo.wait("third", "publish")
    assert (gate / "owner").read_text() == str(third)
    repo.resume("third", "publish")
    repo.wait("third", "active")
    # The first run publishes after its gate was moved away, finds its token gone and gives the turn back.
    repo.resume("first", "publish")
    repo.waiting("first", "waiting for a test")
    assert not (repo.turns / str(first)).exists()
    assert not repo.mark("first", "active").exists()
    assert (repo.turns / str(third)).is_file()
    print("T2 prevented (S14/S20): the run whose live gate was moved gives its turn back; one command and one record")
    repo.finish("third")
    repo.wait("first", "active")
    repo.finish("first")
    repo.resume("reclaimer", "displaced")
    repo.wait("reclaimer", "active")
    repo.finish("reclaimer")


def stale_gate_reclaim_with_merge(repo):
    stale_gate_reclaim(repo, merge=True)


def removal_during_publish(repo):
    # The folder exists before the run, as in PIP-009/S25. In a repository where it was never made, making it the
    # first time is the run's one restore for that attempt (PIP-009/R3), so a removal during that attempt falls back.
    repo.turns.mkdir(parents=True)
    pid = repo.start("waiter", "publish")
    repo.wait("waiter", "publish")
    assert any(repo.turns.glob(f".tmp-{pid}-*"))
    removed = repo.turns.with_suffix(".removed")
    repo.turns.rename(removed)
    shutil.rmtree(removed)
    repo.resume("waiter", "publish")
    repo.wait("waiter", "active")
    assert (repo.turns / str(pid)).is_file()
    assert "no turn can be kept" not in repo.mark("waiter", "stderr").read_text()
    print("T3 prevented: the folder removed between write and rename is made again, and the run takes its turn there")
    repo.finish("waiter")


def reused_gate_pid(repo):
    gate = repo.turns / ".turn-gate"
    gate.mkdir(parents=True)
    owner = gate / "owner"
    owner.write_text(str(os.getpid()))
    old = 946684800  # 2000-01-01. The gate is older than this machine's boot.
    os.utime(owner, (old, old))
    os.utime(gate, (old, old))
    repo.start("waiter")
    repo.wait("waiter", "active")
    assert not gate.exists()
    assert "waiting for a test run" not in repo.mark("waiter", "stderr").read_text()
    print("T4 prevented: a gate left before boot is taken over although its owner number names a live process")
    repo.finish("waiter")


def detached_descendant_on_interrupt(repo):
    repo.candidate()
    repo.start("holder", escape=True)
    repo.wait("holder", "active")
    repo.wait("escaped", "active")
    escaped = int(repo.mark("escaped", "active").read_text())
    repo.start("waiter", command=("merge", "TASK-103"))
    repo.waiting("waiter")
    holder = repo.children["holder"]
    holder.terminate()
    assert holder.wait(timeout=10) in (-signal.SIGTERM, 128 + signal.SIGTERM)
    repo.wait("waiter", "active")
    # A stopped process its new parent has not reaped yet is a zombie: it runs nothing.
    state = subprocess.run(["ps", "-o", "stat=", "-p", str(escaped)], capture_output=True, text=True).stdout.strip()
    assert state == "" or state.startswith("Z"), state
    print("T5 prevented: SIGTERM stops the detached test descendant before the turn is given back")
    repo.finish("waiter")


def changed_acquisition_replaces_own_record(repo):
    pid = repo.start("waiter", "before-test")
    repo.wait("waiter", "before-test")
    record = repo.turns / str(pid)
    acquisition = repo.turns / f"{pid}.acquisition"
    changed = str(uuid.uuid4())
    acquisition.write_text(changed)
    repo.resume("waiter", "before-test")
    # PROP-285 (PIP-039/S17): nobody removes the record; the run replaces it with its replacement turn.
    repo.wait("waiter", "active")
    assert f"(pid {pid})" not in repo.mark("waiter", "stderr").read_text()
    assert record.is_file() and acquisition.read_text() != changed
    print("Self-wait prevented (PIP-039/S17): the run replaces its own record and starts without waiting on itself")
    repo.finish("waiter")


def mixed_checkout_limits(repo):
    other = repo.base / "other"
    repo.git("worktree", "add", "-qb", "limit-two", str(other))
    path = other / "spec" / "config.json"
    config = json.loads(path.read_text())
    config["maxTestRuns"] = 2
    path.write_text(json.dumps(config))
    first = repo.start("first")
    repo.wait("first", "active")
    second = repo.start("second", repo=other)
    repo.wait("second", "active")
    assert repo.mark("first", "active").is_file()
    assert (repo.turns / str(first)).is_file() and (repo.turns / str(second)).is_file()
    print("T6 confirmed: the checkout limit of 2 admits a run while a holder from a checkout with limit 1 is active")
    repo.finish("first")
    repo.finish("second")


def main():
    git_local = subprocess.check_output(["git", "rev-parse", "--local-env-vars"], cwd=ROOT, text=True).split()
    ignored = set(git_local) | {
        "GIT_NAMESPACE", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM",
        "GIT_QUARANTINE_PATH", "NODE_OPTIONS", "SPEC_TEST_RUN_PARENT", "SPEC_TEST_RUN_TIMEOUT_MS",
    }
    env = {key: value for key, value in os.environ.items() if key not in ignored}
    with tempfile.TemporaryDirectory(prefix="spec-turn-repro-") as directory:
        base = Path(directory).resolve()
        cli = base / "spec.cjs"
        subprocess.run(
            [str(ROOT / "node_modules" / ".bin" / "esbuild"), "src/cli/main.ts", "--bundle",
             "--format=cjs", "--platform=node", "--log-level=error",
             '--define:__SPEC_VERSION__="0.1.0"', f"--outfile={cli}"],
            cwd=ROOT, env=env, check=True,
        )
        for scenario in (removed_waiter, stale_gate_reclaim, stale_gate_reclaim_with_merge,
                         removal_during_publish, reused_gate_pid, detached_descendant_on_interrupt,
                         changed_acquisition_replaces_own_record, mixed_checkout_limits):
            repo = Repository(base / scenario.__name__, cli, env)
            try:
                scenario(repo)
            finally:
                repo.cleanup()


if __name__ == "__main__":
    main()
