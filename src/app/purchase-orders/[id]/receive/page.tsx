"use client";

import { formatPoQty, type PurchaseOrderDetail } from "@/lib/purchase-order";
import { useState, use, useEffect } from "react";
import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { ArrowLeft, CheckCircle, Info, AlertTriangle, Loader2, Package } from "lucide-react";


export default function ReceiveGoodsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const unwrappedParams = use(params);
  const router = useRouter();
  
  const [po, setPo] = useState<PurchaseOrderDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  
  const [receivedQty, setReceivedQty] = useState<Record<string, number>>({});
  const [expiry, setExpiry] = useState<Record<string, string>>({});
  const [cost, setCost] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showConfirmWarning, setShowConfirmWarning] = useState(false);
  // Barang baru dari PO: data yang dilengkapi saat diterima, per item PO.
  const [newInfo, setNewInfo] = useState<Record<string, { categoryId: string; price: string; barcode: string }>>({});
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    fetch("/api/categories")
      .then((res) => res.json())
      .then((json) => { if (json.success) setCategories([...json.data].sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name))); })
      .catch((e) => console.error(e));
  }, []);
  
  useEffect(() => {
    fetch(`/api/purchase-orders/${unwrappedParams.id}`)
      .then(res => res.json())
      .then(json => {
        if(json.success && json.data) {
          setPo(json.data);
          // Initialize form state
          setReceivedQty(
            Object.fromEntries((json.data as PurchaseOrderDetail).items.map((item) => [item.id, item.quantity]))
          );
          // Diisi harga modal sekarang per satuan pesanan (mis. per dus); ubah bila harga dari supplier ini berbeda.
          setCost(Object.fromEntries((json.data as PurchaseOrderDetail).items.map((item) => [item.id, item.isNewProduct ? "" : String(item.cost * item.packSize)])));
        }
        setIsLoading(false);
      })
      .catch(err => {
        console.error(err);
        setIsLoading(false);
      });
  }, [unwrappedParams.id]);

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] space-y-4">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
        <p className="text-muted-foreground">Memuat data penerimaan...</p>
      </div>
    );
  }

  if (!po) return notFound();
  
  if (po.status !== "dipesan") {
    // Cannot receive if already received or cancelled
    router.replace(`/purchase-orders/${unwrappedParams.id}`);
    return null;
  }

  const handleQtyChange = (itemId: string, value: string) => {
    const parsed = Math.max(0, parseInt(value) || 0);
    setReceivedQty((prev) => ({ ...prev, [itemId]: parsed }));
    // reset warning if user edits
    setShowConfirmWarning(false);
  };

  // Total dalam pcs agar pesanan dengan satuan berbeda bisa dijumlah.
  const totalOrdered = po.items.reduce((sum, item) => sum + item.quantity * item.packSize, 0);
  const totalReceiving = po.items.reduce((sum, item) => sum + (receivedQty[item.id] ?? item.quantity) * item.packSize, 0);

  const itemsWithSelisih = po.items.filter(
    (item) => (receivedQty[item.id] ?? item.quantity) !== item.quantity
  );
  const itemsZeroed = po.items.filter(
    (item) => (receivedQty[item.id] ?? item.quantity) === 0
  );
  const hasSelisih = itemsWithSelisih.length > 0;

  const setNewField = (itemId: string, field: "categoryId" | "price" | "barcode", value: string) =>
    setNewInfo((prev) => ({ ...prev, [itemId]: { ...(prev[itemId] ?? { categoryId: "", price: "", barcode: "" }), [field]: value } }));

  const handleConfirmClick = () => {
    // Barang baru yang datang wajib diberi kategori dan harga jual agar bisa dijual.
    const incomplete = po.items.find(
      (item) => item.isNewProduct && (receivedQty[item.id] ?? item.quantity) > 0 && (!newInfo[item.id]?.categoryId || newInfo[item.id]?.price === "" || newInfo[item.id]?.price === undefined)
    );
    if (incomplete) {
      alert(`Lengkapi kategori dan harga jual untuk barang baru "${incomplete.name}".`);
      return;
    }
    if (hasSelisih) {
      setShowConfirmWarning(true);
    } else {
      executeReceive();
    }
  };

  const handleFinalConfirm = () => {
    executeReceive();
  };
  
  const executeReceive = async () => {
    setIsSubmitting(true);
    try {
      const receivedItemsPayload = po.items.map((item) => ({
        productId: item.productId,
        qty: receivedQty[item.id] ?? 0,
        expiryDate: expiry[item.id] || undefined,
        cost: cost[item.id] === "" ? undefined : Number(cost[item.id]),
        ...(item.isNewProduct && newInfo[item.id]
          ? { newProduct: { categoryId: newInfo[item.id].categoryId, price: Number(newInfo[item.id].price), barcode: newInfo[item.id].barcode } }
          : {}),
      }));
      
      const res = await fetch("/api/purchase-orders/receive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poId: po.id,
          receivedItems: receivedItemsPayload
        })
      });
      const json = await res.json();
      if (json.success) {
        setSubmitted(true);
      } else {
        alert(json.message || "Gagal memproses penerimaan");
      }
    } catch (e) {
      console.error(e);
      alert("Terjadi kesalahan jaringan");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submitted) {
    const receiveTime = new Date().toLocaleString("id-ID", {
      day: "numeric", month: "long", year: "numeric",
      hour: "2-digit", minute: "2-digit"
    });
    return (
      <div className="p-6 max-w-lg mx-auto text-center space-y-6 mt-8">
        <div className="flex justify-center">
          <CheckCircle className="w-16 h-16 text-green-500" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Penerimaan Berhasil!</h1>
          <p className="text-muted-foreground mt-2">
            {po.poNumber} dari {po.supplierName} telah dikonfirmasi pada {receiveTime}.
            <br/><br/>
            {totalReceiving === 0
              ? "Tidak ada barang yang diterima, stok tidak berubah."
              : "Stok produk telah diperbarui secara otomatis."}
          </p>
        </div>

        <Button asChild className="w-full">
          <Link href="/purchase-orders">Kembali ke Daftar PO</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {/* Back & Header */}
      <div>
        <Button
          variant="ghost"
          size="sm"
          className="mb-4 flex items-center gap-1 -ml-2 text-muted-foreground"
          asChild
        >
          <Link href={`/purchase-orders/${unwrappedParams.id}`}>
            <ArrowLeft className="w-4 h-4" />
            Kembali ke Detail PO
          </Link>
        </Button>

        <div>
          <h1 className="text-3xl font-bold tracking-tight">Proses Penerimaan Barang</h1>
          <p className="text-muted-foreground">
            {po.poNumber} · {po.supplierName}
          </p>
        </div>
      </div>

      {/* Info Alert */}
      <Alert>
        <Info className="h-4 w-4" />
        <AlertTitle>Petunjuk</AlertTitle>
        <AlertDescription>
          Periksa fisik barang yang datang. Ubah jumlah diterima jika ada selisih
          dengan jumlah yang dipesan. Jumlah yang dikosongkan (0) dianggap tidak diterima.
          Jumlah diterima dan harga modal diisi dalam satuan pesanannya (mis. per dus atau per renceng).
        </AlertDescription>
      </Alert>

      {/* Items Input Table */}
      <div className="border rounded-md">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nama Barang</TableHead>
              <TableHead>Barcode</TableHead>
              <TableHead className="text-center">Qty Dipesan</TableHead>
              <TableHead className="text-center w-[160px]">Qty Diterima</TableHead>
              <TableHead className="text-center w-[150px]">Harga Modal (Rp)</TableHead>
              <TableHead className="text-center w-[170px]">Kadaluarsa</TableHead>
              <TableHead className="text-center">Selisih</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {po.items?.length === 0 ? (
               <TableRow>
                 <TableCell colSpan={7} className="text-center py-6 text-muted-foreground">
                   <Package className="w-8 h-8 mx-auto mb-2 opacity-20" />
                   Tidak ada barang
                 </TableCell>
               </TableRow>
            ) : po.items.map((item) => {
              const received = receivedQty[item.id] ?? item.quantity;
              const diff = received - item.quantity;
              return (
                <TableRow key={item.id}>
                  <TableCell className="font-medium align-top">
                    {item.name}
                    {item.isNewProduct && (
                      <div className="mt-2 grid gap-2 rounded-md border border-orange-200 bg-orange-50/60 p-2 text-xs font-normal min-w-[220px]">
                        <div className="text-orange-800">Barang baru: lengkapi agar bisa dijual</div>
                        <label className="grid gap-1">
                          Kategori
                          <select
                            aria-label={`Kategori ${item.name}`}
                            className="h-8 rounded-md border bg-white px-2 text-sm"
                            value={newInfo[item.id]?.categoryId ?? ""}
                            onChange={(e) => setNewField(item.id, "categoryId", e.target.value)}
                          >
                            <option value="">Pilih kategori</option>
                            {categories.map((c) => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </select>
                        </label>
                        <label className="grid gap-1">
                          Harga jual per pcs (Rp)
                          <Input type="number" min={0} aria-label={`Harga jual ${item.name}`} className="h-8 bg-white" value={newInfo[item.id]?.price ?? ""} onChange={(e) => setNewField(item.id, "price", e.target.value)} />
                        </label>
                        <label className="grid gap-1">
                          Barcode (kosongkan bila tidak ada)
                          <Input aria-label={`Barcode ${item.name}`} className="h-8 bg-white" value={newInfo[item.id]?.barcode ?? ""} onChange={(e) => setNewField(item.id, "barcode", e.target.value)} />
                        </label>
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-sm">{item.isNewProduct ? "-" : item.barcode}</TableCell>
                  <TableCell className="text-center">{formatPoQty(item.quantity, item.packSize, item.packUnit)}</TableCell>
                  <TableCell className="text-center">
                    <Input
                      type="number"
                      min={0}
                      aria-label={`Jumlah diterima ${item.name}`}
                      value={received}
                      onChange={(e) => handleQtyChange(item.id, e.target.value)}
                      className="w-24 mx-auto text-center font-bold"
                    />
                    <div className="text-xs text-muted-foreground mt-1">
                      {item.packUnit !== "pcs" ? `${item.packUnit} = ${(received * item.packSize).toLocaleString("id-ID")} pcs` : "pcs"}
                    </div>
                  </TableCell>
                  <TableCell className="text-center">
                    <Input
                      type="number"
                      min={0}
                      aria-label={`Harga modal ${item.name}`}
                      value={cost[item.id] ?? ""}
                      onChange={(e) => setCost((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      className="w-[130px] mx-auto text-right"
                    />
                    <div className="text-xs text-muted-foreground mt-1">{item.packUnit !== "pcs" ? `per ${item.packUnit} (isi ${item.packSize})` : "per pcs"}</div>
                  </TableCell>
                  <TableCell className="text-center">
                    <Input
                      type="date"
                      aria-label={`Tanggal kadaluarsa ${item.name}`}
                      value={expiry[item.id] ?? ""}
                      onChange={(e) => setExpiry((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      className="w-[150px] mx-auto"
                    />
                  </TableCell>
                  <TableCell className="text-center">
                    {diff === 0 ? (
                      <Badge variant="secondary" className="text-green-700 bg-green-50 border-green-200">Sesuai</Badge>
                    ) : diff < 0 ? (
                      <Badge variant="destructive">{diff}</Badge>
                    ) : (
                      <Badge variant="outline" className="text-brand-green bg-brand-green/10 border-brand-green/30">+{diff}</Badge>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {/* Selisih Warning */}
      {showConfirmWarning && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Ada Selisih pada {itemsWithSelisih.length} Barang</AlertTitle>
          <AlertDescription className="space-y-2 mt-2">
            <ul className="list-disc pl-4 text-sm space-y-1">
              {itemsWithSelisih.map((item) => {
                const received = receivedQty[item.id] ?? item.quantity;
                const diff = received - item.quantity;
                return (
                  <li key={item.id}>
                    <span className="font-medium">{item.name}</span>:{" "}
                    dipesan {formatPoQty(item.quantity, item.packSize, item.packUnit)}, diterima {formatPoQty(received, item.packSize, item.packUnit)}{" "}
                    ({diff > 0 ? `+${diff}` : diff})
                  </li>
                );
              })}
            </ul>
            {totalReceiving === 0 && (
              <p className="text-sm mt-2 font-medium">
                Tidak ada barang yang diterima: stok tidak berubah dan PO ini ditutup.
              </p>
            )}
            <p className="text-sm mt-2">Tetap konfirmasi dengan jumlah di atas?</p>
            <div className="flex gap-2 mt-2">
              <Button size="sm" variant="outline" onClick={() => setShowConfirmWarning(false)}>
                Koreksi Dulu
              </Button>
              <Button size="sm" variant="destructive" onClick={handleFinalConfirm} disabled={isSubmitting}>
                {isSubmitting && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
                Ya, Konfirmasi Tetap
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* Summary & Action */}
      <div className="flex items-center justify-between border-t pt-4">
        <div className="text-sm text-muted-foreground">
          Total diterima: <span className="font-semibold text-foreground">{totalReceiving.toLocaleString("id-ID")}</span> / {totalOrdered.toLocaleString("id-ID")} pcs
          {itemsZeroed.length > 0 && (
            <span className="ml-2 text-destructive">· {itemsZeroed.length} barang tidak diterima</span>
          )}
        </div>
        <div className="flex gap-3">
          <Button variant="outline" asChild>
            <Link href={`/purchase-orders/${unwrappedParams.id}`}>Batal</Link>
          </Button>
          <Button onClick={handleConfirmClick} className="flex items-center gap-2" disabled={isSubmitting || showConfirmWarning}>
            {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
            Konfirmasi Penerimaan
          </Button>
        </div>
      </div>
    </div>
  );
}
