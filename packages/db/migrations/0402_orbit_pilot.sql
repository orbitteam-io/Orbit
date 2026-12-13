CREATE TABLE "orbit_records" (
	"org_id" uuid NOT NULL,
	"area" text NOT NULL,
	"key" text NOT NULL,
	"owner_id" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orbit_records_org_id_area_key_pk" PRIMARY KEY("org_id","area","key")
);
--> statement-breakpoint
ALTER TABLE "orbi_copies" ADD COLUMN "process" jsonb;--> statement-breakpoint
ALTER TABLE "orbit_records" ADD CONSTRAINT "orbit_records_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orbit_records_by_owner" ON "orbit_records" USING btree ("org_id","area","owner_id");