/**
 * Uji end-to-end fitur kadaluarsa (batch + FIFO) lewat API. KHUSUS LOKAL, jangan ke produksi.
 *
 * Persiapan (sekali):
 *   1. Salin database ke sqlite-prod.db (hapus dulu sqlite-prod.db-wal / -shm lama bila ada).
 *   2. node scripts/zero-negative-stock.js sqlite-prod.db --apply && node scripts/migrate-2026-11.js sqlite-prod.db
 *   3. node scripts/seed-test-users.js sqlite-prod.db
 *   4. node scripts/dev-prod-copy.js            (server lokal di http://localhost:3000)
 * Jalankan:
 *   node scripts/test-expiry.js sqlite-prod.db
 *
 * File database dibutuhkan untuk memilih barang uji dan menguji pengaman stok minus langsung di DB.
 * Keluar dengan kode 1 bila ada cek yang gagal.
 */
const Database = require("better-sqlite3");
const ExcelJS = require("exceljs");

const file = process.argv[2];
if (!file || file === "sqlite.db") {
  console.error("Beri nama file database salinan yang dipakai server lokal, contoh: node scripts/test-expiry.js sqlite-prod.db");
  process.exit(1);
}
const base = "http://localhost:3000";
const results = [];
const check = (name, ok, detail) => results.push({ ok: !!ok, name, detail });

async function login(username) {
  const r = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password: "uji-lokal-123" }),
  });
  return (r.headers.get("set-cookie") || "").split(";")[0];
}
function client(cookie) {
  const call = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { cookie, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let json = null;
    try { json = await r.json(); } catch {}
    return { status: r.status, json };
  };
  return { get: (u) => call("GET", u), post: (u, b) => call("POST", u, b), put: (u, b) => call("PUT", u, b), patch: (u, b) => call("PATCH", u, b) };
}

