// Takes the screenshots of the help (the GitHub wiki) from the real frontend.
//
//   npm run help:screenshots [-- <output directory>]
//
// Starts the Vite dev server, opens the app in Microsoft Edge with the demo
// backend of mock-backend.js instead of Tauri and saves one PNG per entry of
// SHOTS. Nothing here touches a real database. The default output directory
// is images/ in the wiki clone next to this repository.
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outDir = path.resolve(process.argv[2] ?? path.join(root, "..", "tiny-sales.wiki", "images"));
const PORT = 4180;

/** Shows the demo sale that already has articles in it. */
async function openDemoSale(page) {
  await page.getByText("Frau Muster").first().click();
  await page.locator("table").first().waitFor({ timeout: 5000 });
}

const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

/** The phone page and the customer display talk to the till over HTTP, not through Tauri. */
const phoneArticle = (id, code, name, cents, stock) => ({
  id, code, name, internalNumber: null, totalPriceCents: cents, discountPercent: 0, salePriceCents: cents, stock, reserved: 0,
});

async function setUpPhone(page) {
  await page.addInitScript(() => {
    localStorage.setItem("tiny-sales-phone-token", "demo");
    localStorage.setItem(
      "tiny-sales-phone-cart",
      JSON.stringify({
        label: "Anna",
        items: [
          { articleId: 5, quantity: 2, note: "Name:\nLena", notePreset: "" },
          { articleId: 6, quantity: 3, note: "", notePreset: "" },
        ],
      }),
    );
  });
  await page.route("**/api/phone/session", (route) =>
    route.fulfill(json({ deviceName: "Handy Anna", shopName: "Muster Druck & Design", expiresAt: Date.now() / 1000 + 40000, notePresets: ["Name:", "Datum:"], tapToPay: false })),
  );
  await page.route("**/api/phone/articles", (route) =>
    route.fulfill(
      json([
        phoneArticle(5, "1005", "Stofftasche bedruckt", 1800, 24),
        phoneArticle(6, "1006", "Grusskarte A6", 450, 80),
        phoneArticle(8, "1008", "Tasse weiss", 1650, 32),
      ]),
    ),
  );
}

async function setUpDisplay(page, state) {
  await page.addInitScript(() => localStorage.setItem("tiny-sales-display-token", "demo"));
  await page.route("**/api/display/session", (route) =>
    route.fulfill(json({ shopName: "Muster Druck & Design", logo: null, tillName: "KASSE-1", thanks: "Vielen Dank für Ihren Einkauf" })),
  );
  // Answers at once with the state to show, then lets the display wait.
  let answered = false;
  await page.route("**/api/display/state*", (route) => {
    if (answered) return;
    answered = true;
    return route.fulfill(json({ version: 1, state }));
  });
}

const displayLines = [
  { name: "Stofftasche bedruckt", quantity: 2, unitPriceCents: 1800, totalCents: 3600, note: null, detail: "Name:\nLena" },
  { name: "Grusskarte A6", quantity: 3, unitPriceCents: 450, totalCents: 1350, note: null },
  { name: "Tasse weiss", quantity: 1, unitPriceCents: 1650, totalCents: 1650, note: "statt 18.00" },
];

/**
 * One entry per image. `file` is the name used in the wiki pages; `tab` picks a
 * tab of the settings; `setup` brings the page into the state to show; `clip`
 * is a selector for an element to photograph instead of the whole window.
 */
