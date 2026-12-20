// Stands in for the Tauri backend while the help screenshots are taken in a
// plain browser (see take-screenshots.mjs). Everything here is made-up demo
// data: no real database, company or customer is ever touched.
//
// Runs inside the page before the app loads (Playwright addInitScript), so it
// must be plain browser JavaScript without imports.
(() => {
  const NOW = new Date();
  // The database stores UTC timestamps as "YYYY-MM-DD HH:MM:SS".
  const daysAgo = (days, hour = 10, minute = 15) => {
    const d = new Date(NOW);
    d.setDate(d.getDate() - days);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString().slice(0, 19).replace("T", " ");
  };
  const dateOnly = (days) => daysAgo(days).slice(0, 10);

  // --- Master data -------------------------------------------------------
  const productGroups = [
    { id: 1, name: "Textilien", active: true },
    { id: 2, name: "Druck & Papier", active: true },
    { id: 3, name: "Geschenke", active: true },
  ];
  const productSubgroups = [
    { id: 1, productGroupId: 1, name: "T-Shirts", active: true },
    { id: 2, productGroupId: 1, name: "Taschen", active: true },
    { id: 3, productGroupId: 2, name: "Karten", active: true },
    { id: 4, productGroupId: 2, name: "Plakate", active: true },
    { id: 5, productGroupId: 3, name: "Tassen", active: true },
  ];
  const optionGroups = [
    {
      id: 1,
      name: "Grösse",
      active: true,
      values: ["S", "M", "L", "XL"].map((value, i) => ({ id: 10 + i, value, articleCount: 2 })),
    },
    {
      id: 2,
      name: "Farbe",
      active: true,
      values: ["Rot", "Blau", "Schwarz"].map((value, i) => ({ id: 20 + i, value, articleCount: 2 })),
    },
  ];
  const notePresets = [
    { id: 1, text: "Name:", active: true },
    { id: 2, text: "Beschriftung:", active: true },
    { id: 3, text: "Datum:", active: true },
  ];

  const article = (id, name, subId, price, stock, extra = {}) => {
    const sub = productSubgroups.find((s) => s.id === subId);
    return {
      id,
      code: String(1000 + id),
      name,
      productGroupId: sub.productGroupId,
      productSubgroupId: subId,
      internalNumber: null,
      description: null,
      isFinishing: false,
      priceCents: price,
      stock,
      active: true,
      discontinued: false,
      favoritePosition: null,
      createdAt: daysAgo(60),
      updatedAt: daysAgo(10),
      components: [],
      totalPriceCents: price,
      discountPercent: 0,
      salePriceCents: price,
      variantGroupId: null,
      variantBaseName: null,
      variantOriginCode: null,
      options: [],
      baseOrderable: false,
      baseOfferedOptions: [],
      ...extra,
    };
  };
  const opt = (groupId, valueId) => {
    const group = optionGroups.find((g) => g.id === groupId);
    return {
      optionGroupId: groupId,
      optionGroupName: group.name,
      optionValueId: valueId,
      value: group.values.find((v) => v.id === valueId).value,
    };
  };
  const variant = (id, size, color) =>
    article(id, `T-Shirt Classic - ${color[1]} / ${size[1]}`, 1, 2500, 12 - id, {
      variantGroupId: 1,
      variantBaseName: "T-Shirt Classic",
      variantOriginCode: "1001",
      options: [opt(1, size[0]), opt(2, color[0])],
    });

  const articles = [
    article(1, "T-Shirt Classic", 1, 2500, 0, {
      variantGroupId: 1,
      variantBaseName: "T-Shirt Classic",
      variantOriginCode: "1001",
      favoritePosition: 1,
    }),
    variant(2, [11, "M"], [20, "Rot"]),
    variant(3, [12, "L"], [20, "Rot"]),
    variant(4, [11, "M"], [21, "Blau"]),
    article(5, "Stofftasche bedruckt", 2, 1800, 24, { internalNumber: "ST-05", favoritePosition: 2 }),
    article(6, "Grusskarte A6", 3, 450, 80, { favoritePosition: 3 }),
    article(7, "Plakat A3", 4, 1200, 15, { favoritePosition: 4 }),
    article(8, "Tasse weiss", 5, 1650, 32, { favoritePosition: 5 }),
    article(9, "Tasse mit Foto", 5, 2400, 9, { internalNumber: "TA-09", isFinishing: false }),
    article(10, "Aufbügel-Motiv", 1, 800, 40, { isFinishing: true }),
    article(11, "Geschenkkarte 50", 3, 5000, 20),
    article(12, "Notizbuch A5", 3, 1450, 0, { discontinued: true }),
  ];
  const art = (id) => articles.find((a) => a.id === id);

  const customers = [
    ["Anna", "Muster", null, "Bahnhofstrasse 12", "8000", "Zürich", "079 123 45 67", "anna.muster@example.com", "female", "formal"],
    ["Beat", "Keller", "Keller Sport GmbH", "Industriestrasse 5", "6003", "Luzern", "041 555 12 34", "info@keller-sport.example", "male", "formal"],
    ["Carla", "Rossi", null, "Via Nassa 3", "6900", "Lugano", "091 555 98 76", "carla.rossi@example.com", "female", "informal"],
    ["Dario", "Meier", "Musikverein Seetal", "Dorfplatz 1", "5600", "Lenzburg", "062 555 44 33", "verein@seetal.example", "male", "formal"],
  ].map((c, i) => ({
    id: i + 1,
    firstName: c[0],
    lastName: c[1],
    company: c[2],
    street: c[3],
    postalCode: c[4],
    city: c[5],
    country: "CH",
    phone: c[6],
    mobile: null,
    email: c[7],
    gender: c[8],
    addressForm: c[9],
    note: null,
    additionalInfo: null,
    active: true,
    createdAt: daysAgo(90),
    updatedAt: daysAgo(30),
  }));
  const customerName = (c) => `${c.firstName} ${c.lastName}`.trim();

  const companyProfile = {
    name: "Muster Druck & Design",
    street: "Beispielweg 7",
    postalCity: "8000 Zürich",
    phone: "044 000 00 00",
    website: "www.example.ch",
    vatNumber: "CHE-000.000.000 MWST",
    receiptThanks: "Vielen Dank für Ihren Einkauf!",
    receiptSignature: "Ihr Team von Muster Druck & Design",
    receiptThanksInformal: "Danke dir für deinen Einkauf!",
    receiptSignatureInformal: "Dein Team von Muster Druck & Design",
    checkoutAddressForm: "formal",
    logo: null,
    logoMark: null,
    displayLogo: null,
    iban: "CH44 3199 9123 0008 8901 2",
    invoicePaymentDays: 30,
    vatRatePercent: 8.1,
    reminderPaymentDays: 10,
    reminderFeeCents: 1000,
  };

  // --- Sales, orders, invoices --------------------------------------------
  const emptyDiscount = { kind: "none", input: "", cumulative: false };
  const noDiscount = { kind: "none", input: "" };
  const openSales = [
    {
      id: "demo-open-1",
      number: 1,
      label: "Frau Muster",
      discount: emptyDiscount,
      pickupNumber: "17",
      createdAt: daysAgo(0, 9, 40),
      updatedAt: daysAgo(0, 9, 45),
      items: [
        { articleId: 2, quantity: 1, discount: noDiscount, note: "Lena", notePreset: "Name:" },
        { articleId: 5, quantity: 2, discount: noDiscount, note: "", notePreset: "" },
        { articleId: 6, quantity: 3, discount: noDiscount, note: "", notePreset: "" },
      ],
    },
    {
      id: "demo-open-2",
      number: 2,
      label: null,
      discount: emptyDiscount,
      pickupNumber: "",
      createdAt: daysAgo(0, 9, 50),
      updatedAt: daysAgo(0, 9, 52),
      items: [{ articleId: 8, quantity: 1, discount: noDiscount, note: "", notePreset: "" }],
    },
  ];

  const saleItem = (articleId, quantity, note = null) => {
    const a = art(articleId);
    return {
      articleId,
      articleCode: a.code,
      articleName: a.name,
      articleInternalNumber: a.internalNumber,
      quantity,
      listPriceCents: a.priceCents,
      unitPriceCents: a.priceCents,
      articleDiscountPercent: 0,
      lineDiscountKind: null,
      lineDiscountValue: null,
      lineTotalCents: a.priceCents * quantity,
      discountCents: 0,
      note,
    };
  };
  const makeSale = (id, days, hour, method, items, extra = {}) => {
    const total = items.reduce((sum, i) => sum + i.lineTotalCents, 0);
    return {
      sale: {
        id,
        cardPaymentRef: null,
        cardProvider: null,
        timestamp: daysAgo(days, hour, 20),
        paymentMethod: method,
        status: "completed",
        subtotalCents: total,
        discountCents: 0,
        discountPercent: null,
        discountKind: null,
        discountCumulative: null,
        totalCents: total,
        pickupNumber: null,
        cashGivenCents: method === "Cash" ? Math.ceil(total / 1000) * 1000 : null,
        changeCents: method === "Cash" ? Math.ceil(total / 1000) * 1000 - total : null,
        vatRatePercent: 8.1,
        vatCents: Math.round((total * 8.1) / 108.1),
        label: null,
        customerOrderId: null,
        customerId: null,
        customerName: null,
        customerCompany: null,
        invoiceId: null,
        invoicePaidOn: null,
        ...extra,
      },
      items,
    };
  };
  const sales = [
    makeSale(42, 0, 9, "Cash", [saleItem(6, 3), saleItem(8, 1)]),
    makeSale(41, 0, 8, "Twint", [saleItem(5, 2)]),
    makeSale(40, 1, 16, "Card", [saleItem(2, 1, "Name:\nTim"), saleItem(7, 1)]),
    makeSale(39, 1, 11, "Cash", [saleItem(9, 2)]),
    makeSale(38, 2, 14, "Card", [saleItem(11, 1)]),
    makeSale(37, 3, 10, "Cash", [saleItem(6, 5), saleItem(5, 1)]),
    makeSale(36, 4, 15, "Twint", [saleItem(8, 2), saleItem(3, 1)]),
  ];
  const saleById = (id) => sales.find((s) => s.sale.id === id) ?? sales[0];

  const orderItem = (id, articleId, quantity, note, options = null) => {
    const a = art(articleId);
    return {
      id,
      articleId,
      articleCode: a.code,
      articleName: a.name,
      articleInternalNumber: a.internalNumber,
      quantity,
      listPriceCents: a.priceCents,
      salePriceCents: a.priceCents,
      articleDiscountPercent: 0,
      discount: null,
      unitPriceCents: a.priceCents,
      note,
      options,
    };
  };
  const makeOrder = (id, customerId, status, items, extra = {}) => {
    const c = customers.find((x) => x.id === customerId);
    const subtotal = items.reduce((sum, i) => sum + i.unitPriceCents * i.quantity, 0);
    return {
      id,
      customerId,
      customerName: customerName(c),
      customerCompany: c.company,
      status,
      paymentMethod: "Invoice",
      discount: null,
      saleId: null,
      invoiceId: null,
      invoicePaidOn: null,
      done: false,
      note: null,
      createdAt: daysAgo(8 - id),
      updatedAt: daysAgo(2),
      items,
      subtotalCents: subtotal,
      discountCents: 0,
      totalCents: subtotal,
      ...extra,
    };
  };
  const orders = [
    makeOrder(
      3,
      4,
      "ready_for_production",
      [orderItem(31, 2, 12, "Vereinsname auf Brust"), orderItem(32, 3, 8, "Name:\nMax Muster")],
      { note: "Lieferung bis 20.12." },
    ),
    makeOrder(2, 2, "material_ordered", [orderItem(21, 5, 30, null), orderItem(22, 8, 20, "Logo Keller Sport")]),
    makeOrder(1, 1, "delivered", [orderItem(11, 7, 2, null)], { saleId: 40, invoiceId: 1, done: false }),
  ];

  const invoiceOverview = (id, orderId, customerId, status, total, extra = {}) => {
    const c = customers.find((x) => x.id === customerId);
    return {
      id,
      reference: `00 00000 0000${id} 00000 00000 0000${id}`.slice(0, 31),
      referenceSearch: `00000000000${id}`,
      saleId: 40 + id,
      orderId,
      customerName: customerName(c),
      customerCompany: c.company,
      orderStatus: "delivered",
      createdAt: daysAgo(40 - id * 10),
      dueDate: dateOnly(10 - id * 10),
      paidOn: status === "paid" ? dateOnly(2) : null,
      totalCents: total,
      refundedCents: 0,
      feesCents: 0,
      outstandingCents: status === "paid" ? 0 : total,
      reminderLevel: status === "overdue" ? 1 : 0,
      status,
      canRemind: status === "overdue",
      cancelledAt: null,
      canCancel: status === "open",
      ...extra,
    };
  };
  const invoices = [
    invoiceOverview(3, 3, 4, "open", 63600),
    invoiceOverview(2, 2, 2, "overdue", 77400),
    invoiceOverview(1, 1, 1, "paid", 2400),
  ];

  // --- Settings --------------------------------------------------------------
  const printerSettings = {
    enabled: false,
    connection: "WindowsPrinter",
    printerName: "",
    serialPort: "",
    protocol: "EscPos",
    charactersPerLine: 48,
    printLogo: true,
    cutPaper: true,
    printAutomatically: false,
    cashDrawer: false,
    drawerPin: "Pin2",
    openDrawerOnCash: true,
  };
  const cardTerminal = {
    provider: "none",
    ready: false,
    offers: null,
    refundProviders: [],
    storedTerminals: [],
  };
  const nowSeconds = Math.floor(NOW.getTime() / 1000);
  const phoneLink = "http://192.168.1.20:47800/mobile.html#pair=demo-code";
  const sharing = {
    enabled: true,
    running: true,
    error: null,
    computerName: "KASSE-1",
    port: 47800,
    addresses: [{ adapter: "WLAN", ip: "192.168.1.20", phoneUrl: phoneLink }],
    computerCode: { code: "482 915", expiresAt: nowSeconds + 540 },
    devices: [
      { id: "d1", kind: "phone", name: "Handy Anna", pairedAt: nowSeconds - 3600, lastActiveAt: nowSeconds - 120, expiresAt: nowSeconds + 40000, tillName: null },
      { id: "d2", kind: "computer", name: "KASSE-2", pairedAt: nowSeconds - 86400, lastActiveAt: nowSeconds - 60, expiresAt: null, tillName: null },
      { id: "d3", kind: "display", name: "Kundendisplay", pairedAt: nowSeconds - 7200, lastActiveAt: nowSeconds - 30, expiresAt: null, tillName: "KASSE-1" },
    ],
  };

  const revenueByDay = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(NOW);
    d.setDate(d.getDate() - i);
    revenueByDay.push({ day: d.toISOString().slice(0, 10), totalCents: 8000 + ((i * 7919) % 14000) });
  }
  const revenueByGroup = [
    { productGroupId: 1, productGroupName: "Textilien", totalCents: 88500 },
    { productGroupId: 2, productGroupName: "Druck & Papier", totalCents: 41200 },
    { productGroupId: 3, productGroupName: "Geschenke", totalCents: 63400 },
  ];
  const revenueByArticle = [
    { articleId: 2, articleName: "T-Shirt Classic - Rot / M", totalCents: 42500 },
    { articleId: 8, articleName: "Tasse weiss", totalCents: 33000 },
    { articleId: 11, articleName: "Geschenkkarte 50", totalCents: 30000 },
    { articleId: 5, articleName: "Stofftasche bedruckt", totalCents: 25200 },
    { articleId: 6, articleName: "Grusskarte A6", totalCents: 18000 },
  ];

  // --- Command table -----------------------------------------------------------
  const listEntry = (s) => ({
    saleId: s.sale.id,
    returnId: null,
    timestamp: s.sale.timestamp,
    paymentMethod: s.sale.paymentMethod,
    totalCents: s.sale.totalCents,
    pickupNumber: s.sale.pickupNumber,
    customerName: s.sale.customerName,
    customerCompany: s.sale.customerCompany,
    invoiceId: s.sale.invoiceId,
    invoicePaidOn: s.sale.invoicePaidOn,
  });

  const commands = {
    get_remote_status: () => ({
      connected: false,
      online: false,
      address: null,
      mainName: null,
      error: null,
      revoked: false,
    }),
    get_database_error: () => null,
    get_db_path: () => "C:\\Users\\Demo\\AppData\\Roaming\\ch.swen-loeffler.tinysales\\tiny-sales.db",
    get_test_mode: () => false,
    get_company_profile: () => companyProfile,
    list_product_groups: () => productGroups,
    list_product_subgroups: () => productSubgroups,
    list_option_groups: () => optionGroups,
    list_note_presets: () => notePresets,
    list_articles: () => articles,
    list_customers: () => customers,
    list_open_sales: () => openSales,
    list_sales: () => sales.map(listEntry),
    get_sale: (a) => saleById(a.id ?? a.saleId),
    list_sale_returns: () => [],
    list_customer_orders: () => orders,
    get_customer_order: (a) => orders.find((o) => o.id === (a.id ?? a.orderId)) ?? orders[0],
    list_invoices: () => invoices,
    list_label_templates: () => [
      {
        id: 1,
        name: "Avery 3657 (48.5 × 25.4 mm)",
        paperSize: "A4",
        orientation: "portrait",
        columns: 4,
        rows: 10,
        labelWidthMm: 48.5,
        labelHeightMm: 25.4,
        gapXMm: 0,
        gapYMm: 0,
        marginXMm: 8,
        marginYMm: 21.5,
        active: true,
      },
    ],
    list_card_payments: () => [],
    list_card_refunds: () => [],
    list_receipt_printer_ports: () => ({ printers: ["Microsoft Print to PDF"], serialPorts: [] }),
    get_receipt_printer_settings: () => printerSettings,
    get_receipt_paper_size: () => "A4",
    get_card_terminal_settings: () => cardTerminal,
    get_sharing_status: () => sharing,
    customer_display_pairing: () => ({
      links: [{ adapter: "WLAN", ip: "192.168.1.20", url: "http://192.168.1.20:47800/display.html#pair=demo-display" }],
      expiresAt: nowSeconds + 300,
    }),
    get_revenue_by_day: () => revenueByDay,
    get_revenue_by_product_group: () => revenueByGroup,
    get_revenue_by_article: () => revenueByArticle,
    // Writes are accepted and ignored: the screenshots never change anything.
    save_open_sale: () => null,
    delete_open_sale: () => null,
    publish_customer_display: () => null,
    announce_change: () => null,
  };

  // --- Tauri runtime shim --------------------------------------------------------
  let callbackId = 1;
  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { windowLabel: "main", label: "main" },
    },
    transformCallback(callback) {
      const id = callbackId++;
      window[`_${id}`] = callback;
      return id;
    },
    unregisterCallback() {},
    convertFileSrc: (path) => path,
    async invoke(command, args) {
      if (command === "plugin:app|version") return "0.12.2";
      if (command.startsWith("plugin:")) return null;
      const handler = commands[command];
      if (handler) return handler(args ?? {});
      if (/^list_/.test(command)) return [];
      console.warn(`[mock] command without demo data: ${command}`);
      return null;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
})();
