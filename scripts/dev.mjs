import { spawn } from "node:child_process";

const start = args => spawn(process.execPath, args, { stdio: "inherit", windowsHide: true });
const next = start(["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", ...process.argv.slice(2)]);
const monitor = start(["--import", "tsx", "scripts/ops-watch.mjs"]);
let closing = false;
function stop() {
  closing = true;
  next.kill();
  monitor.kill();
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
monitor.once("exit", () => {
  if (!closing) console.error("La supervisión local se ha detenido. Reinicia el servidor o ejecuta npm run ops:watch.");
});
next.once("exit", code => {
  closing = true;
  monitor.kill();
  process.exitCode = code ?? 0;
});
