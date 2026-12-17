import { once } from "node:events";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

// 此子程序 只接受驗收程序透過 IPC 傳入的單次密碼。
async function main() {
  if (!process.send || process.env.YY_APPROVED_LOCAL_PG !== "AP-R10-disposable-only") {
    throw Error("WORKER_NOT_APPROVED");
  }
  const [message] = await once(process, "message");
  const { password, acceptMail } = message ?? {};
  if (typeof password !== "string" || !/^[a-f0-9]{64}$/.test(password)) throw Error("WORKER_CREDENTIAL");
  const client = new PrismaClient({ adapter: new PrismaPg({
    host: "127.0.0.1", port: 54329, user: "yy_r5_test", database: "yongyu_r5_acceptance",
    password, ssl: false, connectionTimeoutMillis: 3000,
  }) });
  Object.assign(globalThis, { prisma: client });
  globalThis.fetch = async () => {
    if (acceptMail === true) {
      process.send?.("mail-attempt");
      return Response.json({ id: "ap-r10-local-provider" });
    }
    process.send?.("network-blocked");
    throw Error("WORKER_NETWORK_BLOCKED");
  };
  const { prisma } = await import("../src/shared/db/prisma");
  try {
    const [guard] = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT current_database() = 'yongyu_r5_acceptance' AND current_user = 'yy_r5_test'
        AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 54329 AS ok`;
    if (!guard?.ok) throw Error("WORKER_DATABASE_GUARD");
    const { processInquiryMail } = await import("../src/modules/inquiry/inquiry.subscribers");
    const start = once(process, "message");
    process.send("ready");
    if ((await start)[0] !== "run") throw Error("WORKER_COMMAND");
    console.error = (message: string) => {
      if (message === "[Inquiry] notification state unconfirmed") process.send?.("unconfirmed");
    };
    await processInquiryMail();
  } finally {
    await prisma.$disconnect();
  }
}

const credentials = main();
process.send?.("waiting-for-credentials");
credentials.catch(() => {
  process.send?.("worker-error");
  process.exitCode = 1;
}).finally(() => process.disconnect?.());
