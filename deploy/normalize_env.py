"""Converts an env file exported from Railway into the form Docker Compose reads literally."""
import re
import sys

SKIP = re.compile(r"^(RAILWAY_|PORT$|NIXPACKS_)")
REQUIRED = ["DATABASE_URL", "SECRET_KEY"]
R2 = ["S3_ENDPOINT_URL", "S3_BUCKET_NAME", "S3_ACCESS_KEY", "S3_SECRET_KEY"]

values = {}
for line in open(sys.argv[1], encoding="utf-8-sig"):
    m = re.match(r"\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$", line)
    if not m or SKIP.match(m[1]):
        continue
    v = m[2]
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1]
    if "'" in v:
        sys.exit(f"{m[1]}: single quotes are not supported in values")
    values[m[1]] = v

required = REQUIRED + (R2 if values.get("STORAGE_BACKEND", "").lower() == "s3" else [])
missing = [k for k in required if not values.get(k)]
if missing:
    sys.exit("Missing in env file: " + ", ".join(missing))
if not values["DATABASE_URL"].startswith(("postgres://", "postgresql://")):
    sys.exit("DATABASE_URL must point to PostgreSQL")
with open(sys.argv[2], "w", encoding="utf-8", newline="\n") as out:
    out.writelines(f"{k}='{v}'\n" for k, v in values.items())
print("Env keys:", ", ".join(sorted(values)))
