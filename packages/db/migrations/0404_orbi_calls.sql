CREATE TABLE "orbi_call_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"call_id" uuid NOT NULL,
	"turn_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"question" text NOT NULL,
	"answer" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orbi_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"participants" jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_active_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "orbi_calls_orgId_id_unique" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "orbi_call_turns" ADD CONSTRAINT "orbi_call_turns_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orbi_call_turns" ADD CONSTRAINT "orbi_call_turns_org_id_call_id_orbi_calls_org_id_id_fk" FOREIGN KEY ("org_id","call_id") REFERENCES "public"."orbi_calls"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orbi_call_turns" ADD CONSTRAINT "orbi_call_turns_org_id_agent_id_agents_org_id_id_fk" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orbi_calls" ADD CONSTRAINT "orbi_calls_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orbi_calls" ADD CONSTRAINT "orbi_calls_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orbi_calls" ADD CONSTRAINT "orbi_calls_org_id_channel_id_channels_org_id_id_fk" FOREIGN KEY ("org_id","channel_id") REFERENCES "public"."channels"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "orbi_call_turns_call_id_turn_id_agent_id_index" ON "orbi_call_turns" USING btree ("call_id","turn_id","agent_id");--> statement-breakpoint
CREATE INDEX "orbi_call_turns_org_id_call_id_created_at_index" ON "orbi_call_turns" USING btree ("org_id","call_id","created_at");--> statement-breakpoint
CREATE INDEX "orbi_call_turns_agent_id_index" ON "orbi_call_turns" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "orbi_calls_org_id_user_id_channel_id_started_at_index" ON "orbi_calls" USING btree ("org_id","user_id","channel_id","started_at");--> statement-breakpoint
CREATE INDEX "orbi_calls_channel_id_index" ON "orbi_calls" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "orbi_calls_user_id_index" ON "orbi_calls" USING btree ("user_id");