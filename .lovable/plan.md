## Fitur yang akan ditambahkan

### 1. Editor Template Quotation (Admin/Super Admin)

**Tabel baru `quotation_templates`** (single-row global settings, di-key oleh `id='default'`)
- `company_name` (default "KEMIKA")
- `company_address` (multiline)
- `company_phone`, `company_email`, `company_website`
- `logo_url` (optional, upload ke storage `report-files`)
- `number_format` (default `QTN/YYYYMMDD.NNN`) — placeholder: `YYYY`, `MM`, `DD`, `NNN`
- `footer_text` (multiline, mis. "Terima kasih atas kepercayaan Anda")
- `default_terms_conditions` (multiline)
- `default_tax_percent`, `default_validity_days`
- `bank_info` (multiline — nama bank, no rekening, atas nama)
- `signature_name`, `signature_title` (tanda tangan default)

**RLS**: SELECT semua authenticated; INSERT/UPDATE hanya `super_admin`/`admin`.

**Halaman baru `Admin Panel → Tab "Template Quotation"`** (`src/components/admin/QuotationTemplateEditor.tsx`)
- Form lengkap dengan preview live PDF di sisi kanan
- Upload logo (optional)
- Reset ke default

**Update `src/lib/quotationExport.ts`** — terima parameter `template`, gunakan untuk kop/alamat/footer/bank di semua format (PDF, DOCX, XLSX).

**Update `generate_quotation_number` RPC** — baca `number_format` dari template, substitusi placeholder.

### 2. Filter Status & Pencarian di My Quotations

Halaman sudah memiliki filter status/bulan/tahun/search. Yang ditambahkan:
- Highlight/reset button "Bersihkan Filter"
- Chip counter per status di atas tabel (klik untuk quick-filter)
- Debounced search (200ms) untuk performa
- Tampilkan jumlah hasil ("Menampilkan X dari Y quotation")

### 3. Audit Trail Quotation

**Tabel baru `quotation_activity_log`**
- `id`, `quotation_id` (FK cascade), `user_id`, `user_name` (snapshot)
- `action` enum: `created`, `updated`, `status_changed`, `exported`, `deleted`
- `from_value`, `to_value` (text, mis. status lama→baru; format export "pdf")
- `details` (jsonb, optional metadata)
- `created_at`

**Trigger auto-log** pada `quotations`:
- INSERT → action=`created`
- UPDATE status → action=`status_changed` (from_value=old, to_value=new)
- DELETE → action=`deleted`

**Manual log dari client** untuk export (tidak bisa via trigger):
- Setelah export sukses di `MyQuotations.tsx` → insert row `exported` dengan `to_value` = format

**RLS**: SELECT sama dengan RLS quotation (owner + supervisor + admin/staff); INSERT authenticated (dengan `user_id = auth.uid()`).

**UI baru** — `src/components/quotations/QuotationHistoryDialog.tsx`
- Timeline vertikal (icon + user + action + waktu relatif "2 jam yang lalu")
- Warna per action: created (biru), status_changed (amber), exported (emerald), deleted (rose)
- Akses via menu "⋮ → Lihat Histori" di baris tabel

## Struktur file
- **Migration**: `supabase/migrations/..._quotation_template_and_audit.sql`
- **Baru**: `src/components/admin/QuotationTemplateEditor.tsx`, `src/components/quotations/QuotationHistoryDialog.tsx`, `src/hooks/useQuotationTemplate.ts`
- **Edit**: `src/lib/quotationExport.ts` (terima template), `src/pages/MyQuotations.tsx` (chip filter + histori menu + log export), `src/pages/AdminPanel.tsx` (tab template)
