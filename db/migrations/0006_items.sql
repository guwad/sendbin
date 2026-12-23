CREATE TABLE "items" (
	"owner_id" text NOT NULL,
	"id" text NOT NULL,
	"parent" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"size" bigint NOT NULL,
	"time" bigint NOT NULL,
	"star" boolean DEFAULT false NOT NULL,
	"trash" boolean DEFAULT false NOT NULL,
	"legacy_public" boolean DEFAULT false NOT NULL,
	"share" text,
	"share_expires_at" bigint,
	"max_views" bigint,
	"views" bigint,
	"domain" text,
	"password_hash" text,
	"embed_mode" text,
	"embed" jsonb,
	"blob" text,
	CONSTRAINT "items_owner_id_id_pk" PRIMARY KEY("owner_id","id"),
	CONSTRAINT "items_share_unique" UNIQUE("share")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "revision" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "items_listing" ON "items" USING btree ("owner_id","parent");--> statement-breakpoint
CREATE INDEX "items_blob" ON "items" USING btree ("owner_id","blob");