"""Discover Git's local variables before spawning commands in benchmark checkouts."""

from functools import lru_cache
import os
import subprocess


@lru_cache(maxsize=1)
def _git_local_vars():
    return set(subprocess.check_output(
        ["git", "rev-parse", "--local-env-vars"], text=True
    ).split()) | {
        "GIT_NAMESPACE", "GIT_CEILING_DIRECTORIES",
        "GIT_DISCOVERY_ACROSS_FILESYSTEM", "GIT_QUARANTINE_PATH",
    }


def git_environment():
    return {key: value for key, value in os.environ.items() if key not in _git_local_vars()}
