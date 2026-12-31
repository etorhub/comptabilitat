ALTER TABLE "ledgers" ADD COLUMN "savings_enabled" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE "ledgers" SET "savings_enabled" = true WHERE EXISTS (
	SELECT 1 FROM "savings_goals" WHERE "savings_goals"."ledger_id" = "ledgers"."id"
);
