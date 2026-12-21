"""Join the original disposable PostgreSQL fixture to the Ask client, on loopback only.

Usage: python scripts/test-postgres-memory-fixture.py ENTERPRISE_REPO CLOUD_SQL_DIRECTORY
       ORIGINAL_MEMORY_TS TEST_PG_DATA_DIRECTORY PORT
Run with psql, node, and the fixture-only knowledge_test login available.
The caller owns the local server lifecycle. No cloud or model connection is needed.
"""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
enterprise, cloud_sql, original_ts, directory = [Path(a).resolve(strict=True) for a in sys.argv[1:5]]
port = str(int(sys.argv[5]))
if not (directory / "PG_VERSION").is_file() or not (0 < int(port) < 65536):
    raise SystemExit("Expected a local PostgreSQL test data directory and port")

def verified(path, digest):
    value = path.read_bytes().replace(b"\r\n", b"\n")
    if hashlib.sha256(value).hexdigest() != digest:
        raise SystemExit(f"Original fixture input changed: {path.name}")
    return value.decode("utf8")

migration = "supabase/migrations/20271126180013_reviewed_memory_source_recovery.sql"
verified(enterprise / migration, "883f1a8ebc4e5f2478828778079826b1838e1433b1a93fa79576ab2f3b5842c6")
verified(cloud_sql / "001-accounts.sql", "b00d0a343f1adae29c9c04f30551d9da45c43f575c7846e4be0a1ee8326bed20")
verified(cloud_sql / "002-registry.sql", "22387b4d41df825bc4f592d041f56deca7ff788c51c2d9bd6b9724c95b3ca433")
driver = verified(enterprise / "scripts/knowledge-service/publication-check.py",
                  "47f6066c619904b5d52adb2da83752a8868fbf7adcd21e3c068722948a736e4f")
# The upstream driver creates, tests, and drops its own random database. Insert
# one consumer check inside its try/finally so the original cleanup still runs.
root_marker = "root=pathlib.Path(__file__).resolve().parents[2]"
cleanup = "finally: run(['-d','postgres','-c','DROP DATABASE '+db])"
if driver.count(root_marker) != 1 or driver.count(cleanup) != 1:
    raise SystemExit("Upstream database fixture no longer matches")
driver = driver.replace(root_marker, f"root=pathlib.Path({str(enterprise)!r})")
command = ["node", str(root / "scripts/test-postgres-memory-journey.mjs"), str(original_ts), str(cloud_sql)]
call = f" subprocess.run({command!r}, check=True, env=dict(__import__('os').environ, PGPORT=a.port, PGUSER=a.user, ASK_MEMORY_TEST_DATABASE=db, ASK_MEMORY_TEST_DATA_DIRECTORY=a.expected_data_directory))\n"
with tempfile.TemporaryDirectory() as scratch:
    runner = Path(scratch) / "joined.py"
    runner.write_text(driver.replace(cleanup, call + cleanup), encoding="utf8")
    subprocess.run([sys.executable, str(runner), "--port", port, "--user", "knowledge_test",
                    "--expected-data-directory", str(directory), "--memory-review-candidate",
                    "--memory-review-carrier-file", migration], check=True, cwd=enterprise,
                   env={k: v for k, v in os.environ.items() if k not in {"PGOPTIONS","PGSERVICE","PGSERVICEFILE"}})
