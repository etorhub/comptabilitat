CREATE TABLE "utilities" (
	"id" serial NOT NULL,
	"ledger_id" integer NOT NULL,
	"category_id" integer NOT NULL,
	"unit" varchar(8),
	"alert_pct" integer DEFAULT 25 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_utilities" PRIMARY KEY("id"),
	CONSTRAINT "uq_utilities_ledger_category" UNIQUE("ledger_id","category_id"),
	CONSTRAINT "fk_utilities_ledger_id_ledgers" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("id") ON DELETE cascade,
	CONSTRAINT "fk_utilities_category_id_categories" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE "utility_bills" (
	"id" serial NOT NULL,
	"transaction_id" integer NOT NULL,
	"quantity" numeric(12, 3),
	"energy_amount" numeric(14, 2),
	"is_one_off" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_utility_bills" PRIMARY KEY("id"),
	CONSTRAINT "uq_utility_bills_transaction_id" UNIQUE("transaction_id"),
	CONSTRAINT "fk_utility_bills_transaction_id_transactions" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE cascade
);
