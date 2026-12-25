#!/usr/bin/env python3
"""brb_gitpush.py - push, and if GitHub has newer commits (Claude pushed while the run was going), merge them in and
push again (Dec 24, Robert: three rejected pushes in one evening). A merge commit keeps everyone's work; a real conflict
(the same lines changed on both sides) is aborted and reported - nothing is guessed or overwritten."""
import subprocess


def push_merge(cwd, quiet=True):
    """-> (ok, message)."""
    g = lambda *a: subprocess.run(["git", *a], cwd=cwd, capture_output=True, text=True)
    if g("push", *(["-q"] if quiet else [])).returncode == 0:
        return True, "pushed"
    m = g("pull", "--no-rebase", "--no-edit", "-q")
    if m.returncode != 0:
        g("merge", "--abort")
        return False, "push rejected and the merge had a conflict - left as it was (tell Claude): " + (m.stderr or m.stdout).strip()[-200:]
    if g("push", *(["-q"] if quiet else [])).returncode == 0:
        return True, "pushed after merging GitHub's newer commits"
    return False, "push still rejected after the merge - paste this to Claude"
