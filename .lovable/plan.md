## Fitur: Quotation (Penawaran)

### Penempatan Menu
1. **My Performance → My Quotations** (halaman list milik sales/supervisor)
2. **Deal Detail Dialog → tombol "Generate Quotation"** (auto-fill dari deal)
3. **Menu Reports → Quotation** (khusus admin/super_admin: lihat semua)

### Database (migration)

**Table `quotations`**
- `id`, `quotation_number` (unique, format `QTN/YYYYMMDD.NNN`), `deal_id` (nullable — mode manual), `account_id`, `sales_id`
- `title`, `valid_until` (date), `currency` (default IDR), `tax_percent` (default 11), `discount_percent`, `notes`, `terms_conditions`
- `subtotal`, `discount_amount`, `tax_amount`, `total_amount` (numeric)
- `pic_name`, `pic_email`, `pic_contact` (snapshot dari account)
- `status` enum (`draft`, `sent`, `accepted`, `rejected`, `expired`)
- `sent_at`, `responded_at`, `created_at`, `updated_at`

**Table `quotation_items`**
- `id`, `quotation_id` (FK cascade), `product_id` (nullable), `product_name`, `category`, `unit`, `qty`, `price_per_unit`, `discount_percent`, `line_total`, `sort_order`

**RPC `generate_quotation_number(_date date)`** — SECURITY DEFINER, auto-increment sequence harian: `QTN/20260707.001`, `.002`, dst.

**RLS**
- SELECT: `super_admin`/`admin`/`staff` semua; sales melihat miliknya + supervisor chain
- INSERT/UPDATE/DELETE: owner (`sales_id = auth.uid()`) untuk draft; admin bebas; status `sent`/`accepted`/`rejected` tidak bisa diedit non-admin (hanya update status)

**GRANT** `SELECT, INSERT, UPDATE, DELETE` ke `authenticated`; `ALL` ke `service_role`.

### Frontend

**Halaman baru `src/pages/MyQuotations.tsx`**
- Tabel list quotation user (kolom: No, Tanggal, Customer, Total, Status, Valid Until, Aksi)
- Filter: status, bulan, tahun, customer
- Tombol "Buat Quotation Baru" → dialog form (mode manual / pilih deal)
- Action per row: View/Edit (draft only), Download (PDF/DOCX/XLSX), Update Status, Delete

**Dialog `src/components/quotations/QuotationFormDialog.tsx`**
- Mode toggle: **Dari Deal** (combobox deal → auto-fill account, produk, PIC) vs **Manual** (pilih account, tambah item manual)
- Field: title, valid_until, discount %, tax %, notes, T&C
- Items grid: pilih produk dari master, qty, price, line subtotal
- Live calc subtotal/discount/tax/total
- Simpan sebagai Draft atau langsung Sent

**Dialog `src/components/quotations/QuotationStatusDialog.tsx`** — update status + tanggal respons

**Export** — `src/lib/quotationExport.ts`:
- **PDF** via `jsPDF` + `autoTable` (kop surat KEMIKA, nomor, tanggal, customer, PIC, tabel item, total, T&C, tanda tangan sales)
- **XLSX** via `xlsx` (satu sheet ringkas + tabel item)
- **DOCX** via `docx` package (install `bun add docx`)

**Integrasi Deal Detail** — `src/components/pipeline/DealDetailDialog.tsx`:
- Tombol "Generate Quotation" → buka `QuotationFormDialog` dengan mode "Dari Deal" pre-selected

**Sidebar `src/components/AppSidebar.tsx`**:
- Tambah item `My Quotations` di grup My Performance
- Tambah item `Quotations` di grup Reports (admin only, list all)

**Route** — `/my-performance/quotations` dan `/reports/quotations` (reuse komponen, mode all-visible untuk admin)

### Formula & Aturan
- `line_total = qty * price_per_unit * (1 - discount_percent/100)`
- `subtotal = Σ line_total`
- `discount_amount = subtotal * discount_percent / 100`
- `tax_amount = (subtotal - discount_amount) * tax_percent / 100`
- `total_amount = subtotal - discount_amount + tax_amount`
- Auto-mark `expired` via edge function cron harian (opsional; awalnya cek di UI: `valid_until < today && status = 'sent'`)

### Info Lokasi Simpan
Toast setelah export menampilkan: "File `QTN-...pdf` tersimpan di folder Downloads browser Anda."

### Bahasa & Locale
Semua label Bahasa Indonesia. Currency IDR format ID locale. Tanggal `dd MMM yyyy`.
