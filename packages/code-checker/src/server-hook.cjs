// Preloaded into a lab's server (`node --require`): a listen on any port but PORT never binds.
const net = require("node:net");
const original = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  const first = args[0];
  const port =
    first && typeof first === "object" && !("fd" in first) && !first.path
      ? first.port
      : typeof first === "number" ||
          (typeof first === "string" && /^\d+$/.test(first))
        ? Number(first)
        : undefined;
  if (port !== undefined && Number(port) !== Number(process.env.PORT)) {
    process.stdout.write("@@veo-fixed-port@@ " + port + "\n");
    throw new Error("Your server must listen on process.env.PORT.");
  }
  return original.apply(this, args);
};
