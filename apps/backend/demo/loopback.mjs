import net from "node:net";

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const hostname = typeof options === "object" ? options?.host : args[1];
  if (typeof hostname === "string" && !["127.0.0.1", "::1"].includes(hostname)) {
    throw Error("NON_LOOPBACK_REJECTED");
  }
  return connect.apply(this, args);
};
