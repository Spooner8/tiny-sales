# Tiny Sales

A lightweight point-of-sale desktop app for small shops, built with Tauri, React and SQLite.

Tiny Sales is made for Switzerland: prices are in CHF, cash amounts are rounded to 5 Rappen, and it supports cash, TWINT and card payments as well as invoices with a QR payment part. It runs fully offline and keeps all data in a local SQLite database.

> **Note:** The user interface is currently available in German only.

## Features

- **Checkout:** add articles with a barcode/QR scanner or by search. Supports per-line and whole-sale discounts, and the unit price of a line can simply be typed over (also above the article's price, e.g. for a custom job; ↺ restores it), works out the change for cash payments by note and coin, and prints receipts in A4 or A5, or directly on a receipt printer. **Verkauf abschliessen** first shows the payment to confirm (total, payment method, cash given and change); only **Verbuchen** books the sale, and **Zurück** still allows changing the payment, e.g. to card when the cash isn't enough. The same applies when an order is billed at the checkout. The receipt is printed as soon as the sale is booked, or with **Quittung drucken** if automatic printing is switched off (in Switzerland a receipt is only required when the customer asks for one); after that, only copies are printed (**Kopie drucken**), marked as such.
- **Open sales:** leave a started sale open and serve another customer in between. Articles in open sales are reserved, and stock is deducted only when the sale is completed.
- **Customers:** a customer needs a first name, a last name or a company, at least one of them; one known by the company only is listed and printed under the company, and letters to it open with `Sehr geehrte Damen und Herren` (Du: `Hallo zusammen`). With their country, the postal code is checked by its format (four digits for CH, LI and AT, five for DE, FR and IT). For Switzerland, Liechtenstein, Germany, Austria, France and Italy, the place is filled in from the postal code as soon as it is typed, and other places sharing that code are offered below the field. A place typed in by hand is never replaced. For other countries, the places of existing customers with the same postal code are offered. Phone numbers typed without spaces are shown formatted for the customer's country (`0791234567` as `079 123 45 67`, `+41791234567` or `0041791234567` as `+41 79 123 45 67`); numbers entered with spaces, slashes or dashes are shown as entered. The search finds a number either way. Each customer is addressed with Sie or Du (**Anrede**, Sie by default). Invoices and reminders follow it in the salutation (`Sehr geehrte Frau Muster` or `Liebe Anna`; without a gender `Guten Tag Anna Muster` or `Guten Tag Anna`; Du without a first name falls back to Sie), in their text and in the thank-you and signature line. Receipts at the checkout follow **Anrede an der Kasse** in the settings instead. Invoices and reminders already issued keep their stored PDF.
- **Customers and orders:** take orders for customers in advance, with a note per line (e.g. the name to print) and a production status (open, material to order, material ordered, ready for production, produced, delivered). Prices are fixed when a line is added; like at the checkout, a line's unit price can be typed over. The article search and the lines show the current stock, for information only (e.g. to estimate delivery times). A product with variants is listed once: **Variante wählen** shows one dropdown per option group, and the values picked find the variant and its article number (what the search narrowed down to, e.g. `Arden*M`, is picked already). A search with `*`, e.g. `Arden*M*Schwarz`, also lists the matching variants themselves below their product, to add them directly. If the product's base article is marked orderable, the dropdowns also offer the values entered for it: a combination that isn't a variant of its own is ordered as the base article with these values, shown on the order line, receipt and invoice (e.g. `Arden - Gelb / M`). An order is billed at the checkout (cash, TWINT, card; also via **Auftrag abrechnen** in the checkout) or, when paid by invoice, by issuing an invoice. Billing books the sale, so it shows in the sales history and statistics and deducts the stock; orders don't reserve stock before that. A billed order stays open under **Aufträge** until it is delivered and paid, or fully returned.
- **Invoices:** a Swiss QR-bill on A4 with the QR payment part (QR reference for a QR-IBAN, creditor reference otherwise). The PDF is created once when the invoice is issued and stored in the database, so it can be opened or saved unchanged at any time later. Invoice numbers have five digits, and the payment reference is built from them. **Rechnungen** lists the invoices with their reference and status and marks overdue ones in the menu. Its search finds a reference as it appears in e-banking, with or without spaces.
- **Reminders:** an overdue invoice gets a payment reminder, then a first and a second dunning letter, each with a new deadline and a QR payment part for what is still owed, stored as a PDF like the invoice. The next one is possible once the deadline has passed. Deadline and fee per dunning letter are set under **Einstellungen → Belege & Rechnungen**; the payment reminder is free. Fees aren't booked as revenue.
- **Articles:** product groups and subgroups, an internal number (also printed on receipts), finishings that can be attached to other articles, promotions and stock levels.
- **Variants:** option groups (**Variantengruppen**) are entered beforehand like product groups, each with its values in a fixed order, e.g. Grösse with S, M, L, XL or Folie with Glitzer, Rot, Blau. **Varianten** next to an article creates variants of it: pick the option groups from a list, tick the values, and every new combination becomes an article of its own (for a product with variants, the values of the existing ones are ticked already and its existing variants are listed greyed out), with its own article number, price, stock and internal number (taken over from the source, but changeable per variant). Values are only picked, never typed, so a colour isn't spelled ten different ways. Group, description, finishings and promotion are copied from the source. An article on its own stays without options and becomes the product's **base article** (Basisartikel), named like the product; created from a variant, the variant keeps its options. A product has one base article at most; one without can get it in the same dialog. The base article never has stock: it is set to 0 when an article becomes one, can't be changed, isn't taken from the Excel file and returns don't add to it. The base article can't be added at the checkout, nor, unless marked **Bestellbar** (off by default), in orders. Marked orderable, it is ordered in values ticked in the article from the product's option groups, e.g. 20 foil colours that aren't articles of their own besides the 4 that are, or only the sizes a shirt is really available in. Both can also be set in the Excel file (see Excel import). The name of a variant is the name without options followed by its values (`T-Shirt Marke X - Rot / M`, with a plain hyphen), so receipts, invoices, labels and statistics show the options. The article list shows under **Variante von** the name without options and the number of the product's Stammartikel: its base article, or else its first article. Afterwards each variant is changed on its own, except for what makes up the names: a changed name without options applies to all articles of the product, and a renamed value renames every article using it. The option groups and their order are set in the base article (↑↓, **Variantengruppe hinzufügen**) and apply to all variants; a new group gives every existing variant the value picked for it, no variants are generated. A variant only changes its values; in the article list it shows the tag **Variante** instead of **Varianten** (unless its product has no base article yet). Two variants with the same values in another order count as the same. All variants of a product have the same option groups; a variant with other ones (from earlier versions, which didn't check this) is flagged in the base article and left out of the choice in orders until it is corrected or taken out. A value in use can't be removed. **Aus dem Produkt lösen** in a variant makes it an article on its own. The base article stays without options and in its product (also in the Excel import): it is where the product is managed. Its article lists the variants; **Streichen** takes one off that no longer exists (it becomes inactive and stays for the sales history), asking whether its combination stays orderable through the base article; **Wieder aufnehmen** takes it up again.
- **Search:** the searches of the lists and the article search at the checkout take `*` as a wildcard, e.g. `Arden*M*Schwarz` finds `Arden - M / Schwarz`.
- **Sales history:** every completed sale, including completed orders with their customer and invoice, with full or partial returns. A sale without a customer can get one assigned afterwards in its details. A return is listed as its own entry with a negative total and the receipt number `R-<receipt number>`, so the list adds up to the net revenue. Receipt numbers have five digits (e.g. `00042`). Returns are refunded in cash, by TWINT, card or bank transfer.
- **Excel import:** under **Einstellungen → Daten**, articles, customers and option groups can be exported to an Excel file (`.xlsx`), which also serves as the template, edited in Excel or LibreOffice and imported again (`.xlsx` or `.ods`), also for changing many entries at once. Before anything is written, the app shows all changes; a file with an error isn't imported at all. Nothing is ever deleted. Each row is one article with its own number and stock. Product subgroups are assigned by the IDs listed on a sheet of the article file. Only a file that keeps the layout of the exported template exactly is imported: the same sheet, the same column headers in the same order starting in A1, and no values in further columns. In the article file, a variant has its name without options in **Name** (the column **Name mit Optionen (automatisch)** shows the full name), the number of an article of its product in **Variante von (Art-Nr.)** (the export writes the Stammartikel's), and its options in **Option 1**, **Option 2**, … as picked from a list (`Farbe: Rot`) on the sheet **Optionen**. A copied row with its number cleared and other options becomes a further variant; a row with **Variante von** but no options is the product's base article. New rows without **Variante von** and with the same name form a new product, one of them without options being its base article; articles that were on their own are joined by referring to one of them, whose row without options makes it the base article. A changed name without options, and the order of the option columns, apply to all variants of the product, also to those not in the file. Clearing **Variante von** and the options takes a variant out of its product; the base article always stays in its product. In the base article's row, **Bestellbar (Basisartikel)** (Ja/Nein, empty = Nein) and **Auf Bestellung (Basisartikel)** set how it can be ordered, e.g. `Grösse: XS, S, M; Textilfarbe: Violett, Grau` (`Grösse: *` for all values of a group); both stay empty for variants. Further option columns (**Option 4**, …) may be added at the end, the only change to the template that is allowed; the export writes as many as the article with the most options needs, at least three. Option groups have one row per group with all values in one cell, separated by commas (values can't contain commas or semicolons); values missing from the file are kept, so they are renamed or removed in the app.
- **Entering many articles at once:** one article import creates whole products, as the rows of a new product belong together by their name, not by numbers that don't exist yet.
  1. Enter the product subgroups in the app (the article file lists their IDs on the sheet **Warenuntergruppen**).
  2. Enter the option groups with all their values, in the app or with their own Excel file. They must exist before the articles are imported.
  3. Export the article file afresh, so the lists of the option columns contain the new values (typing `Grösse: M` works as well).
  4. Add one row per article, leaving **Art-Nr.** and **Variante von** empty and giving all rows of a product the same **Name**: the row without options becomes the base article (its stock is always 0; set **Bestellbar** and **Auf Bestellung** here), each row with options a variant with its own, generated article number. The order of the option columns gives the order in the names (`Arden - M / Schwarz`). Import the file once.

  Two products in the same file need different names, otherwise they become one. All variants of a product need the same option groups. Later variants are added by copying a row of the export, clearing its **Art-Nr.** and changing its options.
- **Receipt printer and cash drawer:** receipts go to one printer per computer: a normal printer through the Windows print dialog (A4 or A5), or a USB receipt printer that prints directly, without the dialog. It is either installed in Windows (with the manufacturer's driver or the Windows driver "Generic / Text Only"; the app sends the printer commands through the print queue unchanged) or reached through a COM port, as some USB printers offer one. It speaks ESC/POS (Epson, Bixolon, Citizen and most receipt printers; logo included) or Star Line Mode (Star Micronics; without logo). Printers that only print graphics, such as the Star TSP100, are not supported; they keep printing through the Windows dialog. Set up under **Einstellungen → Belege & Rechnungen**: the printer for receipts, whether every receipt is printed right after the sale, and for a receipt printer the paper width (80 mm with 48 or 42 characters per line, 58 mm with 32), logo and paper cut. A test page shows whether width and umlauts come out right. After a sale, the checkout shows the receipt as the receipt printer prints it, line for line in the paper width. A cash drawer connected to the receipt printer opens, if set so, when a cash payment is to be confirmed and when a return is refunded in cash, and with **Kassenschublade öffnen** in the checkout. In the sales history, **Kopie auf Bondrucker drucken** prints a sale's receipt again. These settings are saved per computer, as each computer sharing a database has its own printer.
- **Labels:** print QR code labels on configurable label sheets.
- **Statistics:** revenue by day, product group and article.
- **Settings:** four tabs. **Firma**: company details and logo. **Belege & Rechnungen**: receipt printing (normal printer with paper size, or receipt printer with cash drawer), thank-you and signature line for Sie and for Du (left empty, the Du lines take the Sie ones) and the address form at the checkout, VAT rate, IBAN, payment terms and dunning fee. **Daten**: Excel import and export, backup and restore, choice of database. **System**: data sources, colour (red, orange, yellow, green, turquoise, blue, violet or magenta; blue by default), light and dark themes, updates and a test mode with a separate database. Colour, theme, receipt paper size and receipt printer are saved per computer. The colour also applies to the printed receipt and to the icon in the title bar and taskbar while the app runs; the installed shortcuts keep the blue app icon.
- **Updates:** the app updates itself from GitHub releases and backs up the database before its schema changes.

## Getting started

On first launch, open **Einstellungen → Firma** (Settings → Company). Enter your company name, address, VAT number and logo. These details are printed on receipts and stored in the database; the source code contains no company data. Write postal code and city as "8000 Zürich": the QR payment part of invoices needs them separately. Then open **Einstellungen → Belege & Rechnungen**. Prices are always entered including VAT: set the VAT rate there, and receipts and invoices show the VAT contained in the total. A changed rate applies to sales and orders completed from then on; existing receipts and invoices keep theirs. For invoices, also enter the IBAN (or QR-IBAN) and the payment term.

The database is stored in `%APPDATA%\ch.swen-loeffler.tinysales\` by default. You can choose a different location in the settings.

## Development

Prerequisites: [Node.js](https://nodejs.org/), [Rust](https://www.rust-lang.org/tools/install) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your platform.

```sh
npm install
npm run tauri dev     # run the app in development mode
npm run tauri build   # build installers into src-tauri/target/release/bundle/
```

Run the backend tests:

```sh
cd src-tauri
cargo test
```

### Postal code data

The places for postal codes come from [GeoNames](https://www.geonames.org/) (CC BY 4.0) and are stored in `src/data/postalCodes/<country>.json`, one file per country, loaded only when needed. `npm run postal-codes:update` downloads the current data and rewrites these files. It leaves out French CEDEX codes, German codes of companies and authorities, and post office numbers such as "Bern 1". To add a country, add its code to `COUNTRIES` in `scripts/update-postal-codes.mjs` and update the README and the note under **Einstellungen → System**.

### Tech stack

- **Backend:** [Tauri 2](https://tauri.app/), Rust and SQLite via [sqlx](https://github.com/launchbadge/sqlx). The code is organised by feature (`src-tauri/src/features/*`, each with model, repository, service and commands).
- **Frontend:** React and TypeScript, TanStack Query, Router and Table, Tailwind CSS and [Base UI](https://base-ui.com/), with components structured by atomic design (`src/components/{atoms,molecules,organisms,templates}`).

### Database migrations

Migrations live in `src-tauri/migrations` and are applied automatically on startup, each in its own transaction. Before an existing database is migrated, a copy is written next to it (`tiny-sales-before-update-<timestamp>.db`). A database that was already migrated by a newer version of the app is refused rather than used. If the database can't be opened at startup, the app shows the reason instead of its pages and offers what can fix it: installing an update (e.g. when another computer already migrated the shared database), trying again (e.g. once the NAS is reachable), or opening or creating another database.

Rules for new migrations, so updates never break existing data:

- **Never edit a released migration.** sqlx refuses to start on a database whose recorded checksum differs, which would lock users out after the update. Add a new migration instead. The test `released_migrations_are_unchanged` enforces this without a list to maintain: it compares the migrations with every release tag (`v*`), so a migration counts as released as soon as the tag of its release exists. The test needs git and the tags (CI checks out with `fetch-depth: 0`).
- **Prefer additive changes:** new tables, new indexes, `ALTER TABLE … ADD COLUMN` with a `DEFAULT` (or nullable). Existing rows must stay valid.
- **Rebuilding a table** (SQLite can't drop constraints or change column types in place): foreign keys are enforced, so `DROP TABLE` deletes dependent rows through `ON DELETE CASCADE` (e.g. `open_sale` → `open_sale_item`). Start such a migration with `-- no-transaction`, then run `PRAGMA foreign_keys = OFF; BEGIN; …create new table, copy, drop, rename…; PRAGMA foreign_key_check; COMMIT; PRAGMA foreign_keys = ON;`.
- The test `data_of_the_first_release_survives_all_migrations` fills a database of the first release with data and checks that no rows are lost through all migrations. When a migration transforms data, extend it with a check for that.
- Migrations are always checked out with LF line endings (see `.gitattributes`), because the checksum covers the raw bytes.

## Releases and updates

Installed apps check GitHub for a new release at startup (and on demand under **Einstellungen → System**), then download, verify and install it, and restart.

One-time setup:

1. Generate the signing key pair (keep the private key and password safe; without them no further updates can be published):
   ```sh
   npx tauri signer generate -w ~/.tauri/tiny-sales.key
   ```
2. Put the content of `~/.tauri/tiny-sales.key.pub` into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`.
3. Add the repository secrets `TAURI_SIGNING_PRIVATE_KEY` (content of `~/.tauri/tiny-sales.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` under **Settings → Secrets and variables → Actions**.

### Branches

The project uses Gitflow: `main` holds released versions only, `develop` is the integration branch. Work happens on `feature/*` branches off `develop`, urgent fixes for a released version on `hotfix/*` branches off `main`. Only `develop` and `hotfix/*` may be merged into `main` (checked by `.github/workflows/pull-request-main.yml`).

CI (`.github/workflows/ci.yml`) runs for pushes to `feature/*`, `hotfix/*` and `develop`. A pull request shows the run of its last commit. Merging a pull request and pull requests into `main` run no tests again, because their commits were tested on their branch.

Publishing a release:

1. On `develop`, raise the version with `npm run version:patch`, `version:minor` or `version:major`. It updates `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`.
2. Push and merge `develop` into `main` (pull request).
3. Tag the merge commit on `main` and push the tag. From then on, the migrations of this release must not change (see above):
   ```sh
   git checkout main && git pull
   git tag v0.2.0 && git push origin v0.2.0
   ```
4. The workflow `.github/workflows/release.yml` checks that the tag is on `main` and matches the version, builds and signs the installer, and creates a draft release with `latest.json`. Check the draft and publish it. Only then do installed apps see the update.
5. Nothing to merge back: `.github/workflows/sync-develop.yml` moves `develop` forward to `main` after every merge into `main`, so the next pull request into `main` is up to date. If `develop` got commits of its own in the meantime, that workflow fails and `main` has to be merged into `develop` by hand (`git checkout develop && git pull && git merge main && git push`).

Hotfixes start with `git checkout -b hotfix/0.2.1 main`, bump the patch version, and are merged into `main`. If `develop` has moved on since the last release, merge `main` into `develop` by hand afterwards (see step 5).

Local release builds (`npm run tauri build`) also sign the updater artifacts, so set `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in the environment first.

## License

Licensed under the [Apache License 2.0](LICENSE). See also [NOTICE](NOTICE).

Bundled libraries and fonts keep their own licenses; for example, the Montserrat font is licensed under the SIL Open Font License 1.1. The postal code data comes from [GeoNames](https://www.geonames.org/) and is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
