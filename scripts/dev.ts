// Runs the API with reload and the Vite dev server together. Development data stays in .dev-data.
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const port = process.env.PORT ?? "8080";
const spawn = (cmd: string[], cwd: string, env: Record<string, string> = {}) =>
  Bun.spawn([process.execPath, ...cmd], { cwd, stdio: ["inherit", "inherit", "inherit"], env: { ...process.env, PORT: port, ...env } });

const children = [
  spawn(["--watch", "src/main.ts"], join(root, "apps/server"), { PIGGYBENKI_DATA: join(root, ".dev-data") }),
  spawn(["run", "dev"], join(root, "packages/ui"), { PIGGYBENKI_API: `http://localhost:${port}` }),
];
const stop = () => children.forEach((c) => c.kill());
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await Promise.race(children.map((c) => c.exited));
stop();
