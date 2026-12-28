"""Only skip engineering for known documents outside its inputs."""
import re
import subprocess
import sys

# Engineering tests read specific guides, ADRs, workstream notes and the changelog.
# Keep this list explicit and remove entries if they become engineering inputs.
UNRELATED = {
    b"README.md", b"CONTRIBUTING.md", b"GOVERNANCE.md", b"SECURITY.md",
    b"CODE_OF_CONDUCT.md", b"docs/board-user-guide.md", b"docs/maintenance-intake.md",
    b"planning/DEPENDENCIES.md", b"planning/MILESTONES.md", b"planning/RISKS.md",
    b"planning/TRACEABILITY.md", b"planning/MVP-ACCEPTANCE.md",
}


def unrelated_only(base, head):
    if not all(re.fullmatch("[0-9a-f]{40}", sha) for sha in (base, head)):
        return False
    try:
        bases = subprocess.check_output(["git", "merge-base", "--all", base, head]).splitlines()
        if len(bases) != 1:
            return False
        # Show both sides of renames. Paths can contain whitespace and newlines.
        names = subprocess.check_output([
            "git", "diff", "--no-renames", "--name-only", "-z", bases[0], head, "--",
        ])
    except (OSError, subprocess.CalledProcessError):
        return False
    return names.endswith(b"\0") and set(names[:-1].split(b"\0")) <= UNRELATED


if __name__ == "__main__":
    print("skip=true" if unrelated_only(*sys.argv[1:]) else "skip=false")
