CREATE TABLE "whatsapp_agent_keys" (
	"link_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"key_ciphertext" text NOT NULL,
	"key_wrapped_data_key" text NOT NULL,
	"key_kek_id" text NOT NULL,
	"key_hint" text NOT NULL,
	"next_offset" integer,
	"creator_id" text,
	"poll_until" timestamp with time zone,
	"paused_until" timestamp with time zone,
	"last_failure" text,
	"failures" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp_agent_keys" ADD CONSTRAINT "whatsapp_agent_keys_link_id_surface_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."surface_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_agent_keys" ADD CONSTRAINT "whatsapp_agent_keys_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_agent_keys" ADD CONSTRAINT "whatsapp_agent_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_agent_keys_poll_until_index" ON "whatsapp_agent_keys" USING btree ("poll_until");--> statement-breakpoint
CREATE INDEX "whatsapp_agent_keys_user_id_index" ON "whatsapp_agent_keys" USING btree ("user_id");