const SHOTS = [
  { file: "checkout", route: "/", setup: openDemoSale },
  {
    file: "payment",
    route: "/",
    setup: async (page) => {
      await openDemoSale(page);
      await page.getByRole("button", { name: "Bar", exact: true }).click();
      await page.getByRole("button", { name: "Verkauf abschliessen" }).waitFor({ timeout: 5000 });
      // Cash given: the change breakdown shows.
      await page.getByRole("textbox").last().fill("100");
    },
  },
  {
    // F1 over the payment: the help opens at the section for paying.
    file: "help",
    route: "/",
    setup: async (page) => {
      await openDemoSale(page);
      await page.getByRole("button", { name: "Bar", exact: true }).click();
      await page.keyboard.press("F1");
      await page.locator(".help-markdown h2").first().waitFor({ timeout: 15000 });
      await page.waitForTimeout(800);
    },
  },
  {
    // Over an open window (the sale's details) the help must stay usable.
    file: "help-over-window",
    check: true,
    route: "/sales",
    setup: async (page) => {
      await page.getByRole("button", { name: "Details" }).first().click();
      await page.getByRole("columnheader", { name: "Retoure-Menge" }).waitFor({ timeout: 5000 });
      await page.keyboard.press("F1");
      await page.locator(".help-markdown h2").first().waitFor({ timeout: 15000 });
      await page.getByRole("button", { name: "Geräte an der Kasse" }).click();
      await page.getByRole("heading", { name: "Bondrucker", exact: true }).waitFor({ timeout: 15000 });
    },
  },
  {
    file: "variant-chooser",
    // Variants are picked in orders; the checkout lists them one by one.
    route: "/orders/3",
    setup: async (page) => {
      await page.getByPlaceholder(/Artikel suchen/).fill("T-Shirt");
      await page.getByRole("button", { name: "Variante wählen" }).first().click();
      await page.locator(".variant-chooser").waitFor({ timeout: 5000 });
    },
  },
  {
    file: "phone-connect",
    route: "/",
    setup: async (page) => {
      await openDemoSale(page);
      await page.getByRole("button", { name: "Handy verbinden" }).click();
      await page.getByRole("dialog").waitFor({ timeout: 5000 });
    },
  },
  {
    file: "display-connect",
    route: "/",
    setup: async (page) => {
      await openDemoSale(page);
      await page.getByRole("button", { name: "Kundendisplay", exact: true }).click();
      await page.getByRole("dialog").waitFor({ timeout: 5000 });
    },
  },
  {
    file: "sale-return",
    route: "/sales",
    setup: async (page) => {
      await page.getByRole("button", { name: "Details" }).first().click();
      await page.getByRole("columnheader", { name: "Retoure-Menge" }).waitFor({ timeout: 5000 });
      await page.locator("tbody input").last().fill("1").catch(() => {});
    },
  },
  {
    file: "phone",
    route: "/mobile.html",
    viewport: { width: 400, height: 860 },
    before: setUpPhone,
  },
  {
    file: "display-sale",
    route: "/display.html",
    viewport: { width: 1280, height: 800 },
    before: (page) =>
      setUpDisplay(page, {
        kind: "sale",
        lines: displayLines,
        subtotalCents: 6600,
        discountLabel: null,
        discountCents: 0,
        totalCents: 6600,
        payment: { methodLabel: "Bar", givenCents: 10000, changeCents: 3400 },
      }),
  },
  {
    file: "display-idle",
    route: "/display.html",
    viewport: { width: 1280, height: 800 },
    before: (page) => setUpDisplay(page, { kind: "idle" }),
  },
  {
    file: "checkout-note",
    route: "/",
    clip: "table",
    setup: async (page) => {
      await openDemoSale(page);
      // The pencil of the second line (the first one shows its note already).
      await page.locator("table button:has(svg.lucide-pencil)").nth(1).click();
      await page.locator("#cart-note-5").fill("Anna");
    },
  },
  { file: "articles", route: "/articles" },
  { file: "option-groups", route: "/option-groups" },
  { file: "note-presets", route: "/note-presets" },
  {
    file: "labels",
    route: "/labels",
    setup: async (page) => {
      for (const name of ["Tasse weiss", "Grusskarte"]) {
        await page.getByPlaceholder(/Artikel suchen/).fill(name);
        await page.getByRole("button", { name: "Hinzufügen" }).first().click();
      }
      await page.getByPlaceholder(/Artikel suchen/).fill("");
    },
  },
  { file: "customers", route: "/customers" },
  { file: "orders", route: "/orders" },
  { file: "order", route: "/orders/3" },
  { file: "invoices", route: "/invoices" },
  { file: "sales", route: "/sales" },
  { file: "statistics", route: "/statistics" },
  { file: "settings-company", route: "/settings" },
  { file: "settings-documents", route: "/settings", tab: "Belege & Rechnungen" },
  { file: "settings-data", route: "/settings", tab: "Daten" },
  { file: "settings-devices", route: "/settings", tab: "Geräte" },
  { file: "settings-system", route: "/settings", tab: "System" },
];

const server = await createServer({
  root,
  logLevel: "warn",
  server: { port: PORT, strictPort: true, host: "127.0.0.1" },
});
await server.listen();

const browser = await chromium.launch({ channel: "msedge" });
const failures = [];
try {
  await mkdir(outDir, { recursive: true });
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    locale: "de-CH",
    timezoneId: "Europe/Zurich",
  });
  await context.addInitScript({ path: path.join(root, "scripts/screenshots/mock-backend.js") });

  // ONLY=name,name takes just these, handy while adding a shot.
  const only = process.env.ONLY?.split(",");
  for (const shot of SHOTS.filter((s) => !only || only.includes(s.file))) {
    const page = await context.newPage();
    if (shot.viewport) await page.setViewportSize(shot.viewport);
    if (shot.before) await shot.before(page);
    page.on("console", (msg) => {
      if (msg.type() === "warning" && msg.text().startsWith("[mock]")) console.warn(`  ${shot.file}: ${msg.text()}`);
    });
    page.on("pageerror", (err) => failures.push(`${shot.file}: ${err.message}`));
    try {
      await page.goto(`http://127.0.0.1:${PORT}${shot.route}`, { waitUntil: shot.before ? "load" : "networkidle" });
      if (shot.tab) await page.getByRole("tab", { name: shot.tab }).click();
      if (shot.setup) await shot.setup(page);
      // Lets fonts, charts and lists settle, and drops the focus ring.
      await page.waitForTimeout(600);
      await page.mouse.move(0, 0);
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      // A check only drives the app (e.g. that the help works over a window); it has no image.
      if (shot.check) {
        console.log(`ok  ${shot.file} (check)`);
        continue;
      }
      const target = path.join(outDir, `${shot.file}.png`);
      if (shot.clip) await page.locator(shot.clip).first().screenshot({ path: target });
      else await page.screenshot({ path: target });
      console.log(`ok  ${shot.file}`);
    } catch (err) {
      failures.push(`${shot.file}: ${err.message}`);
      if (process.env.DEBUG_DIR) await page.screenshot({ path: path.join(process.env.DEBUG_DIR, `${shot.file}-failed.png`) }).catch(() => {});
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} problem(s):\n- ${failures.join("\n- ")}`);
  process.exitCode = 1;
}
