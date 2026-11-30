import { ApiError, toInt } from "@/lib/api-auth";

export type PoLine = { qty: number; packSize: number };

/**
 * Baca daftar barang PO dari body request: [{ productId, qty, packSize? }].
 * qty = jumlah box (atau pcs bila packSize 1), minimal 1. packSize = isi per box, default 1.
 * Barang yang sama digabung; isi box-nya harus sama.
 */
export function parsePoItems(items: unknown): Map<string, PoLine> {
  if (!Array.isArray(items) || items.length === 0) throw new ApiError(400, "Data tidak lengkap");
  const lines = new Map<string, PoLine>();
  for (const item of items as { productId?: string; qty?: unknown; packSize?: unknown }[]) {
    const qty = toInt(item?.qty, 1);
    if (!item?.productId || qty === null) throw new ApiError(400, "Jumlah pesanan harus bilangan bulat lebih dari 0");
    const packSize = item.packSize === undefined || item.packSize === null || item.packSize === "" ? 1 : toInt(item.packSize, 1);
    if (packSize === null) throw new ApiError(400, "Isi per box harus bilangan bulat 1 atau lebih");
    const existing = lines.get(item.productId);
    if (existing && existing.packSize !== packSize) throw new ApiError(400, "Barang yang sama tidak boleh punya isi box berbeda dalam satu PO");
    lines.set(item.productId, { qty: (existing?.qty ?? 0) + qty, packSize });
  }
  return lines;
}
