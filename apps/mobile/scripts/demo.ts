// Run the same rehearsal server as the web demo in its own process, with no keys or database.
const api = Bun.spawn(["bun", "src/index.ts"], {
  cwd: new URL("../../api/", import.meta.url).pathname,
  env: { ...process.env, API_PORT: "3811", DEMO_MODE: "true", WEB_ORIGIN: "http://localhost:8086" },
  stdout: "inherit",
  stderr: "inherit",
});
const expo = Bun.spawn(["bun", "run", "expo", "start", "--port", "8086", ...process.argv.slice(2)], {
  env: { ...process.env, EXPO_PUBLIC_DEMO: "true" },
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
});
function stop() {
  expo.kill();
  api.kill();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
process.exitCode = await Promise.race([api.exited, expo.exited]);
stop();
