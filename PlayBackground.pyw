"""Windows console-free entry point for the local RegulationAI simulator."""

import os
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


PROJECT_DIR = Path(__file__).resolve().parent
ALLOWED_COMMANDS = {"play", "train-builds", "serve"}


def main():
    if os.name != "nt":
        return 2

    log_dir = PROJECT_DIR / "results"
    log_dir.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(
        mode="wb", prefix="background-play-", suffix=".log", dir=log_dir, delete=False
    ) as log:
        if Path(sys.executable).name.casefold() != "pythonw.exe":
            log.write(b"Open PlayBackground.pyw with pythonw.exe.\n")
            return 2

        node = shutil.which("node.exe")
        if node is None:
            log.write(b"Node.js 24 or later is required. Put node.exe on PATH.\n")
            return 2

        env = os.environ.copy()
        env.pop("NODE_OPTIONS", None)
        env.pop("NODE_PATH", None)
        args = sys.argv[1:] or ["--help"]
        if args[0].startswith("-"):
            args = ["play", *args]
        if args[0] not in ALLOWED_COMMANDS:
            log.write(b"This launcher supports play, train-builds and serve.\n")
            return 2

        command = [str(Path(node).resolve()), str(PROJECT_DIR / "cli.mjs"), *args]
        log.write((json.dumps({"cwd": str(PROJECT_DIR), "argv": command}, ensure_ascii=False) + "\n").encode("utf-8"))
        log.flush()
        try:
            completed = subprocess.run(
                command,
                cwd=PROJECT_DIR,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=subprocess.STDOUT,
                shell=False,
                creationflags=subprocess.CREATE_NO_WINDOW,
                check=False,
            )
        except OSError as error:
            log.write(f"Could not launch Node.js: {error}\n".encode("utf-8"))
            return 1
        log.write(f"\nNode exit code: {completed.returncode}\n".encode("utf-8"))
        return completed.returncode


if __name__ == "__main__":
    raise SystemExit(main())
