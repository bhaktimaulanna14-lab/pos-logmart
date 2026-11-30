import { NextResponse, NextRequest } from "next/server";
import { db } from "@/db";
import { purchaseOrders, purchaseOrderItems, products, stockMovements } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "crypto";
import { addBatch, isValidDate } from "@/lib/batches";
import { requireSession, toInt, ApiError, errorResponse } from "@/lib/api-auth";

/**
 * Terima barang dari sebuah PO dan tambahkan stok — semuanya dalam satu transaksi.
 * receivedItems: { productId, qty, expiryDate?, cost? }[]
 * - qty: jumlah yang datang dalam satuan pesanan (box bila baris PO punya isi box > 1, selain itu pcs).
 *   0 = barang itu tidak datang. Semua 0 tetap boleh: PO ditutup tanpa menambah stok.
 * - expiryDate: YYYY-MM-DD, opsional.
 * - cost: harga modal per satuan pesanan dari supplier (per box bila isi box > 1), opsional.
 *   Bila diisi, harga modal barang menjadi cost ÷ isi box (per pcs, dibulatkan).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireSession("manajer");
    if (auth.error) return auth.error;

    const body = await request.json();
    const { poId, receivedItems } = body;

    if (!poId || !Array.isArray(receivedItems) || receivedItems.length === 0) {
      throw new ApiError(400, "Data tidak lengkap");
    }

    const received = new Map<string, { qty: number; expiryDate?: string; cost?: number }>();
    for (const item of receivedItems) {
      const qty = toInt(item?.qty, 0);
      if (!item?.productId || qty === null) throw new ApiError(400, "Jumlah diterima harus bilangan bulat 0 atau lebih");
      if (item.expiryDate && !isValidDate(item.expiryDate)) throw new ApiError(400, "Tanggal kadaluarsa tidak valid");
      let cost: number | undefined;
      if (item.cost !== undefined && item.cost !== null && item.cost !== "") {
        const parsed = toInt(item.cost, 0);
        if (parsed === null) throw new ApiError(400, "Harga modal harus angka bulat 0 atau lebih");
        cost = parsed;
      }
      if (received.has(item.productId)) throw new ApiError(400, "Ada barang yang dikirim dua kali");
      received.set(item.productId, { qty, expiryDate: item.expiryDate || undefined, cost });
    }

    db.transaction((tx) => {
      const po = tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId)).get();
      if (!po) throw new ApiError(404, "PO tidak ditemukan");
      if (po.status !== "dipesan") {
        throw new ApiError(400, `PO ini sudah berstatus "${po.status}" dan tidak bisa diterima lagi`);
      }

      const poItems = tx.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, poId)).all();
      const itemByProduct = new Map(poItems.map((i) => [i.productId, i]));

      for (const [productId, { qty, expiryDate, cost }] of received) {
        const poItem = itemByProduct.get(productId);
        if (!poItem) throw new ApiError(400, "Ada barang yang tidak termasuk dalam PO ini");
        const remaining = poItem.quantity - poItem.receivedQty;
        if (qty > remaining) {
          throw new ApiError(400, `Jumlah diterima melebihi pesanan (sisa pesanan ${remaining})`);
        }
        if (qty === 0) continue;

        const pcs = qty * poItem.packSize;
        const costPerPcs = cost === undefined ? undefined : Math.round(cost / poItem.packSize);

        tx.update(purchaseOrderItems)
          .set({ receivedQty: sql`${purchaseOrderItems.receivedQty} + ${qty}`, ...(cost !== undefined ? { unitCost: cost } : {}) })
          .where(and(eq(purchaseOrderItems.purchaseOrderId, poId), eq(purchaseOrderItems.productId, productId)))
          .run();

        tx.update(products)
          .set({ stockQty: sql`${products.stockQty} + ${pcs}`, ...(costPerPcs !== undefined ? { cost: costPerPcs } : {}) })
          .where(eq(products.id, productId))
          .run();

        tx.insert(stockMovements).values({
          id: randomUUID(),
          productId,
          type: "penerimaan",
          qtyChange: pcs,
          referenceId: poId,
        }).run();

        if (expiryDate) addBatch(tx, productId, expiryDate, pcs, "po", poId);
      }

      tx.update(purchaseOrders)
        .set({ status: "diterima", receivedAt: new Date().toISOString() })
        .where(eq(purchaseOrders.id, poId))
        .run();
    });

    return NextResponse.json({ success: true, message: "PO berhasil diterima dan stok diupdate" });
  } catch (error) {
    return errorResponse(error, "Gagal memproses penerimaan PO", "Receive PO API error:");
  }
}
