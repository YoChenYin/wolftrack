-- CreateTable
CREATE TABLE "kr_market_daily" (
    "id" BIGSERIAL NOT NULL,
    "trade_date" DATE NOT NULL,
    "margin_kospi" BIGINT,
    "margin_kosdaq" BIGINT,
    "kospi_close" DECIMAL(12,2),
    "kosdaq_close" DECIMAL(12,2),
    "kospi_market_cap" BIGINT,
    "kosdaq_market_cap" BIGINT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kr_market_daily_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "kr_market_daily_trade_date_key" ON "kr_market_daily"("trade_date");
