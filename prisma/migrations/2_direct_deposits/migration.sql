-- Direct deposits to the company wallet: sender + log position on deposits, and linked wallets.
ALTER TABLE "Deposit" ADD COLUMN "logIndex" INTEGER NOT NULL DEFAULT -1;
ALTER TABLE "Deposit" ADD COLUMN "fromAddress" TEXT;

DROP INDEX "Deposit_network_txHash_address_key";
CREATE UNIQUE INDEX "Deposit_network_txHash_address_logIndex_key" ON "Deposit"("network", "txHash", "address", "logIndex");

CREATE TABLE "LinkedWallet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LinkedWallet_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LinkedWallet_address_key" ON "LinkedWallet"("address");
CREATE INDEX "LinkedWallet_userId_idx" ON "LinkedWallet"("userId");

ALTER TABLE "LinkedWallet" ADD CONSTRAINT "LinkedWallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
