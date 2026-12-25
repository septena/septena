// Who uses the app now: GET /v1/admin/users (docs/ADMIN_CONSOLE_SPEC.md §7).
//
//   node scripts/users.mjs [--all] [--json]
//
// ADMIN_TOKEN is read from the macOS keychain (service septena-cf/ADMIN_TOKEN)
// and never printed.
import { execFileSync } from "node:child_process";

const api = process.env.SEPTENA_API ?? "https://api.septena.app";
const token = process.env.ADMIN_TOKEN ??
  execFileSync("security", ["find-generic-password", "-s", "septena-cf/ADMIN_TOKEN", "-w"], { encoding: "utf8" }).trim();

const res = await fetch(`${api}/v1/admin/users${process.argv.includes("--all") ? "?all=1" : ""}`, {
  headers: { "X-Admin-Token": token },
});
if (!res.ok) {
  console.error(`GET /v1/admin/users answered ${res.status}`);
  process.exit(1);
}
const report = await res.json();
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const { users, ...counts } = report;
  console.log(counts);
  const short = (iso) => (iso ? iso.slice(0, 16).replace("T", " ") : "-");
  console.table(users.slice(0, 25).map((u) => ({
    user: u.email ?? u.userId.slice(0, 8),
    created: short(u.createdAt),
    lastSeen: short(u.lastSeenAt),
    plan: u.plan,
    devices: [...new Set(u.devices.map((d) => d.platform))].join(", "),
    agents: u.agents.length,
    open: u.openTasks,
    added7d: u.tasksAdded7d,
    done7d: u.tasksDone7d,
  })));
}
