import { NextResponse, NextRequest } from "next/server";
import { db } from "@/db";
import { purchaseOrders, purchaseOrderItems, products } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { randomUUID } from "crypto";
import { requireSession, ApiError, errorResponse } from "@/lib/api-auth";
import { parsePoItems } from "@/lib/po-items";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireSession("manajer");
    if (auth.error) return auth.error;

    const id = (await params).id;
    
    // Find PO
    const poResult = await db
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, id))
      .limit(1);
      
    if (poResult.length === 0) {
      return NextResponse.json({ success: false, message: "PO tidak ditemukan" }, { status: 404 });
    }
    
    const po = poResult[0];
    
    // Get PO items
    const itemsResult = await db
      .select({
        id: purchaseOrderItems.id,
        productId: purchaseOrderItems.productId,
        name: products.name,
        barcode: products.barcode,
        quantity: purchaseOrderItems.quantity,
        receivedQty: purchaseOrderItems.receivedQty,
        packSize: purchaseOrderItems.packSize,
        packUnit: purchaseOrderItems.packUnit,
        unitCost: purchaseOrderItems.unitCost,
        cost: products.cost,
        stock: products.stockQty,
      })
      .from(purchaseOrderItems)
      .innerJoin(products, eq(purchaseOrderItems.productId, products.id))
      .where(eq(purchaseOrderItems.purchaseOrderId, po.id));
      
    return NextResponse.json({
      success: true,
      data: {
        ...po,
        items: itemsResult
      }
    });
  } catch (error) {
    console.error("Get PO details API error:", error);
    return NextResponse.json(
      { success: false, message: "Gagal mengambil data detail PO" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireSession("manajer");
    if (auth.error) return auth.error;

    const id = (await params).id;
    const body = await request.json();

    if (body.action === 'cancel') {
      const poResult = await db
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, id))
        .limit(1);

      if (poResult.length === 0) {
        return NextResponse.json({ success: false, message: "PO tidak ditemukan" }, { status: 404 });
      }

      if (poResult[0].status !== "dipesan") {
        return NextResponse.json({ success: false, message: "Hanya PO berstatus 'dipesan' yang dapat dibatalkan" }, { status: 400 });
      }

      await db
        .update(purchaseOrders)
        .set({ status: "dibatalkan" })
        .where(eq(purchaseOrders.id, id));

      return NextResponse.json({ success: true, message: "PO berhasil dibatalkan" });
    }

    if (body.action === "update") {
      updatePurchaseOrder(id, body);
      return NextResponse.json({ success: true, message: "PO berhasil diubah" });
    }

    return NextResponse.json({ success: false, message: "Aksi tidak dikenali" }, { status: 400 });
  } catch (error) {
    return errorResponse(error, "Gagal memproses PO", "Patch PO API error:");
  }
}

/**
 * Ubah PO yang belum diterima: supplier, tanggal, catatan, dan daftar barang.
 * Barang yang tidak ada lagi di daftar dihapus dari PO, barang baru ditambahkan.
 */
function updatePurchaseOrder(id: string, body: { supplierName?: unknown; orderDate?: unknown; notes?: unknown; items?: unknown }) {
  const supplierName = String(body.supplierName ?? "").trim();
  const orderDate = String(body.orderDate ?? "");
  if (!supplierName || !orderDate) throw new ApiError(400, "Data tidak lengkap");
  const lines = parsePoItems(body.items);

  db.transaction((tx) => {
    const po = tx.select({ status: purchaseOrders.status }).from(purchaseOrders).where(eq(purchaseOrders.id, id)).get();
    if (!po) throw new ApiError(404, "PO tidak ditemukan");
    if (po.status !== "dipesan") throw new ApiError(400, "Hanya PO yang belum diterima yang bisa diubah");

    const found = tx.select({ id: products.id }).from(products).where(inArray(products.id, [...lines.keys()])).all();
    if (found.length !== lines.size) throw new ApiError(400, "Ada barang yang tidak ditemukan");

    tx.update(purchaseOrders)
      .set({ supplierName, orderDate, notes: body.notes ? String(body.notes) : null })
      .where(eq(purchaseOrders.id, id))
      .run();

    const current = tx.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, id)).all();
    for (const item of current) {
      const line = lines.get(item.productId);
      if (!line) tx.delete(purchaseOrderItems).where(eq(purchaseOrderItems.id, item.id)).run();
      else tx.update(purchaseOrderItems).set({ quantity: line.qty, packSize: line.packSize, packUnit: line.packUnit }).where(eq(purchaseOrderItems.id, item.id)).run();
      lines.delete(item.productId);
    }
    // Yang tersisa adalah barang baru.
    for (const [productId, { qty, packSize, packUnit }] of lines) {
      tx.insert(purchaseOrderItems).values({ id: randomUUID(), purchaseOrderId: id, productId, quantity: qty, packSize, packUnit, receivedQty: 0 }).run();
    }
  });
}
