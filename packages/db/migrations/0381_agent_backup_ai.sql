ALTER TABLE "agents" ADD COLUMN "backup_model" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "backup_credential_id" uuid;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_backup_credential_id_provider_credentials_id_fk" FOREIGN KEY ("backup_credential_id") REFERENCES "public"."provider_credentials"("id") ON DELETE set null ON UPDATE no action;