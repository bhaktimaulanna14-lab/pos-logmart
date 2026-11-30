"use client";

import { useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ProductSearch, type ProductOption } from "@/components/ProductSearch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PACK_UNITS, type PackUnit, type PurchaseOrderDetail } from "@/lib/purchase-order";

/**
 * qty = jumlah dalam satuan packUnit (mis. 2 dus); packSize = isi per satuan dalam pcs (1 untuk pcs).
 * isNew = barang belum terdaftar di toko. Yang baru diketik di form ini memakai productId sementara "baru:<NAMA>".
 */
type FormItem = { productId: string; name: string; barcode: string; stock: number; qty: number | ""; packUnit: PackUnit; packSize: number | ""; isNew: boolean };

const isUnsavedNew = (item: FormItem) => item.productId.startsWith("baru:");

const today = () => new Date().toISOString().split("T")[0];

/**
 * Form PO: membuat PO baru, atau mengubah PO yang belum diterima bila `po` diisi.
 * Isian diambil dari `po` saat komponen dibuat; beri `key` baru untuk mengisi ulang.
 */
export function PurchaseOrderFormDialog({
  open, onOpenChange, po, onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  po?: PurchaseOrderDetail;
  onSaved: (saved: { id: string; poNumber: string }) => void;
}) {
  const isEdit = po != null;
  const [supplierName, setSupplierName] = useState(po?.supplierName ?? "");
  const [orderDate, setOrderDate] = useState(po?.orderDate ?? today());
  const [notes, setNotes] = useState(po?.notes ?? "");
  const [items, setItems] = useState<FormItem[]>(
    po?.items.map((i) => ({ productId: i.productId, name: i.name, barcode: i.barcode, stock: i.stock, qty: i.quantity, packUnit: i.packUnit, packSize: i.packSize, isNew: i.isNewProduct })) ?? []
  );
  const [errorMessage, setErrorMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Barang yang sama dipilih lagi menambah jumlahnya.
  const addItem = (product: ProductOption) => {
    setItems((list) => {
      const existing = list.find((i) => i.productId === product.id);
      if (existing) return list.map((i) => (i === existing ? { ...i, qty: (Number(i.qty) || 0) + 1 } : i));
      return [...list, { productId: product.id, name: product.name, barcode: product.barcode, stock: product.stock, qty: 1, packUnit: "pcs", packSize: 1, isNew: false }];
    });
  };

  // Barang yang belum terdaftar: cukup namanya; didaftarkan lengkap saat PO diterima.
  const addNewItem = (typed: string) => {
    const name = typed.trim().replace(/\s+/g, " ").toUpperCase();
    const productId = `baru:${name}`;
    setItems((list) => {
      const existing = list.find((i) => i.productId === productId);
      if (existing) return list.map((i) => (i === existing ? { ...i, qty: (Number(i.qty) || 0) + 1 } : i));
      return [...list, { productId, name, barcode: "", stock: 0, qty: 1, packUnit: "pcs", packSize: 1, isNew: true }];
    });
  };

  const changeField = (productId: string, field: "qty" | "packSize", value: string) => {
    const n = value === "" ? "" : Math.max(0, Math.floor(Number(value) || 0));
    setItems((list) => list.map((i) => (i.productId === productId ? { ...i, [field]: n } : i)));
  };

  // Ganti satuan: pcs selalu isi 1; satuan lain isinya dikosongkan agar diisi sesuai barangnya.
  const changeUnit = (productId: string, packUnit: PackUnit) => {
    setItems((list) => list.map((i) => (i.productId === productId ? { ...i, packUnit, packSize: packUnit === "pcs" ? 1 : "" } : i)));
  };

  const removeItem = (productId: string) => setItems((list) => list.filter((i) => i.productId !== productId));

  const save = async () => {
    setErrorMessage("");
    if (!supplierName.trim()) return setErrorMessage("Nama supplier harus diisi.");
    if (!orderDate) return setErrorMessage("Tanggal pengadaan harus diisi.");
    if (items.length === 0) return setErrorMessage("Minimal 1 barang harus ditambahkan.");
    if (items.some((i) => !Number.isInteger(Number(i.qty)) || Number(i.qty) <= 0)) {
      return setErrorMessage("Jumlah setiap barang harus lebih dari 0.");
    }
    const noSize = items.find((i) => i.packUnit !== "pcs" && (i.packSize === "" || !Number.isInteger(Number(i.packSize)) || Number(i.packSize) < 1));
    if (noSize) return setErrorMessage(`Isi per ${noSize.packUnit} untuk ${noSize.name} harus diisi (jumlah pcs dalam 1 ${noSize.packUnit}).`);

    setIsSaving(true);
    try {
      const payload = {
        supplierName,
        orderDate,
        notes,
        items: items.map((i) => ({
          ...(isUnsavedNew(i) ? { newName: i.name } : { productId: i.productId }),
          qty: Number(i.qty),
          packUnit: i.packUnit,
          packSize: Number(i.packSize),
        })),
      };
      const res = await fetch(isEdit ? `/api/purchase-orders/${po.id}` : "/api/purchase-orders", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isEdit ? { action: "update", ...payload } : payload),
      });
      const json = await res.json();
      if (!json.success) return setErrorMessage(json.message || "Gagal menyimpan PO.");
      if (!isEdit) {
        // Form baru dikosongkan agar siap untuk PO berikutnya.
        setSupplierName("");
        setOrderDate(today());
        setNotes("");
        setItems([]);
      }
      onOpenChange(false);
      onSaved(isEdit ? { id: po.id, poNumber: po.poNumber } : json.data);
    } catch (e) {
      console.error(e);
      setErrorMessage("Terjadi kesalahan jaringan.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[760px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Ubah ${po.poNumber}` : "Buat Purchase Order Baru"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 pt-4">
          {errorMessage && (
            <div role="alert" className="p-3 bg-red-50 text-red-600 text-sm rounded-md border border-red-200">{errorMessage}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="supplier">Nama Supplier</Label>
              <Input id="supplier" placeholder="Contoh: PT Sumber Rejeki" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="orderDate">Tanggal Pengadaan</Label>
              <Input id="orderDate" type="date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="notes">Catatan Pengadaan</Label>
            <Input id="notes" placeholder="Catatan opsional..." value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div className="space-y-2 pt-2">
            <Label>Daftar Barang Pesanan</Label>
            <ProductSearch onSelect={addItem} onCreateNew={addNewItem} />
            <p className="text-xs text-muted-foreground">
              Ketik nama atau scan barcode lalu Enter. Barang yang belum ada di toko bisa dipesan sebagai barang baru. Selain pcs, isi berapa pcs dalam 1 satuan (mis. 1 dus = 24).
            </p>

            <div className="rounded-md border md:max-h-[45vh] md:overflow-y-auto">
              <Table className="hidden md:table">
                <TableHeader className="bg-slate-50 sticky top-0 z-10">
                  <TableRow>
                    <TableHead>Nama Barang</TableHead>
                    <TableHead className="text-center w-20">Jumlah</TableHead>
                    <TableHead className="text-center w-28">Satuan</TableHead>
                    <TableHead className="text-center w-20">Isi (pcs)</TableHead>
                    <TableHead className="text-right w-20">Total</TableHead>
                    <TableHead className="w-10"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-4 text-muted-foreground italic">Belum ada barang ditambahkan.</TableCell>
                    </TableRow>
                  ) : (
                    items.map((item) => (
                      <TableRow key={item.productId}>
                        <TableCell className="font-medium whitespace-normal">
                          {item.name}
                          <ItemSubtitle item={item} />
                        </TableCell>
                        <TableCell>
                          <NumberInput item={item} field="qty" onChange={changeField} className="h-8 w-16 mx-auto text-center" />
                        </TableCell>
                        <TableCell>
                          <UnitSelect item={item} onChange={changeUnit} />
                        </TableCell>
                        <TableCell>
                          <NumberInput item={item} field="packSize" onChange={changeField} className="h-8 w-16 mx-auto text-center" />
                        </TableCell>
                        <TableCell className="text-right text-sm text-muted-foreground whitespace-nowrap">{totalPcsLabel(item)}</TableCell>
                        <TableCell className="p-0 text-center">
                          <RemoveButton item={item} onRemove={removeItem} />
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>

              <div className="md:hidden divide-y">
                {items.length === 0 ? (
                  <div className="text-center py-4 text-muted-foreground italic">Belum ada barang ditambahkan.</div>
                ) : (
                  items.map((item) => (
                    <div key={item.productId} className="p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium">{item.name}</div>
                          <ItemSubtitle item={item} />
                        </div>
                        <RemoveButton item={item} onRemove={removeItem} />
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs text-muted-foreground">
                        <div className="space-y-1">Jumlah<NumberInput item={item} field="qty" onChange={changeField} className="h-8 w-full text-center" /></div>
                        <div className="space-y-1">Satuan<UnitSelect item={item} onChange={changeUnit} /></div>
                        <div className="space-y-1">Isi (pcs)<NumberInput item={item} field="packSize" onChange={changeField} className="h-8 w-full text-center" /></div>
                      </div>
                      <div className="text-right text-xs text-muted-foreground">Total: {totalPcsLabel(item)}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
        <DialogFooter className="mt-6">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>Batal</Button>
          <Button onClick={save} disabled={items.length === 0 || !supplierName || isSaving}>
            {isSaving && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
            {isEdit ? "Simpan Perubahan" : "Simpan PO"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NumberInput({
  item, field, onChange, className,
}: {
  item: FormItem;
  field: "qty" | "packSize";
  onChange: (productId: string, field: "qty" | "packSize", value: string) => void;
  className: string;
}) {
  return (
    <Input
      type="number"
      min="1"
      aria-label={`${field === "qty" ? "Jumlah" : `Isi pcs per ${item.packUnit}`} ${item.name}`}
      className={className}
      value={item[field]}
      // Pesanan per pcs: isinya pasti 1.
      disabled={field === "packSize" && item.packUnit === "pcs"}
      onChange={(e) => onChange(item.productId, field, e.target.value)}
    />
  );
}

function ItemSubtitle({ item }: { item: FormItem }) {
  if (item.isNew) {
    return (
      <div className="text-xs font-normal">
        <span className="rounded bg-brand-orange-light/15 px-1.5 py-0.5 text-orange-800">Barang baru</span>{" "}
        <span className="text-muted-foreground">didaftarkan saat diterima</span>
      </div>
    );
  }
  return <div className="text-xs text-muted-foreground font-normal">{item.barcode} · stok {item.stock}</div>;
}

function UnitSelect({ item, onChange }: { item: FormItem; onChange: (productId: string, unit: PackUnit) => void }) {
  return (
    <Select value={item.packUnit} onValueChange={(v) => v && onChange(item.productId, v as PackUnit)}>
      <SelectTrigger aria-label={`Satuan ${item.name}`} className="h-8 w-full min-w-24">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PACK_UNITS.map((u) => (
          <SelectItem key={u} value={u}>{u}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Jumlah pcs yang akan masuk stok, mis. "30 pcs"; "-" bila isi belum diketik. */
function totalPcsLabel(item: FormItem) {
  const pcs = Number(item.qty) * Number(item.packSize);
  return pcs > 0 ? `${pcs.toLocaleString("id-ID")} pcs` : "-";
}

function RemoveButton({ item, onRemove }: { item: FormItem; onRemove: (productId: string) => void }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`Hapus ${item.name} dari PO`}
      className="h-8 w-8 text-red-500 hover:text-red-600 hover:bg-red-50 shrink-0"
      onClick={() => onRemove(item.productId)}
    >
      <Trash2 className="w-4 h-4" />
    </Button>
  );
}
