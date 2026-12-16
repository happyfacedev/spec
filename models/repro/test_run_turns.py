#!/usr/bin/env python3
"""Replay turn races against a fresh bundle of the real CLI in disposable Git repositories."""

import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]

# These hooks pause at real filesystem calls and always execute the original operation.
# Pauses and child test completion use file barriers so the order does not depend on sleeps.
PRELOAD = r"""
const fs = require('node:fs');
const path = require('node:path');
const { TURN_REPRO_DIR: dir, TURN_REPRO_RUN: label } = process.env;
const pauses = new Set((process.env.TURN_REPRO_PAUSES || '').split(','));
const sleep = new Int32Array(new SharedArrayBuffer(4));
function pause(point) {
  if (!pauses.delete(point)) return;
  fs.writeFileSync(path.join(dir, label + '-' + point), '');
  const resume = path.join(dir, label + '-resume-' + point);
  const deadline = Date.now() + 12000;
  while (!fs.existsSync(resume)) {
    if (Date.now() >= deadline) throw Error('barrier timed out: ' + point);
    Atomics.wait(sleep, 0, 0, 10);
  }
}
let gateCollisions = 0;
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (path.basename(from).startsWith('.tmp-') && path.basename(path.dirname(to)) === 'spec-test-runs') {
    pause('publish');
  }
  const movingGate = path.basename(from) === '.turn-gate' && path.basename(to).includes('-stale-');
  if (movingGate) pause('displace');
  let result;
  try {
    result = rename(from, to);
  } catch (error) {
    if (path.basename(to) === '.turn-gate' && ['EEXIST', 'ENOTEMPTY'].includes(error.code)) {
      if (++gateCollisions === 2) fs.writeFileSync(path.join(dir, label + '-collided-twice'), '');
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

RUNNER = r"""
const fs = require('node:fs');
const path = require('node:path');
const { TURN_REPRO_DIR: dir, TURN_REPRO_RUN: label } = process.env;
const active = path.join(dir, label + '-active');
if (process.env.TURN_REPRO_ESCAPE === 'yes') {
  const child = require('node:child_process').spawn(process.execPath, ['-e', `
    const fs = require('node:fs');
    const path = require('node:path');
    const active = path.join(process.env.TURN_REPRO_DIR, 'escaped-active');
    fs.writeFileSync(active, String(process.pid));
    setInterval(() => {
      if (fs.existsSync(path.join(process.env.TURN_REPRO_DIR, 'release-all'))) {
        fs.unlinkSync(active);
        process.exit(0);
      }
    }, 10);
  `], {detached: true, stdio: 'ignore'});
  child.unref();
}
fs.writeFileSync(active, String(process.pid));
const poll = setInterval(() => {
  if (!fs.existsSync(path.join(dir, 'release-all')) &&
      !fs.existsSync(path.join(dir, label + '-release'))) return;
  clearInterval(poll);
  fs.unlinkSync(active);
  fs.writeFileSync(process.argv[2], JSON.stringify({testResults: [{assertionResults: [
    {title: 'PRV-001/S1 Streams tokens', status: 'passed'}
  ]}]}));
}, 10);
"""


def until(predicate, message, seconds=10):
    deadline = time.monotonic() + seconds
    while not predicate():
        if time.monotonic() >= deadline:
            raise RuntimeError(message)
        time.sleep(0.01)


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
        config.update(maxTestRuns=1, testCommand='exec node runner.cjs "{report}"')
        config_file.write_text(json.dumps(config))
        (self.repo / "runner.cjs").write_text(RUNNER)
        self.git("init", "-q", "-b", "main")
        self.git("add", "-A")
        self.git("-c", "user.name=Turn repro", "-c", "user.email=repro@example.invalid", "commit", "-qm", "fixture")
        (base / "barriers.cjs").write_text(PRELOAD)

    def git(self, *args):
        subprocess.run(["git", "-c", "core.hooksPath=/dev/null", *args], cwd=self.repo, env=self.env, check=True)

    def start(self, label, *pauses, repo=None, escape=False):
        target = self.repo if repo is None else repo
        env = dict(self.env, TURN_REPRO_DIR=str(self.base), TURN_REPRO_RUN=label, TURN_REPRO_PAUSES=",".join(pauses),
                   SPEC_TEST_RUN_POLL_INTERVAL_MS="10", SPEC_TEST_RUN_NOTICE_INTERVAL_MS="100",
                   TURN_REPRO_ESCAPE="yes" if escape else "no")
        stderr = self.mark(label, "stderr")
        with stderr.open("w") as log:
            child = subprocess.Popen(
                ["node", "--require", str(self.base / "barriers.cjs"), str(self.cli), "--root", str(target / "spec"), "test"],
                cwd=target, env=env, stdout=subprocess.DEVNULL, stderr=log,
            )
        self.children[label] = child
        return child.pid

    def mark(self, label, event):
        return self.base / f"{label}-{event}"

    def wait(self, label, event):
        until(self.mark(label, event).exists, f"{label} never reached {event}")

    def resume(self, label, event):
        self.mark(label, f"resume-{event}").touch()

    def waiting(self, label):
        until(lambda: "waiting for a test run to finish" in self.mark(label, "stderr").read_text(),
              f"{label} never waited for a live record")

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
    repo.wait("first", "active")
    repo.wait("second", "publish")
    repo.resume("second", "publish")
    repo.wait("second", "active")
    assert repo.mark("first", "active").is_file()
    assert not (repo.turns / str(first)).exists()
    assert (repo.turns / str(second)).is_file()
    print("T1 reproduced: maxTestRuns=1, two live test commands after rm -rf, one live record")
    repo.finish("first")
    repo.finish("second")


def stale_gate_reclaim(repo):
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
    third = repo.start("third", "publish")
    repo.wait("third", "publish")
    assert (gate / "owner").read_text() == str(third)
    repo.resume("reclaimer", "displaced")
    repo.resume("third", "publish")
    repo.wait("third", "active")
    repo.resume("first", "publish")
    repo.wait("first", "active")
    assert repo.mark("third", "active").is_file()
    assert (repo.turns / str(first)).is_file()
    assert (repo.turns / str(third)).is_file()
    print("T2 reproduced: maxTestRuns=1, two live test commands and two live records after stale-gate takeover")
    repo.finish("first")
    repo.finish("third")
    repo.wait("reclaimer", "active")
    repo.finish("reclaimer")


def removal_during_publish(repo):
    pid = repo.start("waiter", "publish")
    repo.wait("waiter", "publish")
    assert (repo.turns / f".tmp-{pid}").is_file()
    subprocess.run(["rm", "-rf", str(repo.turns)], check=True)
    repo.resume("waiter", "publish")
    repo.wait("waiter", "active")
    assert not repo.turns.exists()
    assert "no turn can be kept" in repo.mark("waiter", "stderr").read_text()
    print("T3 reproduced: removal between write and rename starts the command without restoring the folder")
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
    repo.wait("waiter", "collided-twice")
    assert not repo.mark("waiter", "active").exists()
    assert repo.children["waiter"].poll() is None
    assert "waiting for a test run" not in repo.mark("waiter", "stderr").read_text()
    shutil.rmtree(gate)
    repo.wait("waiter", "active")
    print("T4 reproduced: a pre-boot gate naming a live unrelated PID blocks silently until its removal")
    repo.finish("waiter")


def detached_descendant_on_interrupt(repo):
    repo.start("holder", escape=True)
    repo.wait("holder", "active")
    repo.wait("escaped", "active")
    repo.start("waiter")
    repo.waiting("waiter")
    holder = repo.children["holder"]
    holder.terminate()
    assert holder.wait(timeout=10) in (-signal.SIGTERM, 128 + signal.SIGTERM)
    repo.wait("waiter", "active")
    escaped = int(repo.mark("escaped", "active").read_text())
    os.kill(escaped, 0)
    print("T5 reproduced: SIGTERM releases the turn while a detached test descendant is still alive")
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
        for scenario in (removed_waiter, stale_gate_reclaim, removal_during_publish, reused_gate_pid,
                         detached_descendant_on_interrupt, mixed_checkout_limits):
            repo = Repository(base / scenario.__name__, cli, env)
            try:
                scenario(repo)
            finally:
                repo.cleanup()


if __name__ == "__main__":
    main()
