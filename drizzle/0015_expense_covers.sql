CREATE TABLE "expense_covers" (
	"id" serial NOT NULL,
	"expense_id" integer NOT NULL,
	"income_id" integer NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_expense_covers" PRIMARY KEY("id"),
	CONSTRAINT "uq_expense_covers_expense_income" UNIQUE("expense_id","income_id"),
	CONSTRAINT "fk_expense_covers_expense_id_transactions" FOREIGN KEY ("expense_id") REFERENCES "transactions"("id") ON DELETE cascade,
	CONSTRAINT "fk_expense_covers_income_id_transactions" FOREIGN KEY ("income_id") REFERENCES "transactions"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX "ix_expense_covers_income_id" ON "expense_covers" USING btree ("income_id");
