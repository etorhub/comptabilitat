CREATE TABLE "savings_goals" (
	"id" serial NOT NULL,
	"ledger_id" integer NOT NULL,
	"month" varchar(7) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_savings_goals" PRIMARY KEY("id"),
	CONSTRAINT "uq_savings_goals_ledger_month" UNIQUE("ledger_id","month"),
	CONSTRAINT "fk_savings_goals_ledger_id_ledgers" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE "savings_challenges" (
	"id" serial NOT NULL,
	"ledger_id" integer NOT NULL,
	"month" varchar(7) NOT NULL,
	"category_id" integer NOT NULL,
	"limit_amount" numeric(14, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_savings_challenges" PRIMARY KEY("id"),
	CONSTRAINT "uq_savings_challenges_ledger_month_category" UNIQUE("ledger_id","month","category_id"),
	CONSTRAINT "fk_savings_challenges_ledger_id_ledgers" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("id") ON DELETE cascade,
	CONSTRAINT "fk_savings_challenges_category_id_categories" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE "savings_stamps" (
	"id" serial NOT NULL,
	"ledger_id" integer NOT NULL,
	"month" varchar(7) NOT NULL,
	"goal" numeric(14, 2) NOT NULL,
	"saved" numeric(14, 2) NOT NULL,
	"challenges_met" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_savings_stamps" PRIMARY KEY("id"),
	CONSTRAINT "uq_savings_stamps_ledger_month" UNIQUE("ledger_id","month"),
	CONSTRAINT "fk_savings_stamps_ledger_id_ledgers" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("id") ON DELETE cascade
);
