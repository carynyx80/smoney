-- Beta airdrop: post submissions.
CREATE TYPE "PostSubmissionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "PostSubmission" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "status" "PostSubmissionStatus" NOT NULL DEFAULT 'PENDING',
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PostSubmission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PostSubmission_url_key" ON "PostSubmission"("url");
CREATE INDEX "PostSubmission_userId_createdAt_idx" ON "PostSubmission"("userId", "createdAt");
CREATE INDEX "PostSubmission_status_createdAt_idx" ON "PostSubmission"("status", "createdAt");

ALTER TABLE "PostSubmission" ADD CONSTRAINT "PostSubmission_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
