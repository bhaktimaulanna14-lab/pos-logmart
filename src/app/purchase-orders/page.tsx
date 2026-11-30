"use client";

import { useConfirm } from "@/components/confirm-dialog";
import { formatTanggal } from "@/lib/format";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Search, PackagePlus, ChevronRight, Package, Loader2 } from "lucide-react";
import { PurchaseOrderFormDialog } from "./_components/po-form-dialog";

export default function PurchaseOrdersPage() {
  const [confirm, confirmDialog] = useConfirm();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("semua");
  const [pos, setPos] = useState<{ id: string; poNumber: string; supplierName: string; orderDate: string; status: string }[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const fetchPOs = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/purchase-orders/pending");
      const json = await res.json();
      if (json.success) {
        setPos(json.data);
      }
    } catch (error) {
      console.error(error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPOs();
  }, [fetchPOs]);

  const filteredPOs = pos.filter((po) => {
    const matchesSearch =
      po.poNumber?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      po.supplierName?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === "semua" || po.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  // PO baru: tawarkan unduh PDF untuk diserahkan ke supplier.
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const handleCreated = async (saved: { id: string; poNumber: string }) => {
    fetchPOs();
    // Header attachment: file terunduh tanpa meninggalkan halaman.
    if (await confirm({ title: `${saved.poNumber} berhasil dibuat`, description: "Unduh PDF untuk diserahkan ke supplier?", confirmLabel: "Unduh PDF" })) {
      window.location.href = new URL(`/api/purchase-orders/${saved.id}/pdf`, window.location.origin).href;
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Penerimaan Supplier</h1>
          <p className="text-muted-foreground">
            Kelola pesanan pembelian (PO) dan penerimaan barang dari supplier.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" asChild>
            <Link href="/purchase-orders/history">Riwayat Penerimaan</Link>
          </Button>
          <Button className="flex items-center gap-2" onClick={() => setIsCreateOpen(true)}>
            <PackagePlus className="w-4 h-4" />
            Buat PO Baru
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div className="border rounded-lg p-4">
          <p className="text-sm text-muted-foreground">Menunggu Diterima</p>
          <p className="text-3xl font-bold text-yellow-500">
            {pos.filter((p) => p.status === "dipesan").length}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Cari No. PO atau supplier..."
            className="pl-8"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="w-[200px]">
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v ?? "semua")}>
            <SelectTrigger>
              <SelectValue placeholder="Semua Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="semua">Semua Status</SelectItem>
              <SelectItem value="dipesan">Menunggu Diterima</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Desktop Table */}
      <div className="hidden md:block border rounded-md bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>No. PO</TableHead>
              <TableHead>Supplier</TableHead>
              <TableHead>Tanggal Pesan</TableHead>
              <TableHead className="text-center">Status</TableHead>
              <TableHead className="text-right">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center py-6">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" />
                </TableCell>
              </TableRow>
            ) : filteredPOs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center py-6 text-muted-foreground">
                  <Package className="w-8 h-8 mx-auto mb-2 opacity-20" />
                  Belum ada PO yang tertunda.
                </TableCell>
              </TableRow>
            ) : (
              filteredPOs.map((po) => (
                <TableRow key={po.id}>
                  <TableCell className="font-medium">{po.poNumber}</TableCell>
                  <TableCell>{po.supplierName}</TableCell>
                  <TableCell>{formatTanggal(po.orderDate)}</TableCell>
                  <TableCell className="text-center">
                    <Badge variant="outline" className="text-yellow-700 bg-yellow-50 border-yellow-200">
                      Menunggu
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="sm" asChild>
                      <Link href={`/purchase-orders/${po.id}`}>
                        Detail <ChevronRight className="w-4 h-4 ml-1" />
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Mobile Cards */}
      <div className="md:hidden flex flex-col gap-3 pb-8">
        {isLoading ? (
          <div className="text-center py-8 text-slate-500 border rounded-lg bg-slate-50">
            <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-muted-foreground" />
            Memuat data...
          </div>
        ) : filteredPOs.length === 0 ? (
          <div className="text-center py-8 text-slate-500 border rounded-lg bg-slate-50">
            <Package className="w-8 h-8 mx-auto mb-2 opacity-20" />
            Belum ada PO yang tertunda.
          </div>
        ) : (
          filteredPOs.map((po) => (
            <div key={po.id} className="bg-white border rounded-lg p-4 shadow-sm flex flex-col gap-3">
              <div className="flex justify-between items-start">
                <div>
                  <div className="font-bold text-slate-900">{po.poNumber}</div>
                  <div className="text-xs text-slate-500">{formatTanggal(po.orderDate)}</div>
                </div>
                <Badge variant="outline" className="text-yellow-700 bg-yellow-50 border-yellow-200 text-[10px] px-1.5 py-0">
                  Menunggu
                </Badge>
              </div>
              
              <div className="pt-2 border-t border-slate-100">
                <div className="text-xs text-slate-400">Supplier</div>
                <div className="font-medium text-slate-800">{po.supplierName}</div>
              </div>

              <div className="flex justify-end pt-1">
                <Button variant="outline" size="sm" className="h-8 text-brand-green border-brand-green/30 hover:bg-brand-green/10 w-full" asChild>
                  <Link href={`/purchase-orders/${po.id}`}>
                    Lihat Detail
                  </Link>
                </Button>
              </div>
            </div>
          ))
        )}
      </div>

      <PurchaseOrderFormDialog open={isCreateOpen} onOpenChange={setIsCreateOpen} onSaved={handleCreated} />
      {confirmDialog}
    </div>
  );
}
