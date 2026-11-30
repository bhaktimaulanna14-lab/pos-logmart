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

/** qty = jumlah dalam satuan packUnit (mis. 2 dus); packSize = isi per satuan dalam pcs (1 untuk pcs). */
type FormItem = { productId: string; name: string; barcode: string; stock: number; qty: number | ""; packUnit: PackUnit; packSize: number | "" };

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
    po?.items.map((i) => ({ productId: i.productId, name: i.name, barcode: i.barcode, stock: i.stock, qty: i.quantity, packUnit: i.packUnit, packSize: i.packSize })) ?? []
  );
  const [errorMessage, setErrorMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Barang yang sama dipilih lagi menambah jumlahnya.
  const addItem = (product: ProductOption) => {
    setItems((list) => {
      const existing = list.find((i) => i.productId === product.id);
      if (existing) return list.map((i) => (i === existing ? { ...i, qty: (Number(i.qty) || 0) + 1 } : i));
      return [...list, { productId: product.id, name: product.name, barcode: product.barcode, stock: product.stock, qty: 1, packUnit: "pcs", packSize: 1 }];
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
        items: items.map((i) => ({ productId: i.productId, qty: Number(i.qty), packUnit: i.packUnit, packSize: Number(i.packSize) })),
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
      <DialogContent className="sm:max-w-[680px]">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Ubah ${po.poNumber}` : "Buat Purchase Order Baru"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 pt-4">
          {errorMessage && (
            <div role="alert" className="p-3 bg-red-50 text-red-600 text-sm rounded-md border border-red-200">{errorMessage}</div>
          )}
          <div className="grid grid-cols-2 gap-4">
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

          <div className="space-y-3 pt-2">
            <Label>Daftar Barang Pesanan</Label>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Cari barang — ketik nama atau scan/ketik barcode lalu Enter</Label>
              <ProductSearch onSelect={addItem} />
              <p className="text-xs text-muted-foreground">
                Barang yang sama dipilih lagi akan menambah jumlahnya. Pilih satuan (pcs, renceng, box, dus, krat); selain pcs, isi jumlah pcs per satuannya (mis. 1 dus = 24).
              </p>
            </div>

            <div className="mt-4 max-h-[200px] overflow-y-auto">
              <div className="hidden md:block border rounded-md">
                <Table>
                  <TableHeader className="bg-slate-50 sticky top-0">
                    <TableRow>
                      <TableHead>Nama Barang</TableHead>
                      <TableHead className="text-center w-20">Jumlah</TableHead>
                      <TableHead className="text-center w-28">Satuan</TableHead>
                      <TableHead className="text-center w-20">Isi (pcs)</TableHead>
                      <TableHead className="w-12 text-center"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-4 text-muted-foreground italic">Belum ada barang ditambahkan.</TableCell>
                      </TableRow>
                    ) : (
                      items.map((item) => (
                        <TableRow key={item.productId}>
                          <TableCell className="font-medium">
                            {item.name}
                            <div className="text-xs text-muted-foreground font-normal">{item.barcode} · stok sekarang {item.stock}</div>
                          </TableCell>
                          <TableCell className="text-center">
                            <NumberInput item={item} field="qty" onChange={changeField} className="h-8 w-16 mx-auto text-center" />
                            <PcsHint item={item} />
                          </TableCell>
                          <TableCell className="text-center align-top">
                            <UnitSelect item={item} onChange={changeUnit} />
                          </TableCell>
                          <TableCell className="text-center align-top">
                            <NumberInput item={item} field="packSize" onChange={changeField} className="h-8 w-16 mx-auto text-center" />
                          </TableCell>
                          <TableCell className="text-center p-0">
                            <RemoveButton item={item} onRemove={removeItem} />
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>

              <div className="md:hidden flex flex-col gap-2">
                {items.length === 0 ? (
                  <div className="text-center py-4 text-muted-foreground italic border rounded-md">Belum ada barang ditambahkan.</div>
                ) : (
                  items.map((item) => (
                    <div key={item.productId} className="flex flex-wrap items-center justify-between gap-2 p-3 border rounded-md">
                      <div className="min-w-0 basis-full">
                        <div className="font-bold truncate">{item.name}</div>
                        <div className="text-xs text-slate-500">{item.barcode}</div>
                      </div>
                      <div className="shrink-0 text-center">
                        <NumberInput item={item} field="qty" onChange={changeField} className="h-8 w-16 text-center" />
                        <PcsHint item={item} />
                      </div>
                      <UnitSelect item={item} onChange={changeUnit} />
                      <div className="shrink-0 text-center">
                        <NumberInput item={item} field="packSize" onChange={changeField} className="h-8 w-16 text-center" />
                        <div className="text-[10px] text-muted-foreground">isi (pcs)</div>
                      </div>
                      <RemoveButton item={item} onRemove={removeItem} />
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

function UnitSelect({ item, onChange }: { item: FormItem; onChange: (productId: string, unit: PackUnit) => void }) {
  return (
    <Select value={item.packUnit} onValueChange={(v) => v && onChange(item.productId, v as PackUnit)}>
      <SelectTrigger aria-label={`Satuan ${item.name}`} className="h-8 w-24 mx-auto">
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

/** Selain pcs: tampilkan total pcs yang akan masuk stok. */
function PcsHint({ item }: { item: FormItem }) {
  const qty = Number(item.qty);
  const packSize = Number(item.packSize);
  if (item.packUnit === "pcs" || !qty || !packSize) return <div className="text-[10px] text-muted-foreground">{item.packUnit}</div>;
  return <div className="text-[10px] text-muted-foreground">{item.packUnit} = {(qty * packSize).toLocaleString("id-ID")} pcs</div>;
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
