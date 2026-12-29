/**
 * 重設使用者密碼（網站目前沒有「忘記密碼」流程）。只更新passwordHash，其他資料不動。
 * 新密碼在終端機互動輸入，不會顯示、也不會留在shell history。
 *
 *   npx tsx scripts/reset-password.ts <email>
 *
 * 對正式站：先設好DATABASE_URL環境變數再執行（會蓋過.env）。
 * 注意：session是無狀態JWT，重設密碼不會登出已登入的裝置。
 */
import "dotenv/config";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";

// 跟src/lib/auth/password.ts、actions.ts一致（password.ts有server-only，腳本不能直接import）
const SALT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 8;

function askHidden(question: string): Promise<string> {
  process.stdout.write(question);
  const muted = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = createInterface({ input: process.stdin, output: muted, terminal: true });
  return new Promise((resolve, reject) => {
    let answered = false;
    rl.on("close", () => {
      process.stdout.write("\n");
      if (!answered) reject(new Error("已取消，密碼沒有變更"));
    });
    rl.question("", (answer) => {
      answered = true;
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) throw new Error("用法：npx tsx scripts/reset-password.ts <email>");
  if (!process.stdin.isTTY) throw new Error("請直接在終端機執行，才能隱藏輸入密碼");

  console.log(`資料庫：${new URL(process.env.DATABASE_URL ?? "").hostname}`);
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new Error(`這個資料庫找不到使用者 ${email}`);

  const password = await askHidden(`${email} 的新密碼（至少${MIN_PASSWORD_LENGTH}碼，輸入時不會顯示）：`);
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`密碼至少需要${MIN_PASSWORD_LENGTH}碼`);
  if ((await askHidden("再輸入一次：")) !== password) throw new Error("兩次輸入不一致，密碼沒有變更");

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
  console.log("密碼已重設，可以用新密碼登入了");
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
