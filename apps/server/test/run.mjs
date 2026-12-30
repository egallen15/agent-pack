// Runs the store tests against TEST_DATABASE_URL: applies migrations, then runs the test files.
// The tests truncate every table, so never point this at a database you care about.
import { spawnSync } from "node:child_process";
import { config } from "dotenv";
import { fileURLToPath } from "node:url";

config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
const url = process.env.TEST_DATABASE_URL;
if (!url) {
  console.error("TEST_DATABASE_URL is not set (see .env.example).");
  process.exit(1);
}
if (!/test/.test(new URL(url).pathname)) {
  console.error(`Refusing to run: TEST_DATABASE_URL's database name must contain "test" (got ${url}).`);
  process.exit(1);
}
const env = { ...process.env, DATABASE_URL: url };
const run = (cmd, args) => spawnSync(cmd, args, { stdio: "inherit", env }).status ?? 1;
let status = spawnSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit", env, cwd: fileURLToPath(new URL("../../../packages/store", import.meta.url)) }).status ?? 1;
if (status === 0) status = run("npx", ["tsx", "--test", "--test-concurrency=1", "test/api.test.ts", "test/catalog.test.ts"]);
process.exit(status);
