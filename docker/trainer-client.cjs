/* Runs a program in the training service as if it ran here: same input, output, signals and exit code. */
const { connect } = require("node:net");
const { createInterface } = require("node:readline");

const [program, ...args] = process.argv.slice(2);
const gone = (text) => {
  process.stderr.write(`AZULEJO: The training service ${text}\n`);
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 50);
};
let over = false;
const service = connect(process.env.AZULEJO_TRAINER_SOCKET);
const send = (message) => service.writable && service.write(`${JSON.stringify(message)}\n`);
service.on("connect", () => {
  send({ program, args, cwd: process.cwd(), env: process.env });
  process.stdin.on("data", (chunk) => send({ in: chunk.toString("base64") }));
  process.stdin.on("end", () => send({ in: null }));
});
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => send({ signal }));
createInterface({ input: service }).on("line", (line) => {
  const { out, err, exit } = JSON.parse(line);
  if (out) process.stdout.write(Buffer.from(out, "base64"));
  if (err) process.stderr.write(Buffer.from(err, "base64"));
  if (exit !== undefined) {
    over = true;
    process.exitCode = exit;
    process.stdin.destroy();
    service.end();
  }
});
service.on("error", () => undefined);
service.on("close", () => over || gone("isn't running, or stopped. Start it with: ./run.sh training"));
