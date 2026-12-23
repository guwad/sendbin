"""Restore a trusted Sendbin library ZIP into a new offline directory."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import zipfile


def restore(source, destination):
    with zipfile.ZipFile(source) as archive:
        items = json.loads(archive.read("manifest.json"))
        destination.mkdir(mode=0o700, exist_ok=False)
        count = 0
        for item in items:
            name = item["path"]
            parts = name.split("/")
            if (len(parts) < 2 or parts[0] != "Files" or any(
                    part in ("", ".", "..") or "\\" in part or ":" in part
                    for part in parts)):
                raise ValueError("Unsafe archive path")
            output = destination.joinpath(*parts)
            if item["type"] == "folder":
                output.mkdir(parents=True, exist_ok=True)
                continue
            info = archive.getinfo(name)
            if info.file_size != item["size"]:
                raise ValueError("Unexpected size for " + name)
            output.parent.mkdir(parents=True, exist_ok=True)
            digest = hashlib.sha256()
            with archive.open(info) as src, output.open("xb") as dst:
                while chunk := src.read(1024 * 1024):
                    digest.update(chunk)
                    dst.write(chunk)
            if digest.hexdigest() != item["sha256"]:
                output.unlink()
                raise ValueError("Checksum mismatch for " + name)
            modified = item["time"] / 1000
            os.utime(output, (modified, modified))
            count += 1
        (destination / "manifest.json").write_bytes(archive.read("manifest.json"))
        print(f"Restored and verified {count} files")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    restore(args.archive, args.destination)
