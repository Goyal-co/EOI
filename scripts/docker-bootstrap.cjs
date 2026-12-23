"use strict";

/**
 * Container boot:
 *   1. prisma migrate deploy (apply pending migrations) unless SKIP_DB_MIGRATE=1
 *   2. optional fosName → CPTeamMember backfill unless SKIP_TEAM_BACKFILL=1
 *   3. create superadmin if that email is missing
 * Admin password is never overwritten on restart.
 *
 * Legacy: set DB_PUSH_ON_BOOT=1 to run `prisma db push` after migrate (not recommended on shared DBs).
 */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function connectWithRetry(prisma, attempts = 8) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await prisma.$connect();
      return;
    } catch (error) {
      lastError = error;
      const delay = Math.min(1000 * 2 ** (attempt - 1), 8000);
      console.warn(`[db] connection attempt ${attempt}/${attempts} failed — retrying in ${delay}ms`);
      await sleep(delay);
    }
  }
  throw lastError;
}

async function tableExists(prisma, tableName) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1
     ) AS present`,
    tableName,
  );
  return Boolean(rows[0]?.present);
}

async function schemaReady(prisma) {
  const user = await tableExists(prisma, "User");
  const templates = await tableExists(prisma, "EmailTemplate");
  return user && templates;
}

async function migrationHistoryExists(prisma) {
  if (!(await tableExists(prisma, "_prisma_migrations"))) return false;
  const rows = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*)::int AS count
     FROM "_prisma_migrations"
     WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`,
  );
  return (rows[0]?.count ?? 0) > 0;
}

async function pendingMigrations(prisma) {
  if (!(await tableExists(prisma, "_prisma_migrations"))) return listMigrationDirs();
  const rows = await prisma.$queryRawUnsafe(
    `SELECT "migration_name" AS name
     FROM "_prisma_migrations"
     WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`,
  );
  const applied = new Set(rows.map((row) => row.name));
  const failed = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*)::int AS count
     FROM "_prisma_migrations"
     WHERE "finished_at" IS NULL AND "rolled_back_at" IS NULL`,
  );
  if ((failed[0]?.count ?? 0) > 0) return listMigrationDirs();
  return listMigrationDirs().filter((name) => !applied.has(name));
}

function listMigrationDirs() {
  const dir = path.join(__dirname, "packages/db/prisma/migrations");
  return fs
    .readdirSync(dir)
    .filter((name) => {
      if (name === "migration_lock.toml") return false;
      return fs.statSync(path.join(dir, name)).isDirectory();
    })
    .sort();
}

/** Production DBs bootstrapped with db push have tables but no _prisma_migrations rows (Prisma P3005). */
function baselineLegacySchema({ skipAnnouncements }) {
  const skip = skipAnnouncements
    ? new Set(["20260828120000_announcements_teams", "20260828180000_team_member_login"])
    : new Set(["20260828180000_team_member_login"]);

  console.info("[db] existing schema without migration history — baselining prior migrations");
  for (const name of listMigrationDirs()) {
    if (skip.has(name)) continue;
    runPrisma(["migrate", "resolve", "--applied", name], `baseline ${name}`);
  }
}

function runPrisma(args, label) {
  const script = path.join(__dirname, "packages/db/scripts/prisma-env.cjs");
  console.info(`[db] ${label}`);
  const result = spawnSync(process.execPath, [script, ...args], {
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) {
    console.error("[db] failed to start prisma:", result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[db] prisma ${args.join(" ")} failed`);
    process.exit(result.status ?? 1);
  }
}

function migrateDeploy(label) {
  runPrisma(["migrate", "deploy"], label);
  console.info("[db] migrations applied");
}

function pushSchema(label) {
  runPrisma(["db", "push", "--skip-generate"], label);
  console.info("[db] schema synced via db push");
}

async function ensureEmailTemplateTable(prisma) {
  if (await tableExists(prisma, "EmailTemplate")) return;
  console.info("[db] creating EmailTemplate table");
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "EmailTemplate" (
      "id" TEXT NOT NULL,
      "type" TEXT NOT NULL,
      "subject" TEXT NOT NULL,
      "body" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "EmailTemplate_pkey" PRIMARY KEY ("id")
    )
  `);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "EmailTemplate_type_key" ON "EmailTemplate"("type")`,
  );
}

