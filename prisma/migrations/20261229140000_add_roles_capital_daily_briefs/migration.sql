-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('member', 'admin');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "role" "UserRole" NOT NULL DEFAULT 'member',
ADD COLUMN     "total_capital" DECIMAL(16,0);

-- CreateTable
CREATE TABLE "daily_briefs" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "brief_date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "content" JSONB,
    "facts" JSONB NOT NULL,
    "issues" JSONB,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_briefs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "daily_briefs_user_id_brief_date_key" ON "daily_briefs"("user_id", "brief_date");

-- AddForeignKey
ALTER TABLE "daily_briefs" ADD CONSTRAINT "daily_briefs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
