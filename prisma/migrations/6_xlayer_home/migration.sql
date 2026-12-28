-- X Layer is the home chain: new burn records default to it. Existing records keep the chain they happened on.
ALTER TABLE "BurnRecord" ALTER COLUMN "chain" SET DEFAULT 'xlayer';
