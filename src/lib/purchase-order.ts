// Bentuk data dari GET /api/purchase-orders/[id], dipakai halaman detail PO dan halaman terima barang.

export type PurchaseOrderStatus = "dipesan" | "diterima" | "dibatalkan";

export type PurchaseOrderItem = {
  id: string;
  productId: string;
  name: string;
  barcode: string;
  /** Jumlah dalam satuan pesanan: box bila packSize > 1, pcs bila 1. */
  quantity: number;
  receivedQty: number;
  /** Isi per box dalam pcs (1 = dipesan per pcs). */
  packSize: number;
  /** Harga modal per satuan pesanan (per box bila packSize > 1) saat diterima; null bila belum diterima. */
  unitCost: number | null;
  /** Harga modal barang saat ini, per pcs (untuk isian awal di halaman terima). */
  cost: number;
  /** Stok barang saat ini. */
  stock: number;
};

export type PurchaseOrderDetail = {
  id: string;
  poNumber: string;
  supplierName: string;
  status: PurchaseOrderStatus;
  orderDate: string;
  receivedAt: string | null;
  notes: string | null;
  items: PurchaseOrderItem[];
};

/** 2 box isi 24 → "2 box (48 pcs)"; dipesan per pcs → "5 pcs". */
export function formatPoQty(qty: number, packSize: number) {
  return packSize > 1 ? `${qty} box (${(qty * packSize).toLocaleString("id-ID")} pcs)` : `${qty} pcs`;
}