async function backfillTeamMembers(prisma) {
  if (!(await tableExists(prisma, "CPTeamMember"))) {
    console.info("[db] CPTeamMember table missing — skip backfill");
    return;
  }

  const leads = await prisma.lead.findMany({
    where: { fosName: { not: null }, teamMemberId: null },
    select: { id: true, cpId: true, fosName: true },
    take: 5000,
  });

  if (!leads.length) {
    console.info("[db] team member backfill — nothing to do");
    return;
  }

  const cpIds = [...new Set(leads.map((lead) => lead.cpId))];
  const roster = await prisma.cPTeamMember.findMany({
    where: { cpId: { in: cpIds } },
    select: { id: true, cpId: true, name: true },
  });
  const rosterMap = new Map();
  for (const member of roster) {
    const key = `${member.cpId}|${(member.name || "").trim().toLowerCase()}`;
    if (!rosterMap.has(key)) rosterMap.set(key, member.id);
  }

  const leadIdsByMember = new Map();
  for (const lead of leads) {
    const memberName = (lead.fosName || "").trim();
    if (!memberName) continue;
    const key = `${lead.cpId}|${memberName.toLowerCase()}`;

    let memberId = rosterMap.get(key);
    if (!memberId) {
      const created = await prisma.cPTeamMember.create({
        data: { cpId: lead.cpId, name: memberName, role: "FOS" },
        select: { id: true },
      });
      memberId = created.id;
      rosterMap.set(key, memberId);
    }
    const ids = leadIdsByMember.get(memberId) || [];
    ids.push(lead.id);
    leadIdsByMember.set(memberId, ids);
  }

  let linked = 0;
  for (const [memberId, ids] of leadIdsByMember) {
    const updated = await prisma.lead.updateMany({
      where: { id: { in: ids }, teamMemberId: null },
      data: { teamMemberId: memberId },
    });
    linked += updated.count;
  }

  console.info(`[db] team member backfill — linked ${linked} leads, ${leadIdsByMember.size} roster entries`);
}

async function ensureSchema(prisma) {
  if (process.env.SKIP_DB_MIGRATE === "1" && process.env.DB_PUSH_ON_BOOT !== "1") {
    console.info("[db] SKIP_DB_MIGRATE=1 — skipping migrations");
    return;
  }

  const ready = await schemaReady(prisma);
  const hasHistory = await migrationHistoryExists(prisma);
  const announcementsApplied = await tableExists(prisma, "CPTeamMember");
  const migrateLabel = ready
    ? "applying pending Prisma migrations"
    : "first boot — applying Prisma migrations";

  if (process.env.SKIP_DB_MIGRATE !== "1") {
    if (ready && !hasHistory) {
      baselineLegacySchema({ skipAnnouncements: !announcementsApplied });
    }
    const pending = hasHistory ? await pendingMigrations(prisma) : listMigrationDirs();
    if (hasHistory && pending.length === 0) {
      console.info("[db] migrations already applied — skipping prisma migrate deploy");
    } else {
      migrateDeploy(migrateLabel);
    }
  }

  if (process.env.DB_PUSH_ON_BOOT === "1") {
    pushSchema("optional schema sync with prisma db push");
  }

  await ensureEmailTemplateTable(prisma);
  if (process.env.SKIP_TEAM_BACKFILL !== "1") {
    await backfillTeamMembers(prisma);
  }
}

async function ensureAdmin(prisma) {
  if (process.env.SKIP_ADMIN_SEED === "1") {
    console.info("[admin] SKIP_ADMIN_SEED=1 — skipping");
    return;
  }
  const email = (process.env.ADMIN_EMAIL || "").trim();
  const password = process.env.ADMIN_PASSWORD || "";
  const name = (process.env.ADMIN_NAME || "Super Admin").trim();
  if (!email || !password) {
    console.warn("[admin] ADMIN_EMAIL / ADMIN_PASSWORD not set — skipping superadmin");
    return;
  }

  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    console.info("[admin] superadmin already exists — skipping:", email);
    return;
  }
  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.user.create({
    data: {
      email,
      name,
      passwordHash,
      role: "ADMIN",
      status: "ACTIVE",
      adminProfile: { create: {} },
    },
  });
  console.info("[admin] superadmin created:", email);
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("[db] DATABASE_URL is not set");
    process.exit(1);
  }
  const prisma = new PrismaClient();
  try {
    await connectWithRetry(prisma);
    await ensureSchema(prisma);
    await ensureAdmin(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { main };

if (require.main === module) {
  main().catch((error) => {
    console.error("[bootstrap] failed:", error.message || error);
    process.exit(1);
  });
}
