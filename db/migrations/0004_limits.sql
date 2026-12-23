ALTER TABLE "users" ADD COLUMN "storage_limit_mib" bigint;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "file_limit" bigint;--> statement-breakpoint
CREATE UNIQUE INDEX "single_owner" ON "users" USING btree ("role") WHERE "users"."role" = 'owner';
--> statement-breakpoint
UPDATE "users" SET "role" = 'owner' WHERE "id" = (SELECT "id" FROM "users" WHERE "role" = 'admin' ORDER BY "created_at", "id" LIMIT 1);
