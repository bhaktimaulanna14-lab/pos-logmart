import { ApiError, toInt } from "@/lib/api-auth";
import { PACK_UNITS, type PackUnit } from "@/lib/purchase-order";

export type PoLine = { qty: number; packSize: number; packUnit: PackUnit };

/**
 * Baca daftar barang PO dari body request: [{ productId, qty, packUnit?, packSize? }].
 * - qty: jumlah dalam satuan pesanan, minimal 1.
 * - packUnit: pcs, renceng, box, dus, krat. Default pcs (atau box bila packSize > 1, untuk permintaan lama).
 * - packSize: isi per satuan dalam pcs, minimal 1. Untuk pcs selalu 1.
 * Barang yang sama digabung; satuan dan isinya harus sama.
 */
export function parsePoItems(items: unknown): Map<string, PoLine> {
  if (!Array.isArray(items) || items.length === 0) throw new ApiError(400, "Data tidak lengkap");
  const lines = new Map<string, PoLine>();
  for (const item of items as { productId?: string; qty?: unknown; packSize?: unknown; packUnit?: unknown }[]) {
    const qty = toInt(item?.qty, 1);
    if (!item?.productId || qty === null) throw new ApiError(400, "Jumlah pesanan harus bilangan bulat lebih dari 0");
    const rawSize = item.packSize === undefined || item.packSize === null || item.packSize === "" ? 1 : toInt(item.packSize, 1);
    if (rawSize === null) throw new ApiError(400, "Isi per satuan harus bilangan bulat 1 atau lebih");
    const packUnit = (item.packUnit ?? (rawSize > 1 ? "box" : "pcs")) as PackUnit;
    if (!PACK_UNITS.includes(packUnit)) throw new ApiError(400, `Satuan harus salah satu dari: ${PACK_UNITS.join(", ")}`);
    const packSize = packUnit === "pcs" ? 1 : rawSize;
    const existing = lines.get(item.productId);
    if (existing && (existing.packSize !== packSize || existing.packUnit !== packUnit)) {
      throw new ApiError(400, "Barang yang sama tidak boleh punya satuan berbeda dalam satu PO");
    }
    lines.set(item.productId, { qty: (existing?.qty ?? 0) + qty, packSize, packUnit });
  }
  return lines;
}
