ALTER TABLE "users" ADD COLUMN "founding_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "founding_by_user_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "show_founding_badge" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "founding_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "founding_by_user_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_founding_by_user_id_users_id_fk" FOREIGN KEY ("founding_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_founding_by_user_id_users_id_fk" FOREIGN KEY ("founding_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;