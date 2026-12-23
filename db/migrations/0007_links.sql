CREATE TABLE "legacy_files" (
	"name" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"item_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "links" (
	"code" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"destination" text NOT NULL,
	"clicks" bigint DEFAULT 0 NOT NULL,
	"max_clicks" bigint,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "tags" text[];--> statement-breakpoint
ALTER TABLE "legacy_files" ADD CONSTRAINT "legacy_files_owner_id_item_id_items_owner_id_id_fk" FOREIGN KEY ("owner_id","item_id") REFERENCES "public"."items"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "legacy_files_item" ON "legacy_files" USING btree ("owner_id","item_id");--> statement-breakpoint
CREATE INDEX "links_owner" ON "links" USING btree ("owner_id","created_at");