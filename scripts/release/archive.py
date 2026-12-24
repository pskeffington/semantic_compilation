"""Build a deterministic source ZIP, or verify its extracted inventory."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tomllib
import zipfile

MANIFEST = "RELEASE_MANIFEST.json"
VERSION = "0.1.0-rc.1"
NAME = "aqc-" + VERSION
EXEC = {"aqc", "scripts/verify-release.sh"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(obj):
    return (json.dumps(obj, indent=2, sort_keys=True) + "\n").encode()


def sbom():
    npm = json.loads(Path("package-lock.json").read_text())["packages"]
    rust = tomllib.loads(Path("verification/rust-kernel/Cargo.lock").read_text())["package"]
    components = []
    for path, item in npm.items():
        if path:
            name = path.removeprefix("node_modules/")
            components.append(dict(type="library", name=name, version=item["version"],
                                   purl=f"pkg:npm/{name.replace('@', '%40')}@{item['version']}"))
    for item in rust:
        name, version = item["name"], item["version"]
        entry = dict(type="library", name=name, version=version,
                     purl=f"pkg:cargo/{name}@{version}")
        if "checksum" in item:
            entry["hashes"] = [{"alg": "SHA-256", "content": item["checksum"]}]
        components.append(entry)
    return encode(dict(bomFormat="CycloneDX", specVersion="1.5", version=1,
                       metadata=dict(component=dict(type="application", name="aqc", version=VERSION)),
                       components=components))


def inventory(files):
    return {name: dict(bytes=len(data), sha256=digest(data),
                       mode="755" if name in EXEC else "644",
                       status="integrity checked by verifier, suite evidence external")
            for name, data in sorted(files.items())}


def build():
    def git(*args):
        return subprocess.check_output(["git", *args]).decode().strip()
    revision = git("rev-parse", "HEAD")
    names = git("ls-files", "-z").rstrip("\0").split("\0")
    print("M6_FILES", json.dumps(names, separators=(",", ":")))
    files = {}
    for name in names:
        p = Path(name)
        if (p.is_symlink() or not p.is_file() or p.name.startswith(".env")
                or set(p.parts) & {"node_modules", "dist", "target", "data", "__pycache__", ".DS_Store"}
                or p.suffix in {".sqlite", ".pyc", ".pem", ".key", ".zip"}):
            raise ValueError(name)
        files[name] = p.read_bytes()
    files["SBOM.cdx.json"] = sbom()
    files[MANIFEST] = encode(dict(version=VERSION, revision=revision, schema="1.0.0",
                                  files=inventory(files)))
    out = Path("release")
    out.mkdir(exist_ok=True)
    path = out / (NAME + ".zip")
    with zipfile.ZipFile(path, "w") as archive:
        for name, data in sorted(files.items()):
            info = zipfile.ZipInfo(NAME + "/" + name)
            info.create_system = 3
            info.external_attr = (0o100755 if name in EXEC else 0o100644) << 16
            archive.writestr(info, data)
    checksum = digest(path.read_bytes()) + "  " + path.name
    path.with_suffix(".zip.sha256").write_text(checksum + "\n")
    print("M6_ZIP", revision, checksum)


def verify():
    manifest = json.loads(Path(MANIFEST).read_bytes())
    files = {}
    for path in Path(".").rglob("*"):
        if path.is_symlink():
            raise ValueError(path)
        if path.is_file() and str(path) != MANIFEST:
            files[str(path)] = path.read_bytes()
    if (manifest["version"] != VERSION or manifest["files"] != inventory(files)
            or files["SBOM.cdx.json"] != sbom()
            or any(not Path(name).stat().st_mode & 0o100 for name in EXEC)):
        raise ValueError("Release inventory mismatch")
    print("M6_INVENTORY", manifest["revision"], len(files), flush=True)


if __name__ == "__main__":
    {"build": build, "verify": verify}[sys.argv[1]]()
