"""Coordinator commands for preparing and replaying blind benchmark arms."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile

from git_environment import git_environment


BENCH = Path(__file__).resolve().parent
SCRATCH = Path(os.environ.get("SPEC_BENCH_DIR", Path(tempfile.gettempdir()) / "spec-bench"))
CHECK_TIMEOUT = 120
CASE_LINE = re.compile(r"BENCH_(CASE|FINDING) ([A-Za-z0-9][A-Za-z0-9_.-]*)")
INSTALL = ["npm", "ci", "--prefer-offline", "--no-audit", "--no-fund"]
SOURCE_DIRS = {"spec", "src", "roles", "templates", "scripts"}
TOOL_FILES = {"package.json", "package-lock.json", "tsconfig.json"}
AUTHOR_TOOLS = ("fast-check", "pure-rand", "@informalsystems/quint")


def git(*args, cwd=BENCH):
    return subprocess.check_output(["git", "-C", str(cwd), *args], env=git_environment(), text=True).strip()


@contextmanager
def historical_tree(repository, destination, revision):
    git("worktree", "add", "--detach", str(destination), revision, cwd=repository)
    try:
        yield destination
    finally:
        git("worktree", "remove", "--force", str(destination), cwd=repository)


def shell(command, cwd, env, log, timeout):
    with log.open("w") as stream:
        process = subprocess.Popen(
            command, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
            stdout=stream, stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            return process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            return 124
        finally:
            # Also clean up children left behind by a completed shell.
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait()


def install(cwd, env, log):
    status = shell(INSTALL, cwd, env, log, 300)
    if status != 0:
        tail = "\n".join(log.read_text(errors="replace").splitlines()[-12:])
        raise RuntimeError(f"npm ci exited {status} in {cwd.name}\n{tail}")


def install_tools(job, env):
    tools = job / "tools"
    tools.mkdir()
    for name in ("package.json", "package-lock.json"):
        shutil.copyfile(BENCH / name, tools / name)
    install(tools, env, job / "tools-install.log")
    return tools / "node_modules"


def author_tools(tree, dependencies, *, portable=False):
    """Make the pinned optional packages resolve from an arm's own imports."""
    if portable:
        # Keep the optional dependency tree self-contained for transfer to the author.
        destination = tree / ".bench-tools" / "node_modules"
        shutil.copytree(dependencies, destination, symlinks=True)
        dependencies = destination
    for name in AUTHOR_TOOLS:
        src = dependencies / name
        dst = tree / "node_modules" / name
        dst.parent.mkdir(exist_ok=True)
        if dst.exists():
            raise RuntimeError(f"Historical dependencies already supply {name}")
        dst.symlink_to(os.path.relpath(src, dst.parent), target_is_directory=True)
    quint = dependencies / "@informalsystems" / "quint"
    bin_name = json.loads((quint / "package.json").read_text())["bin"]["quint"]
    dst = tree / "node_modules" / ".bin" / "quint"
    dst.symlink_to(os.path.relpath(quint / bin_name, dst.parent))


def copy_checks(source, destination):
    if not source.is_dir() or source.is_symlink() or destination.exists():
        raise ValueError("checks-dir must be a real directory outside the replay destination")
    files = sorted(source.rglob("*"))
    lines = 0
    for path in files:
        relative = path.relative_to(source)
        if path.is_symlink() or any(part.startswith(".") or part == "node_modules" for part in relative.parts):
            raise ValueError(f"unsupported checks path: {relative}")
        if path.is_dir():
            (destination / relative).mkdir(parents=True, exist_ok=True)
            continue
        if not path.is_file():
            raise ValueError(f"checks must be ordinary text files: {relative}")
        contents = path.read_bytes()
        if b"\x00" in contents:
            raise ValueError(f"binary checks file: {relative}")
        lines += sum(bool(line.strip()) for line in contents.decode("utf-8").splitlines())
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(contents)
        shutil.copymode(path, target)
    if not (destination / "run.sh").is_file() or not lines:
        raise ValueError("checks-dir needs a nonempty payload and a run.sh")
    return lines


def executed_lines(tree, scoped_files, dependencies, coverage, env, log):
    output = coverage.parent / "report"
    status = shell(
        [
            str(dependencies / ".bin" / "c8"), "report",
            "--temp-directory", str(coverage), "--reports-dir", str(output),
            "--reporter", "json", "--exclude-after-remap", "--include", "src/**",
        ],
        tree, env, log, 30,
    )
    if status != 0:
        raise RuntimeError(f"coverage report exited {status}")
    report = json.loads((output / "coverage-final.json").read_text())
    touched = {}
    for entry in report.values():
        path = Path(entry["path"]).resolve()
        if not path.is_relative_to(tree):
            continue
        relative = path.relative_to(tree).as_posix()
        if relative not in scoped_files:
            continue
        source = path.read_text().splitlines()
        observed = {
            statement["start"]["line"]
            for key, statement in entry["statementMap"].items()
            if entry["s"][key] > 0
        }
        touched[relative] = {
            line for line in observed
            if 1 <= line <= len(source) and source[line - 1].strip()
        }
    return {path: len(lines) for path, lines in touched.items() if lines}


