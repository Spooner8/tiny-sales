-- How a customer is addressed on invoices and reminders: 'formal' (Sie) or
-- 'informal' (Du). Existing customers keep the formal address they had.
ALTER TABLE customer ADD COLUMN address_form TEXT NOT NULL DEFAULT 'formal'
    CHECK (address_form IN ('formal', 'informal'));

-- Thank-you and signature line for customers addressed informally; empty
-- means the formal lines are used.
ALTER TABLE company_profile ADD COLUMN receipt_thanks_informal TEXT NOT NULL DEFAULT '';
ALTER TABLE company_profile ADD COLUMN receipt_signature_informal TEXT NOT NULL DEFAULT '';

-- Which of the two the receipts at the checkout carry: there is no customer
-- to ask there.
ALTER TABLE company_profile ADD COLUMN checkout_address_form TEXT NOT NULL DEFAULT 'formal'
    CHECK (checkout_address_form IN ('formal', 'informal'));
