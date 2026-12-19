-- The card terminal's reference of a payment (SumUp: client_transaction_id),
-- so that a return can refund it at the terminal's provider.
ALTER TABLE sale ADD COLUMN card_payment_ref TEXT;
