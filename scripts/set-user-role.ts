/**
 * 設定使用者權限角色（見src/lib/auth/permissions.ts）。
 *
 *   npx tsx scripts/set-user-role.ts <email> <member|admin>
 *
 * 對正式站：DATABASE_URL="<production>" npx tsx scripts/set-user-role.ts you@example.com admin
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma";

async function main() {
  const [email, role] = process.argv.slice(2);
  if (!email || (role !== "member" && role !== "admin")) {
    console.error("用法：npx tsx scripts/set-user-role.ts <email> <member|admin>");
    process.exitCode = 1;
    return;
  }
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  if (!user) {
    console.error(`找不到使用者 ${email}（要先在網站註冊）`);
    process.exitCode = 1;
    return;
  }
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  console.log(`${email}: ${user.role} → ${role}`);
}

main().finally(() => prisma.$disconnect());