def replay(repository, job, label, revision, case, checks, dependencies, env):
    side = job / label
    side.mkdir()
    tree_path = side / "tree"
    coverage = side / "coverage"
    coverage.mkdir()
    scratch = side / "tmp"
    scratch.mkdir()
    with historical_tree(repository, tree_path, revision) as checkout:
        tree = checkout.resolve()
        install(tree, env, side / "npm.log")
        author_tools(tree, dependencies)
        shutil.copytree(checks, tree / "bench-checks")
        arm_environment = {
            **env,
            "PATH": f"{tree / 'node_modules/.bin'}:{env['PATH']}",
            "NODE_V8_COVERAGE": str(coverage),
            "TMPDIR": str(scratch),
            "BENCH_SEED": "1729",
            "BENCH_CHECKS": str(tree / "bench-checks"),
        }
        log = side / "run.log"
        code = shell(["bash", "bench-checks/run.sh"], tree, arm_environment, log, CHECK_TIMEOUT)
        stdout = log.read_text(errors="replace")
        print(f"--- {label} ---", flush=True)
        if stdout:
            print(stdout, end="" if stdout.endswith("\n") else "\n", flush=True)
        cases, findings = set(), set()
        for line in stdout.splitlines():
            match = CASE_LINE.fullmatch(line)
            if match:
                (cases if match[1] == "CASE" else findings).add(match[2])
        touched = executed_lines(tree, case["files"], dependencies, coverage, env, side / "coverage.log")
        changed = git("status", "--porcelain", "--untracked-files=no", cwd=tree)
        finding = code == 10 and bool(findings) and findings <= cases
        passed = code == 0 and not findings
        state = "finding" if finding else "pass" if passed else "invalid"
        # Test fixtures may be untracked. Historical tracked files are read-only.
        if changed or not cases or not touched:
            state = "invalid"
        print(
            f"{label} exit={code} outcome={state} cases={len(cases)} "
            f"scoped_lines={sum(touched.values())} tracked_changes={bool(changed)}",
            flush=True,
        )
        return state, cases, touched


def outcome(before, after):
    pre_state, pre_cases, pre_files = before
    fix_state, fix_cases, fix_files = after
    if fix_state != "pass" or pre_state == "invalid" or pre_cases != fix_cases:
        return "INVALID"
    if not pre_files.keys() & fix_files.keys():
        return "INVALID"
    return "CAUGHT" if pre_state == "finding" else "MISSED"


def run_arm(args, case, job, env):
    checks = job / "checks"
    lines = copy_checks(Path(args.checks_dir).expanduser().absolute(), checks)
    dependencies = install_tools(job, env)
    repository = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir")).parent
    pre = replay(repository, job, "pre", case["pre"], case, checks, dependencies, env)
    fix = replay(repository, job, "fix", case["fix"], case, checks, dependencies, env)
    common = pre[2].keys() & fix[2].keys()
    covered = sum(min(pre[2][file], fix[2][file]) for file in common)
    result = outcome(pre, fix)
    print(
        f"{result} id={args.id} arm={args.arm} checks_lines={lines} "
        f"covered_lines={covered} within_half={str(2 * lines <= covered).lower()}",
        flush=True,
    )
    for file in sorted(common):
        print(f"  {file} pre={pre[2][file]} fix={fix[2][file]}")
    return 2 if result == "INVALID" else 0


def prepare(args, case, job, env):
    destination = Path(args.destination).resolve()
    # Do not place an arm in an existing checkout, where it could read shared history.
    if destination.exists() or any((parent / ".git").exists() for parent in destination.parents):
        raise ValueError("destination must be a fresh directory outside Git checkouts")
    if not destination.parent.is_dir():
        raise ValueError("destination's parent must already exist")
    revision = case["pre"]
    repository = Path(git("rev-parse", "--show-toplevel"))
    paths = git("ls-tree", "-r", "--name-only", revision, cwd=repository).splitlines()
    visible = sorted({
        path.split("/")[0] for path in paths
        if path.split("/")[0] in SOURCE_DIRS | TOOL_FILES
    })
    dependencies = install_tools(job, env)
    destination.mkdir()
    try:
        archive = job / "snapshot.tar"
        with archive.open("wb") as stream:
            subprocess.run(
                ["git", "-C", str(repository), "archive", "--format=tar", revision, "--", *visible],
                check=True, stdout=stream, env=git_environment(),
            )
        with tarfile.open(archive) as tar:
            # Explicitly reject links so no source path can reach other material.
            for member in tar.getmembers():
                if not (member.isfile() or member.isdir()):
                    raise ValueError(f"unexpected archive entry: {member.name}")
            tar.extractall(destination, filter="data")
        install(destination, env, job / "author-install.log")
        author_tools(destination, dependencies, portable=True)
        brief = (BENCH / "briefs" / f"{args.id}.{args.arm}.md").read_text()
        (destination / "BRIEF.md").write_text(brief.replace("{WORKTREE}", str(destination)))
    except BaseException:
        shutil.rmtree(destination)
        raise
    print(f"Blind authoring workspace prepared at {destination}")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="action", required=True)
    for name, argument in (("run", "checks_dir"), ("prepare", "destination")):
        subparser = modes.add_parser(name)
        subparser.add_argument("id")
        subparser.add_argument("arm", choices=("M", "P"))
        subparser.add_argument(argument)
    args = parser.parse_args()
    action = run_arm if args.action == "run" else prepare
    env = {
        **git_environment(),
        "CI": "true",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_NOSYSTEM": "1",
        "FORCE_COLOR": "0",
    }
    # The kit is coordinator-side. Never print metadata into the author brief.
    try:
        case = json.loads((BENCH / "cases.json").read_text())[args.id]
        SCRATCH.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="replay-", dir=SCRATCH) as scratch:
            return action(args, case, Path(scratch), env)
    except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError, tarfile.TarError) as error:
        print(f"{'INVALID' if args.action == 'run' else 'ERROR'} {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
