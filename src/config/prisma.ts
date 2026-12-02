import { PrismaClient } from "../generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { env } from "./env.js";

const dbUrl = new URL(env.databaseUrl);
const schema = dbUrl.searchParams.get("schema");
dbUrl.searchParams.delete("schema");

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
const adapter = new PrismaPg(
  { connectionString: dbUrl.toString() },
  schema ? { schema } : undefined,
);

export const prisma = globalForPrisma.prisma || new PrismaClient({ adapter });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
