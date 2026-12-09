DROP INDEX "surface_links_one_per_account";--> statement-breakpoint
ALTER TABLE "surface_links" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "surface_links" ADD CONSTRAINT "surface_links_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "surface_links_one_per_agent" ON "surface_links" USING btree ("user_id","surface","agent_id") WHERE "surface_links"."status" = 'active' and "surface_links"."agent_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "surface_links_one_per_account" ON "surface_links" USING btree ("user_id","surface") WHERE "surface_links"."status" = 'active' and "surface_links"."agent_id" is null;