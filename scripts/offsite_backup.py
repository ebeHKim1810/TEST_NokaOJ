"""
Encrypted copies of the nightly database dump in the S3/R2 bucket. Runs in the backend container:

    put <name>   encrypt stdin, upload it, then delete copies beyond the newest KEEP
    get-latest   download the newest copy and write it decrypted to stdout

Encrypted with SECRET_KEY: keep a copy of .env outside the VPS, or these files cannot be opened.
"""
import subprocess
import sys

from backend.app.core.storage import S3Storage, get_storage

PREFIX = "db-backups/"
KEEP = 14


def _crypt(data: bytes, *mode: str) -> bytes:
    cmd = ["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-iter", "200000", *mode]
    return subprocess.run(
        [*cmd, "-pass", "env:SECRET_KEY"], input=data, stdout=subprocess.PIPE, check=True
    ).stdout


def _names(storage: S3Storage) -> list:
    pages = storage.client.get_paginator("list_objects_v2").paginate(
        Bucket=storage.bucket, Prefix=PREFIX
    )
    return sorted(obj["Key"] for page in pages for obj in page.get("Contents") or [])


def main() -> None:
    storage = get_storage()
    if not isinstance(storage, S3Storage):
        sys.exit("STORAGE_BACKEND is not s3, so there is nowhere outside this server to copy to.")

    if sys.argv[1] == "put":
        dump = sys.stdin.buffer.read()
        if not dump:
            sys.exit("The dump is empty.")
        key = f"{PREFIX}{sys.argv[2]}.enc"
        storage.put_bytes(key, _crypt(dump, "-salt"))
        if _crypt(storage.get_bytes(key), "-d") != dump:
            sys.exit(f"The uploaded copy {key} does not match the dump.")
        for old in _names(storage)[:-KEEP]:
            storage.delete(old)
        print(f"Copied to {storage.bucket}/{key}")
    elif sys.argv[1] == "get-latest":
        names = _names(storage)
        if not names:
            sys.exit("There is no off-site backup yet.")
        print(f"Using {names[-1]}", file=sys.stderr)
        sys.stdout.buffer.write(_crypt(storage.get_bytes(names[-1]), "-d"))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
