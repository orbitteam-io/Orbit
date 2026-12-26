ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_org_id_id_unique" UNIQUE("org_id","id");--> statement-breakpoint
CREATE TABLE "crm_contacts" (
	"org_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"tags" text[] NOT NULL,
	"plan" text NOT NULL,
	"payment" text NOT NULL,
	"agent_ids" uuid[] NOT NULL,
	CONSTRAINT "crm_contacts_org_id_id_pk" PRIMARY KEY("org_id","id")
);
--> statement-breakpoint
CREATE TABLE "file_links" (
	"org_id" uuid NOT NULL,
	"artifact_id" uuid PRIMARY KEY NOT NULL,
	"digest" text NOT NULL,
	"issuer" text NOT NULL,
	"version" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "file_links_digest_unique" UNIQUE("digest")
);
--> statement-breakpoint
CREATE TABLE "orbi_voices" (
	"org_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"language" text NOT NULL,
	"speaker" text NOT NULL,
	CONSTRAINT "orbi_voices_agent_id_language_pk" PRIMARY KEY("agent_id","language")
);
--> statement-breakpoint
CREATE TABLE "routine_calendars" (
	"org_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"digest" text NOT NULL,
	CONSTRAINT "routine_calendars_org_id_user_id_pk" PRIMARY KEY("org_id","user_id"),
	CONSTRAINT "routine_calendars_digest_unique" UNIQUE("digest")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "share_vitals" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_states" ADD COLUMN "previous_composio_account_id" text;--> statement-breakpoint
ALTER TABLE "telegram_updates" ADD COLUMN "message_thread_id" bigint;--> statement-breakpoint
ALTER TABLE "telegram_updates" ADD COLUMN "document_file_id" text;--> statement-breakpoint
ALTER TABLE "telegram_updates" ADD COLUMN "edit_date" bigint;--> statement-breakpoint
ALTER TABLE "routines" ADD COLUMN "preflight" text;--> statement-breakpoint
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_links" ADD CONSTRAINT "file_links_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_links" ADD CONSTRAINT "file_links_workspace_fk" FOREIGN KEY ("org_id","artifact_id") REFERENCES "public"."artifacts"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orbi_voices" ADD CONSTRAINT "orbi_voices_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orbi_voices" ADD CONSTRAINT "orbi_voices_workspace_fk" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routine_calendars" ADD CONSTRAINT "routine_calendars_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_preflight_check" CHECK ("routines"."preflight" in ('new(channel.messages)', 'new(channel.posts)'));