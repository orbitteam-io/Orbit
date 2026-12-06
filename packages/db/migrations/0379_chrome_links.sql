CREATE TABLE "chrome_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"code_hash" text,
	"code_expires_at" timestamp with time zone,
	"token_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "chrome_links" ADD CONSTRAINT "chrome_links_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chrome_links" ADD CONSTRAINT "chrome_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chrome_links_code_hash" ON "chrome_links" USING btree ("code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "chrome_links_token_hash" ON "chrome_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "chrome_links_org_user" ON "chrome_links" USING btree ("org_id","user_id");