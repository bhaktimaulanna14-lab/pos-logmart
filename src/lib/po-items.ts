import { randomUUID } from "crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { categories, products, purchaseOrderItems } from "@/db/schema";
import { ApiError, toInt } from "@/lib/api-auth";
import type { Tx } from "@/lib/batches";
import { PACK_UNITS, type PackUnit } from "@/lib/purchase-order";

/** Satu baris PO. newName diisi untuk barang yang belum terdaftar di toko (productId belum ada). */
export type PoLine = { productId?: string; newName?: string; qty: number; packSize: number; packUnit: PackUnit };

/**
 * Baca daftar barang PO dari body request: [{ productId | newName, qty, packUnit?, packSize? }].
 * - productId: barang yang sudah terdaftar. newName: nama barang baru yang belum terdaftar.
 * - qty: jumlah dalam satuan pesanan, minimal 1.
 * - packUnit: pcs, renceng, box, dus, krat. Default pcs (atau box bila packSize > 1, untuk permintaan lama).
 * - packSize: isi per satuan dalam pcs, minimal 1. Untuk pcs selalu 1.
 * Barang yang sama digabung (barang baru dianggap sama bila namanya sama); satuan dan isinya harus sama.
 */
export function parsePoItems(items: unknown): Map<string, PoLine> {
  if (!Array.isArray(items) || items.length === 0) throw new ApiError(400, "Data tidak lengkap");
  const lines = new Map<string, PoLine>();
  for (const item of items as { productId?: string; newName?: unknown; qty?: unknown; packSize?: unknown; packUnit?: unknown }[]) {
    const newName = item?.productId ? undefined : String(item?.newName ?? "").trim().replace(/\s+/g, " ").toUpperCase();
    if (!item?.productId && !newName) throw new ApiError(400, "Ada barang tanpa nama");
    if (newName && newName.length > 100) throw new ApiError(400, "Nama barang baru terlalu panjang (maks. 100 karakter)");
    const qty = toInt(item.qty, 1);
    if (qty === null) throw new ApiError(400, "Jumlah pesanan harus bilangan bulat lebih dari 0");
    const rawSize = item.packSize === undefined || item.packSize === null || item.packSize === "" ? 1 : toInt(item.packSize, 1);
    if (rawSize === null) throw new ApiError(400, "Isi per satuan harus bilangan bulat 1 atau lebih");
    const packUnit = (item.packUnit ?? (rawSize > 1 ? "box" : "pcs")) as PackUnit;
    if (!PACK_UNITS.includes(packUnit)) throw new ApiError(400, `Satuan harus salah satu dari: ${PACK_UNITS.join(", ")}`);
    const packSize = packUnit === "pcs" ? 1 : rawSize;

    const key = item.productId ?? `baru:${newName}`;
    const existing = lines.get(key);
    if (existing && (existing.packSize !== packSize || existing.packUnit !== packUnit)) {
      throw new ApiError(400, "Barang yang sama tidak boleh punya satuan berbeda dalam satu PO");
    }
    lines.set(key, { productId: item.productId, newName, qty: (existing?.qty ?? 0) + qty, packSize, packUnit });
  }
  return lines;
}

/**
 * Samakan isi PO dengan `lines`: ubah baris yang ada, tambah yang baru, hapus yang tidak ada lagi.
 * Barang baru (newName) dibuat sebagai barang nonaktif agar tidak muncul di kasir sebelum PO diterima.
 */
export function savePoItems(tx: Tx, poId: string, lines: Map<string, PoLine>) {
  const registeredIds = [...lines.values()].flatMap((l) => (l.productId ? [l.productId] : []));
  if (registeredIds.length) {
    const found = tx.select({ id: products.id }).from(products).where(inArray(products.id, registeredIds)).all();
    if (found.length !== registeredIds.length) throw new ApiError(400, "Ada barang yang tidak ditemukan");
  }

  const current = tx.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, poId)).all();
  for (const item of current) {
    const line = lines.get(item.productId);
    if (line) {
      tx.update(purchaseOrderItems)
        .set({ quantity: line.qty, packSize: line.packSize, packUnit: line.packUnit })
        .where(eq(purchaseOrderItems.id, item.id))
        .run();
      lines.delete(item.productId);
      continue;
    }
    tx.delete(purchaseOrderItems).where(eq(purchaseOrderItems.id, item.id)).run();
    // Calon barang dari PO ini ikut dihapus bila belum pernah diaktifkan.
    if (item.newProduct) tx.delete(products).where(and(eq(products.id, item.productId), eq(products.isActive, false))).run();
  }

  for (const line of lines.values()) {
    const productId = line.productId ?? createDraftProduct(tx, line.newName!);
    tx.insert(purchaseOrderItems).values({
      id: randomUUID(),
      purchaseOrderId: poId,
      productId,
      quantity: line.qty,
      packSize: line.packSize,
      packUnit: line.packUnit,
      newProduct: !line.productId,
      receivedQty: 0,
    }).run();
  }
}

/** Calon barang: nonaktif, stok 0, barcode sementara. Kategori & harga jual diisi saat PO diterima. */
function createDraftProduct(tx: Tx, name: string) {
  const sameName = tx
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.isActive, true), sql`upper(trim(${products.name})) = ${name}`))
    .get();
  if (sameName) throw new ApiError(400, `Barang "${name}" sudah terdaftar. Pilih dari hasil pencarian.`);
  const category = tx.select({ id: categories.id }).from(categories).orderBy(asc(categories.name)).get();
  if (!category) throw new ApiError(400, "Buat minimal satu kategori dulu");
  const id = randomUUID();
  tx.insert(products).values({
    id,
    barcode: `BARU-${id.slice(0, 8).toUpperCase()}`,
    name,
    categoryId: category.id, // sementara; diganti saat PO diterima
    price: 0,
    cost: 0,
    stockQty: 0,
    minStock: 1,
    isActive: false,
  }).run();
  return id;
}
