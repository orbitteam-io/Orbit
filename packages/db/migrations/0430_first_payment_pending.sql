ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "first_payment_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "organizations" SET "first_payment_pending" = true
WHERE "standing" = 'hold' AND "standing_reason" = 'payment';
