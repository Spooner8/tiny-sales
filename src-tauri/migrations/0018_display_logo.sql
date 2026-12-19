-- Own image for the customer display, so that it can suit the display's
-- background without changing the logo on the other documents.
ALTER TABLE company_profile ADD COLUMN display_logo TEXT;
