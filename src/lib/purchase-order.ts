// Bentuk data dari GET /api/purchase-orders/[id], dipakai halaman detail PO dan halaman terima barang.

export type PurchaseOrderStatus = "dipesan" | "diterima" | "dibatalkan";

export type PurchaseOrderItem = {
  id: string;
  productId: string;
  name: string;
  barcode: string;
  /** Jumlah dalam satuan pesanan (packUnit), mis. 2 dus. */
  quantity: number;
  receivedQty: number;
  /** Isi per satuan pesanan dalam pcs (1 = dipesan per pcs). */
  packSize: number;
  packUnit: PackUnit;
  /** Barang baru yang dipesan sebelum terdaftar; dilengkapi (kategori, harga jual, barcode) saat diterima. */
  isNewProduct: boolean;
  /** Harga modal per satuan pesanan (per dus/box/...) saat diterima; null bila belum diterima. */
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

/** Satuan pesanan ke supplier. Selain pcs, isi per satuannya diketik di setiap baris PO. */
export const PACK_UNITS = ["pcs", "renceng", "box", "dus", "krat"] as const;
export type PackUnit = (typeof PACK_UNITS)[number];

/** 2 dus isi 24 → "2 dus (48 pcs)"; dipesan per pcs → "5 pcs". */
export function formatPoQty(qty: number, packSize: number, packUnit: string) {
  return packUnit !== "pcs" ? `${qty} ${packUnit} (${(qty * packSize).toLocaleString("id-ID")} pcs)` : `${qty} pcs`;
}
