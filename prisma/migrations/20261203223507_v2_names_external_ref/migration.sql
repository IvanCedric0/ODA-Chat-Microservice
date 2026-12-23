/*
  Warnings:

  - A unique constraint covering the columns `[tenant_id,service_name,external_ref]` on the table `topics` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "sender_name" VARCHAR(120);

-- AlterTable
ALTER TABLE "topic_participants" ADD COLUMN     "display_name" VARCHAR(120);

-- AlterTable
ALTER TABLE "topics" ADD COLUMN     "external_ref" VARCHAR(128);

-- CreateIndex
CREATE UNIQUE INDEX "topics_tenant_id_service_name_external_ref_key" ON "topics"("tenant_id", "service_name", "external_ref");
