-- Which card terminal provider took the payment, so that a return is refunded
-- there even after the shop has switched to another provider. Payments with a
-- reference so far were all SumUp's.
ALTER TABLE sale ADD COLUMN card_provider TEXT;
UPDATE sale SET card_provider = 'sumUpSolo' WHERE card_payment_ref IS NOT NULL;
