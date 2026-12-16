"""Audit the standalone author briefs against historical coordinator material."""

import json
from pathlib import Path
import re
import subprocess
import sys

from git_environment import git_environment


HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
WORDS = re.compile(r"[a-z0-9_][a-z0-9_-]*", re.IGNORECASE)
FEATURE = re.compile(r"/features/([A-Z]+-\d{3})-")
TERMS = {
    "BUG-001": r"blocker cit(?:e|ation)|ticketQuestionRef|questions\[0\]|own question",
    "a67b4a8a": r"gateSpec|scope[- ]gap|base spec|own uncommitted|restart gating",
    "PROP-038#R7F2": r"self.dependency|already absorbed|absorbed into|block.style touches|drops INTO",
    "PROP-048#R3F1": r"latest spec.writer|revoked scenarios|skipped.only|documents:",
    "PROP-060#R6F2": r"lint errors?|clean.tree|skips lint|checklist cites",
    "BUG-003": r"stash.list|typed rollback|withdraws? admission|stash conflicts?",
    "PROP-023#R10F1": r"retry token|snapshot race|overlapping adds|per.ticket lock|waitForLockSync",
    "PROP-055#R3F1": r"partial writes|merged.config|secondary outputs|MERGE_HEAD|pre.merge config",
    "PROP-101#R6F1": r"no.results advance|newer stored|unconditionally restored|consumeStored",
    "9e850f4e": r"explicitSpecRoot|config.set.lock|config reads|overlapping sets",
    "22395fac": r"open stdin|unused stdin|report.file|readStdin|waiting for EOF",
    "BUG-002": r"--no-renames|git mv|source path|staged rename|changedPaths",
    "PROP-074#R7F1": r"staged generated|pathspec exclusion|rebuild warning|restart stash",
    "PROP-102#R6F2": r"JUnit|self.closing|multiple roots|second root|processing instruction",
    "TASK-007#R1F1": r"detached HEAD|separate.git.dir|submodule checkout|newline.path|mergedHead",
    "DOC-I18": r"lineWidth|long title|81.120|implicit keys|folded titles?",
    "b548033f": r"canonicali[sz]|/private/var|symlinks?|realpath",
}


def git(*args):
    return subprocess.check_output(["git", "-C", str(REPO), *args], env=git_environment(), text=True)


def phrases(text):
    words = WORDS.findall(text.lower())
    return {" ".join(words[index:index + 5]) for index in range(len(words) - 4)}


def fix_phrases(case):
    messages = [
        git("show", "-s", "--format=%B", sha)
        for sha in {case["first_fix"], case["fix"]}
    ]
    diff = git("diff", "--unified=0", case["pre"], case["fix"], "--", *case["files"])
    lines = [
        line[1:] for line in diff.splitlines()
        if line.startswith(("+", "-")) and not line.startswith(("+++", "---"))
    ]
    return set().union(*(phrases(part) for part in messages + lines))


def audit():
    cases = json.loads((HERE / "cases.json").read_text())
    actual = {brief.name for brief in (HERE / "briefs").glob("*.md")}
    expected = {f"{id}.{arm}.md" for id in cases for arm in "MP"}
    if actual != expected or set(cases) != set(TERMS):
        raise ValueError(f"briefs or term list out of sync: {actual ^ expected}")
    errors = 0
    for id, case in cases.items():
        parent = git("rev-parse", case["first_fix"] + "^").strip()
        paths = git("ls-tree", "-r", "--name-only", case["pre"], "--", "spec", "src")
        features = set(FEATURE.findall(paths))
        assert parent == case["pre"], id
        assert set(case["features"]) <= features and set(case["files"]) <= set(paths.splitlines()), id
        forbidden_phrases = fix_phrases(case)
        identities = [id, *case["group"]]
        for key in ("pre", "first_fix", "fix"):
            identities.append(case[key][:8])
        pattern = re.compile(
            rf"\b(?:{'|'.join(map(re.escape, identities))})\b|(?:{TERMS[id]})",
            flags=re.IGNORECASE,
        )
        common_paragraphs = []
        for arm in "MP":
            name = f"{id}.{arm}.md"
            brief = (HERE / "briefs" / name).read_text()
            listed = set(re.findall(r"`([A-Z]+-\d{3})`", brief))
            paragraphs = brief.strip().split("\n\n")
            assert listed == set(case["features"]) and len(paragraphs) == 6, name
            assert "{WORKTREE}" in brief, name
            common_paragraphs.append(paragraphs[:3] + paragraphs[4:])
            hits = set(pattern.findall(brief)) | (phrases(brief) & forbidden_phrases)
            if hits:
                errors += 1
            print(f"{name} {'FAIL ' + repr(sorted(hits)) if hits else 'PASS'}")
        assert common_paragraphs[0] == common_paragraphs[1], id
    print(f"{len(expected) - errors}/{len(expected)} briefs passed")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(audit())
