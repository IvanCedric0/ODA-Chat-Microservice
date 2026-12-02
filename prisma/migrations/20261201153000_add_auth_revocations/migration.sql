-- CreateTable
CREATE TABLE "auth_revocations" (
    "kind" VARCHAR(32) NOT NULL,
    "target_id" UUID NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auth_revocations_pkey" PRIMARY KEY ("kind","target_id")
);

-- CreateIndex
CREATE INDEX "auth_revocations_expires_at_idx" ON "auth_revocations"("expires_at");