(async () => {
  const mgrCookie = await login("uji-manajer");
  const mgr = client(mgrCookie);
  const kasir = client(await login("uji-kasir"));
  const pick = new Database(file, { readonly: true });
  const [P, Q] = pick.prepare("select id, barcode from products where is_active = 1 and stock_qty >= 10 order by name limit 2").all();
  pick.close();
  if (!P || !Q) throw new Error("Butuh minimal 2 barang aktif dengan stok >= 10 di database uji");

  const batchesOf = async (id) => (await mgr.get(`/api/products/${id}/batches`)).json.data;
  const bstr = async (id = P.id) => (await batchesOf(id)).batches.map((b) => `${b.expiryDate}:${b.qty}:${b.source}`).join(",");
  const stock = async () => (await batchesOf(P.id)).stockQty;
  const s0 = await stock();

  // Validasi input
  let r = await mgr.put(`/api/products/${P.id}/batches`, { batches: [{ expiryDate: "2030-01-01", qty: s0 + 1 }] });
  check("total > stok ditolak", r.status === 400, r.json?.message);
  r = await mgr.put(`/api/products/${P.id}/batches`, { batches: [{ expiryDate: "2030-02-30", qty: 1 }] });
  check("tanggal 30 Feb ditolak", r.status === 400, r.json?.message);
  r = await kasir.put(`/api/products/${P.id}/batches`, { batches: [] });
  check("kasir tidak boleh ubah kadaluarsa", r.status === 403, r.status);
  r = await mgr.put(`/api/products/${P.id}/batches`, { batches: [{ expiryDate: "2099-12-31", qty: 3 }, { expiryDate: "2020-01-01", qty: 2 }] });
  check("simpan batch manual", r.status === 200, r.json?.message);
  check("batch urut tanggal", (await bstr()) === "2020-01-01:2:manual,2099-12-31:3:manual", await bstr());

  // Tampilan peringatan
  const lk = (await kasir.get("/api/products/lookup?q=" + encodeURIComponent(P.barcode))).json.data.find((p) => p.id === P.id);
  check("lookup kasir berisi nearestExpiry", lk?.nearestExpiry === "2020-01-01", lk?.nearestExpiry);
  const soon = (await mgr.get("/api/products?page=1&pageSize=200&expiry=soon")).json;
  check("filter expiry=soon memuat barang", soon.data.some((p) => p.id === P.id) && soon.data.every((p) => p.nearestExpiry), soon.total);
  const exp = (await mgr.get("/api/dashboard/expiring?limit=500")).json;
  check("dashboard memuat batch kadaluarsa", exp.data.some((b) => b.productId === P.id && b.expiryDate === "2020-01-01"), exp.total);

  // FIFO pada penjualan, pembatalan, koreksi stok
  await kasir.post("/api/shifts/open", { openingCash: 100000 });
  const shift = (await kasir.get("/api/shifts/active")).json.data;
  r = await kasir.post("/api/transactions", { items: [{ id: P.id, qty: 3 }], paymentMethod: "tunai", cashReceived: 1000000 });
  check("checkout 3 pcs", r.json?.success, r.json?.message);
  check("FIFO: tanggal terdekat habis dulu", (await bstr()) === "2099-12-31:2:manual", await bstr());
  r = await kasir.patch(`/api/transactions/${r.json.data.id}`, { reason: "uji batal" });
  check("batalkan transaksi", r.status === 200, r.json?.message);
  check("pembatalan mengembalikan tanggal yang terpakai", (await bstr()) === "2020-01-01:2:manual,2099-12-31:3:manual" && (await stock()) === s0, `${await bstr()} stok ${await stock()}`);
  r = await mgr.put(`/api/products/${P.id}`, { stockQty: s0 - 1 });
  check("koreksi stok turun 1", r.status === 200, r.json?.message);
  check("batch ikut berkurang (FIFO)", (await bstr()) === "2020-01-01:1:manual,2099-12-31:3:manual", await bstr());

  // Penerimaan PO + retur ke supplier
  r = await mgr.post("/api/purchase-orders", { supplierName: "Uji Supplier", orderDate: "2026-11-23", items: [{ productId: P.id, qty: 5 }] });
  const poId = r.json?.data?.id;
  check("buat PO", poId, r.json?.message);
  r = await mgr.post("/api/purchase-orders/receive", { poId, receivedItems: [{ productId: P.id, qty: 5, expiryDate: "2030-13-01" }] });
  check("terima PO dengan bulan 13 ditolak", r.status === 400, r.json?.message);
  r = await mgr.post("/api/purchase-orders/receive", { poId, receivedItems: [{ productId: P.id, qty: 5, expiryDate: "2030-06-01" }] });
  check("terima PO + kadaluarsa", r.status === 200, r.json?.message);
  check("batch PO tercatat", (await bstr()) === "2020-01-01:1:manual,2030-06-01:5:po,2099-12-31:3:manual", await bstr());
  r = await mgr.post("/api/returns/purchase", { supplierName: "Uji Supplier", items: [{ productId: P.id, quantity: 2 }], reason: "rusak" });
  check("retur ke supplier", r.status === 200, r.json?.message);
  check("retur memakai FIFO", (await bstr()) === "2030-06-01:4:po,2099-12-31:3:manual", await bstr());

  // Pengaman DB: stok tidak bisa minus walau ditulis langsung
  const raw = new Database(file);
  let blocked = false;
  try { raw.prepare("update products set stock_qty = -5 where id = ?").run(Q.id); } catch { blocked = true; }
  raw.prepare("delete from product_batches where product_id = ?").run(Q.id);
  raw.close();
  check("trigger DB menolak stok minus", blocked, blocked);

  // Unduh Stok: kolom Kadaluarsa berisi semua tanggal + jumlah
  const exRes = await fetch(base + "/api/products/excel?q=" + encodeURIComponent(P.barcode), { headers: { cookie: mgrCookie } });
  const exWb = new ExcelJS.Workbook();
  await exWb.xlsx.load(Buffer.from(await exRes.arrayBuffer()));
  const exSheet = exWb.worksheets[0];
  const col = exSheet.getRow(1).values.indexOf("Kadaluarsa");
  check("unduh stok: kolom Kadaluarsa", col > 0 && exSheet.getRow(2).getCell(col).value === "2030-06-01 (4); 2099-12-31 (3)", col > 0 && exSheet.getRow(2).getCell(col).value);

  // Impor barang dengan kolom Kadaluarsa
  const info = new Database(file, { readonly: true }).prepare("select p.barcode, p.name, c.name cat, p.price, p.cost from products p join categories c on c.id = p.category_id where p.id = ?").get(Q.id);
  const importXlsx = async (kadaluarsa, stok, path) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Barang");
    ws.addRow(["SKU/Barcode", "Nama", "Kategori", "Harga", "Modal", "Stok", "Kadaluarsa"]);
    ws.addRow([info.barcode, info.name, info.cat, info.price, info.cost, stok, kadaluarsa]);
    const fd = new FormData();
    fd.append("file", new Blob([await wb.xlsx.writeBuffer()]), "uji.xlsx");
    fd.append("entity", "products");
    const res = await fetch(base + path, { method: "POST", headers: { cookie: mgrCookie }, body: fd });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  r = await importXlsx("2027-01-05 (3); 01/02/2027", 8, "/api/import/preview");
  check("impor: banyak tanggal tanpa jumlah ditolak", r.json?.data?.some?.((x) => !x.valid) || r.json?.errors?.length, JSON.stringify(r.json?.errors ?? r.json));
  r = await importXlsx("2027-01-05 (3); 2027-01-05 (9)", 8, "/api/import/save");
  check("impor: total melebihi stok ditolak", r.status === 400, r.status);
  r = await importXlsx("2027-01-05 (3); 01/02/2027 (5)", 8, "/api/import/save");
  check("impor: tanggal + jumlah tersimpan", r.status === 200 && (await bstr(Q.id)) === "2027-01-05:3:manual,2027-02-01:5:manual", `${r.status} ${await bstr(Q.id)}`);
  r = await importXlsx(new Date(Date.UTC(2027, 5, 30)), 6, "/api/import/save");
  check("impor: sel tanggal Excel = seluruh stok", r.status === 200 && (await bstr(Q.id)) === "2027-06-30:6:manual", `${r.status} ${await bstr(Q.id)}`);
  r = await importXlsx("", 4, "/api/import/save");
  check("impor: kolom kosong hanya FIFO stok turun", r.status === 200 && (await bstr(Q.id)) === "2027-06-30:4:manual", `${r.status} ${await bstr(Q.id)}`);

  // Pembatalan oleh kasir lain
  const kasir2 = client(await login("uji-kasir2"));
  r = await kasir.post("/api/transactions", { items: [{ id: P.id, qty: 1 }], paymentMethod: "tunai", cashReceived: 1000000 });
  const trx2 = r.json?.data?.id;
  r = await kasir2.patch(`/api/transactions/${trx2}`, { reason: "uji batal kasir lain" });
  check("kasir lain tanpa shift buka tidak boleh batal", r.status === 403, r.json?.message);
  await kasir2.post("/api/shifts/open", { openingCash: 0 });
  const shift2 = (await kasir2.get("/api/shifts/active")).json.data;
  r = await kasir2.patch(`/api/transactions/${trx2}`, { reason: "uji batal kasir lain" });
  const voidedBy = new Database(file, { readonly: true }).prepare("select voided_by v from transactions where transaction_number = ?").get(trx2)?.v;
  check("kasir lain dengan shift buka boleh batal", r.status === 200 && voidedBy === "user-uji-kasir2", `${r.status} ${r.json?.message} ${voidedBy}`);
  await kasir2.post("/api/shifts/close", { closingCash: 0, shiftId: shift2.id });

  // Harga modal saat terima PO
  r = await mgr.post("/api/purchase-orders", { supplierName: "Uji Supplier", orderDate: "2026-11-23", items: [{ productId: P.id, qty: 2 }] });
  const po2 = r.json?.data?.id;
  r = await mgr.post("/api/purchase-orders/receive", { poId: po2, receivedItems: [{ productId: P.id, qty: 2, cost: -5 }] });
  check("terima PO: modal negatif ditolak", r.status === 400, r.json?.message);
  r = await mgr.post("/api/purchase-orders/receive", { poId: po2, receivedItems: [{ productId: P.id, qty: 2, cost: 1234 }] });
  const costDb = new Database(file, { readonly: true });
  const newCost = costDb.prepare("select cost from products where id = ?").get(P.id).cost;
  const unitCost = costDb.prepare("select unit_cost u from purchase_order_items where purchase_order_id = ?").get(po2).u;
  costDb.close();
  check("terima PO: modal barang & PO tercatat", r.status === 200 && newCost === 1234 && unitCost === 1234, `${r.status} cost ${newCost} unit ${unitCost}`);

  // Ubah PO yang belum diterima: ubah jumlah, tambah barang, hapus barang
  const stockOf = (id) => new Database(file, { readonly: true }).prepare("select stock_qty s from products where id = ?").get(id).s;
  const poItemsOf = (id) => new Database(file, { readonly: true }).prepare("select product_id p, quantity q from purchase_order_items where purchase_order_id = ? order by product_id").all(id);
  r = await mgr.post("/api/purchase-orders", { supplierName: "Uji Supplier", orderDate: "2026-11-23", items: [{ productId: P.id, qty: 2 }] });
  const po3 = r.json?.data?.id;
  r = await mgr.patch(`/api/purchase-orders/${po3}`, { action: "update", supplierName: "Supplier Baru", orderDate: "2026-11-24", items: [{ productId: P.id, qty: 0 }] });
  check("ubah PO: jumlah 0 ditolak", r.status === 400, r.json?.message);
  r = await mgr.patch(`/api/purchase-orders/${po3}`, { action: "update", supplierName: "Supplier Baru", orderDate: "2026-11-24", items: [{ productId: P.id, qty: 7 }, { productId: Q.id, qty: 3 }] });
  const afterAdd = poItemsOf(po3).map((i) => `${i.p === P.id ? "P" : "Q"}:${i.q}`).sort().join(",");
  check("ubah PO: jumlah berubah + barang baru", r.status === 200 && afterAdd === "P:7,Q:3", `${r.status} ${r.json?.message} ${afterAdd}`);
  r = await mgr.patch(`/api/purchase-orders/${po3}`, { action: "update", supplierName: "Supplier Baru", orderDate: "2026-11-24", items: [{ productId: Q.id, qty: 3 }] });
  const afterRemove = poItemsOf(po3).map((i) => `${i.p === P.id ? "P" : "Q"}:${i.q}`).join(",");
  const po3Row = new Database(file, { readonly: true }).prepare("select supplier_name s, order_date d from purchase_orders where id = ?").get(po3);
  check("ubah PO: barang dihapus, data PO tersimpan", r.status === 200 && afterRemove === "Q:3" && po3Row.s === "Supplier Baru" && po3Row.d === "2026-11-24", `${afterRemove} ${JSON.stringify(po3Row)}`);
  r = await kasir.patch(`/api/purchase-orders/${po3}`, { action: "update", supplierName: "x", orderDate: "2026-11-24", items: [{ productId: Q.id, qty: 1 }] });
  check("ubah PO: kasir ditolak", r.status === 403, r.status);

  // Terima PO dengan semua barang 0 (supplier tidak mengirim): diproses, stok tidak berubah, PO tertutup
  const qBefore = stockOf(Q.id);
  r = await mgr.post("/api/purchase-orders/receive", { poId: po3, receivedItems: [{ productId: Q.id, qty: 0 }] });
  const po3Status = new Database(file, { readonly: true }).prepare("select status s from purchase_orders where id = ?").get(po3).s;
  check("terima PO semua 0: diproses tanpa ubah stok", r.status === 200 && stockOf(Q.id) === qBefore && po3Status === "diterima", `${r.status} ${r.json?.message} ${po3Status}`);
  r = await mgr.patch(`/api/purchase-orders/${po3}`, { action: "update", supplierName: "x", orderDate: "2026-11-24", items: [{ productId: Q.id, qty: 1 }] });
  check("ubah PO: yang sudah diterima ditolak", r.status === 400, r.json?.message);

  // Pesan per box: 2 box isi 24 = 48 pcs; harga modal per box dibagi isi
  r = await mgr.post("/api/purchase-orders", { supplierName: "Uji Supplier", orderDate: "2026-11-30", items: [{ productId: P.id, qty: 2, packSize: 0 }] });
  check("PO box: isi 0 ditolak", r.status === 400, r.json?.message);
  r = await mgr.post("/api/purchase-orders", { supplierName: "Uji Supplier", orderDate: "2026-11-30", items: [{ productId: P.id, qty: 1, packSize: 12 }] });
  const po4 = r.json?.data?.id;
  const po4ItemOf = () => new Database(file, { readonly: true }).prepare("select quantity q, pack_size k, pack_unit u from purchase_order_items where purchase_order_id = ?").get(po4);
  check("PO satuan: tanpa satuan + isi > 1 dianggap box", po4ItemOf().u === "box" && po4ItemOf().k === 12, JSON.stringify(po4ItemOf()));
  r = await mgr.patch(`/api/purchase-orders/${po4}`, { action: "update", supplierName: "Uji Supplier", orderDate: "2026-11-30", items: [{ productId: P.id, qty: 2, packUnit: "karung", packSize: 24 }] });
  check("PO satuan: satuan tak dikenal ditolak", r.status === 400, r.json?.message);
  r = await mgr.patch(`/api/purchase-orders/${po4}`, { action: "update", supplierName: "Uji Supplier", orderDate: "2026-11-30", items: [{ productId: P.id, qty: 2, packUnit: "pcs", packSize: 24 }] });
  check("PO satuan: pcs selalu isi 1", r.status === 200 && po4ItemOf().u === "pcs" && po4ItemOf().k === 1, JSON.stringify(po4ItemOf()));
  r = await mgr.patch(`/api/purchase-orders/${po4}`, { action: "update", supplierName: "Uji Supplier", orderDate: "2026-11-30", items: [{ productId: P.id, qty: 2, packUnit: "dus", packSize: 24 }] });
  const po4Item = po4ItemOf();
  check("PO box: ubah jumlah, satuan dus & isi", r.status === 200 && po4Item.q === 2 && po4Item.k === 24 && po4Item.u === "dus", JSON.stringify(po4Item));
  r = await mgr.post("/api/purchase-orders/receive", { poId: po4, receivedItems: [{ productId: P.id, qty: 3 }] });
  check("PO box: terima melebihi pesanan (box) ditolak", r.status === 400, r.json?.message);
  const pBefore = stockOf(P.id);
  r = await mgr.post("/api/purchase-orders/receive", { poId: po4, receivedItems: [{ productId: P.id, qty: 2, cost: 24000, expiryDate: "2031-01-01" }] });
  const boxDb = new Database(file, { readonly: true });
  const pCost = boxDb.prepare("select cost from products where id = ?").get(P.id).cost;
  const po4Unit = boxDb.prepare("select unit_cost u, received_qty r from purchase_order_items where purchase_order_id = ?").get(po4);
  const mv = boxDb.prepare("select qty_change q from stock_movements where reference_id = ? and type = 'penerimaan'").get(po4);
  boxDb.close();
  check("PO box: stok +48 pcs, modal per pcs 1000", r.status === 200 && stockOf(P.id) === pBefore + 48 && pCost === 1000 && mv?.q === 48, `${r.json?.message} stok ${stockOf(P.id) - pBefore} modal ${pCost} gerak ${mv?.q}`);
  check("PO box: harga per box & jumlah box tercatat di PO", po4Unit.u === 24000 && po4Unit.r === 2, JSON.stringify(po4Unit));
  check("PO box: kadaluarsa dicatat dalam pcs", (await bstr()).includes("2031-01-01:48:po"), await bstr());

  // Barang baru yang belum terdaftar: dipesan dengan nama, didaftarkan saat PO diterima
  const db5 = () => new Database(file, { readonly: true });
  const existingName = db5().prepare("select name from products where id = ?").get(P.id).name;
  r = await mgr.post("/api/purchase-orders", { supplierName: "Uji Supplier", orderDate: "2026-11-30", items: [{ newName: existingName.toLowerCase(), qty: 1 }] });
  check("barang baru: nama yang sudah terdaftar ditolak", r.status === 400, r.json?.message);
  r = await mgr.post("/api/purchase-orders", { supplierName: "Uji Supplier", orderDate: "2026-11-30", items: [{ newName: "  uji barang  baru a ", qty: 2, packUnit: "dus", packSize: 6 }, { newName: "UJI BARANG BARU B", qty: 1 }] });
  const po5 = r.json?.data?.id;
  const draftOf = (name) => db5().prepare("select p.id, p.is_active a, p.stock_qty s, p.barcode b, p.price, p.cost, p.category_id c from products p where p.name = ?").get(name);
  const draftA = draftOf("UJI BARANG BARU A");
  check("barang baru: dibuat nonaktif, stok 0", r.status === 200 && draftA && draftA.a === 0 && draftA.s === 0, `${r.status} ${r.json?.message} ${JSON.stringify(draftA)}`);
  const lookupDraft = (await kasir.get("/api/products/lookup?q=" + encodeURIComponent("UJI BARANG BARU"))).json.data;
  check("barang baru: belum muncul di pencarian kasir", lookupDraft.length === 0, lookupDraft.length);
  const draftB = draftOf("UJI BARANG BARU B");
  r = await mgr.patch(`/api/purchase-orders/${po5}`, { action: "update", supplierName: "Uji Supplier", orderDate: "2026-11-30", items: [{ productId: draftA.id, qty: 2, packUnit: "dus", packSize: 6 }] });
  check("barang baru: dihapus dari PO = calon barang ikut dihapus", r.status === 200 && !draftOf("UJI BARANG BARU B") && !!draftB, `${r.status} ${JSON.stringify(draftOf("UJI BARANG BARU B"))}`);
  const cat = db5().prepare("select id from categories order by name desc limit 1").get().id;
  r = await mgr.post("/api/purchase-orders/receive", { poId: po5, receivedItems: [{ productId: draftA.id, qty: 2, cost: 30000 }] });
  check("barang baru: terima tanpa kategori/harga ditolak", r.status === 400, r.json?.message);
  r = await mgr.post("/api/purchase-orders/receive", { poId: po5, receivedItems: [{ productId: draftA.id, qty: 2, cost: 30000, newProduct: { categoryId: cat, price: 6500, barcode: P.barcode } }] });
  check("barang baru: barcode bentrok ditolak", r.status === 409, `${r.status} ${r.json?.message}`);
  r = await mgr.post("/api/purchase-orders/receive", { poId: po5, receivedItems: [{ productId: draftA.id, qty: 2, cost: 30000, newProduct: { categoryId: cat, price: 6500, barcode: "UJI-BARU-001" } }] });
  const regA = draftOf("UJI BARANG BARU A");
  check("barang baru: aktif, stok 12 pcs, data lengkap", r.status === 200 && regA.a === 1 && regA.s === 12 && regA.b === "UJI-BARU-001" && regA.price === 6500 && regA.cost === 5000 && regA.c === cat, `${r.status} ${r.json?.message} ${JSON.stringify(regA)}`);
  const lookupReg = (await kasir.get("/api/products/lookup?q=UJI-BARU-001")).json.data;
  check("barang baru: bisa dicari kasir setelah diterima", lookupReg.some((p) => p.id === draftA.id), lookupReg.length);

  // Retur supplier banyak barang
  const [p0, q0] = [stockOf(P.id), stockOf(Q.id)];
  r = await mgr.post("/api/returns/purchase", { supplierName: "Uji Supplier", reason: "rusak", items: [{ productId: P.id, quantity: 1 }, { productId: Q.id, quantity: 999 }] });
  check("retur multi: satu stok kurang = semua batal", r.status === 400 && stockOf(P.id) === p0, `${r.status} ${stockOf(P.id)}`);
  r = await mgr.post("/api/returns/purchase", { supplierName: "Uji Supplier", reason: "rusak", items: [{ productId: P.id, quantity: 1 }, { productId: Q.id, quantity: 1 }] });
  check("retur multi: 2 barang tersimpan", r.status === 200 && stockOf(P.id) === p0 - 1 && stockOf(Q.id) === q0 - 1, `${r.status} ${stockOf(P.id)} ${stockOf(Q.id)}`);

  // Stok minimum hanya pengingat: tetap bisa dijual sampai 0
  const qStock = stockOf(Q.id);
  const rawMin = new Database(file);
  rawMin.prepare("update products set min_stock = 50 where id = ?").run(Q.id);
  rawMin.close();
  r = await kasir.post("/api/transactions", { items: [{ id: Q.id, qty: qStock }], paymentMethod: "tunai", cashReceived: 10000000 });
  check("stok di bawah minimum tetap terjual sampai 0", r.json?.success && stockOf(Q.id) === 0, `${r.json?.message} stok ${stockOf(Q.id)}`);

  await kasir.post("/api/shifts/close", { closingCash: 100000, shiftId: shift.id });
  for (const x of results) console.log(x.ok ? "PASS" : "FAIL", x.name, x.ok ? "" : JSON.stringify(x.detail));
  const failed = results.filter((x) => !x.ok).length;
  console.log(`${results.length - failed}/${results.length} lulus`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
