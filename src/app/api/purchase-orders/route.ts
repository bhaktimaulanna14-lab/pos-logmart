import { NextResponse, NextRequest } from "next/server";
import { db } from "@/db";
import { purchaseOrders } from "@/db/schema";
import { randomUUID } from "crypto";
import { requireSession, ApiError, errorResponse } from "@/lib/api-auth";
import { parsePoItems, savePoItems } from "@/lib/po-items";

export async function POST(request: NextRequest) {
  try {
    const auth = await requireSession("manajer");
    if (auth.error) return auth.error;
    const { session } = auth;

    const body = await request.json();
    const { supplierName, items, notes, orderDate } = body;

    if (!String(supplierName || "").trim() || !orderDate) throw new ApiError(400, "Data tidak lengkap");
    const lines = parsePoItems(items);

    const poId = randomUUID();
    const poNumber = `PO-${Date.now().toString().slice(-6)}`;

    db.transaction((tx) => {
      tx.insert(purchaseOrders).values({
        id: poId,
        poNumber,
        supplierName: String(supplierName).trim(),
        orderDate,
        status: "dipesan",
        createdBy: session.id,
        notes: notes || null,
      }).run();
      savePoItems(tx, poId, lines);
    });

    return NextResponse.json({ success: true, message: "PO berhasil dibuat", data: { id: poId, poNumber } });
  } catch (error) {
    return errorResponse(error, "Gagal membuat PO", "POST purchase order error:");
  }
}

export async function GET() {
  try {
    const results = await db.select().from(purchaseOrders);
    return NextResponse.json({ success: true, data: results });
  } catch (error) {
    console.error("GET PO error:", error);
    return NextResponse.json(
      { success: false, message: "Gagal mengambil daftar PO" },
      { status: 500 }
    );
  }
}
