"""Packages the agent for AgentCore Runtime (code deployment, Python 3.13 on arm64).

Installs the locked dependencies (hashes required, wheels only) for linux/aarch64 and zips them
with the agent's modules into dist/agent.zip. The zip has fixed timestamps, so the same code gives
the same file and CDK does not upload a new asset.
"""

import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

MODULES = (
    "app.py",
    "comparison.py",
    "prompt.py",
    "shopping_tools.py",
    "task.py",
    "wallet_client.py",
)


def build() -> Path:
    project = Path(__file__).resolve().parent
    output = project / "dist" / "agent.zip"
    output.parent.mkdir(parents=True, exist_ok=True)

    with TemporaryDirectory(dir=output.parent) as temporary:
        work = Path(temporary)
        requirements = work / "requirements.txt"
        package = work / "package"
        subprocess.run(  # noqa: S603 - fixed command, no user input
            [  # noqa: S607 - uv comes from PATH, like in the README instructions
                "uv",
                "export",
                "--locked",
                "--no-dev",
                "--no-emit-project",
                "--format",
                "requirements.txt",
                "--output-file",
                str(requirements),
            ],
            cwd=project,
            check=True,
            stdout=subprocess.DEVNULL,
        )
        subprocess.run(  # noqa: S603
            [  # noqa: S607
                "uv",
                "pip",
                "install",
                "--target",
                str(package),
                "--python-version",
                "3.13",
                "--python-platform",
                "aarch64-manylinux2014",
                "--only-binary",
                ":all:",
                "--require-hashes",
                "--no-deps",
                "-r",
                str(requirements),
            ],
            cwd=project,
            check=True,
        )
        for name in MODULES:
            shutil.copyfile(project / name, package / name)

        archive = work / "agent.zip"
        with ZipFile(archive, "w") as bundle:
            for path in sorted(package.rglob("*")):
                if path.is_file() and path.suffix != ".pyc" and path.name != ".lock":
                    member = ZipInfo(path.relative_to(package).as_posix())
                    member.create_system = 3
                    member.external_attr = 0o100644 << 16
                    bundle.writestr(member, path.read_bytes(), compress_type=ZIP_DEFLATED)
        archive.replace(output)
    return output


if __name__ == "__main__":
    print(build())
