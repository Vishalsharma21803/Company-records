import { execFileSync } from "node:child_process";
import path from "node:path";

export default function globalSetup() {
  if (process.env.BASE_URL) return; // smoke run against live: never reseed
  const schema = process.env.E2E_DB_SCHEMA || "test";
  const py = path.join(process.env.HOME!, "workspace/job_hunt/.venv/bin/python");
  execFileSync(py, ["seed.py", schema, "--reset", "--fixtures"], { cwd: path.join(__dirname, "../worker"), stdio: "inherit" });
  execFileSync(process.execPath, ["scripts/platform-migrate.mjs", schema, "--reset"], { cwd: path.join(__dirname, ".."), stdio: "inherit" });
}
