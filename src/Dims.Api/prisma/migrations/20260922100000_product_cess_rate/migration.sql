-- Compensation cess, where the HSN attracts any.
--
-- Null means none, which is the answer for every instrument DIMS moves. The
-- challan has always carried the column; until now it carried a hardcoded
-- zero, and a challan that proves the cess is nil is evidence where a challan
-- that assumes it is a guess that happens to be right.
ALTER TABLE "Product" ADD COLUMN     "cessRate" DECIMAL(5,2);
