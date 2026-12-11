CREATE TABLE "brain_briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"period" text NOT NULL,
	"day" date NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"via" text DEFAULT 'plain' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brain_briefs_period" UNIQUE("org_id","user_id","period","day")
);
--> statement-breakpoint
CREATE TABLE "brain_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"source" text NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"notes" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brain_note_topics" (
	"org_id" uuid NOT NULL,
	"note_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	CONSTRAINT "brain_note_topics_note_id_topic_id_pk" PRIMARY KEY("note_id","topic_id")
);
--> statement-breakpoint
CREATE TABLE "brain_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"scope" text NOT NULL,
	"kind" text NOT NULL,
	"via" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"url" text,
	"summary" text DEFAULT '' NOT NULL,
	"source" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"import_id" uuid,
	"organized_at" timestamp with time zone,
	"organize_skipped" text,
	"resurfaced_at" timestamp with time zone,
	"tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(body, ''))) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brain_topics" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"owner_key" text DEFAULT '' NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brain_topics_key" UNIQUE("org_id","scope","owner_key","kind","key")
);
--> statement-breakpoint
ALTER TABLE "brain_briefs" ADD CONSTRAINT "brain_briefs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_briefs" ADD CONSTRAINT "brain_briefs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_imports" ADD CONSTRAINT "brain_imports_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_imports" ADD CONSTRAINT "brain_imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_note_topics" ADD CONSTRAINT "brain_note_topics_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_note_topics" ADD CONSTRAINT "brain_note_topics_note_id_brain_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."brain_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_note_topics" ADD CONSTRAINT "brain_note_topics_topic_id_brain_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."brain_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_notes" ADD CONSTRAINT "brain_notes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_notes" ADD CONSTRAINT "brain_notes_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brain_topics" ADD CONSTRAINT "brain_topics_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brain_imports_org_id_user_id_index" ON "brain_imports" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "brain_note_topics_topic_id_index" ON "brain_note_topics" USING btree ("topic_id");--> statement-breakpoint
CREATE INDEX "brain_notes_org_id_owner_user_id_created_at_index" ON "brain_notes" USING btree ("org_id","owner_user_id","created_at");--> statement-breakpoint
CREATE INDEX "brain_notes_org_id_scope_created_at_index" ON "brain_notes" USING btree ("org_id","scope","created_at");--> statement-breakpoint
CREATE INDEX "brain_notes_import_id_index" ON "brain_notes" USING btree ("import_id");--> statement-breakpoint
CREATE INDEX "brain_notes_tsv_idx" ON "brain_notes" USING gin ("tsv");