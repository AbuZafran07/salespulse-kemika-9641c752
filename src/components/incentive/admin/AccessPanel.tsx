import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/context/AuthContext';
import { incentiveApi, type AccessRow, type SchemeRow } from '@/lib/incentive/api';

const PERMS = [
  ['can_lock', 'Lock (FAT/Admin Sales)'], ['can_submit', 'Ajukan (SPV)'], ['can_verify', 'Verifikasi (FAT)'],
  ['can_hr_check', 'Cek HR'], ['can_approve', 'Setujui (Direktur)'],
] as const;
const ALL = '__all__';

export function AccessPanel({ schemes }: { schemes: SchemeRow[] }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const { data: rows = [] } = useQuery({ queryKey: ['incentive', 'access'], queryFn: incentiveApi.access });
  const { data: profiles = [] } = useQuery({ queryKey: ['incentive', 'profiles'], queryFn: incentiveApi.profiles });
  const done = (title: string) => () => { qc.invalidateQueries({ queryKey: ['incentive'] }); toast({ title }); };
  const onError = (e: Error) => toast({ title: 'Gagal', description: e.message, variant: 'destructive' });

  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<AccessRow> }) => incentiveApi.updateRow('incentive_access', id, patch),
    onSuccess: done('Akses diperbarui'), onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => incentiveApi.deleteRow('incentive_access', id), onSuccess: done('Akses dihapus'), onError });

  const [newUser, setNewUser] = useState('');
  const [newScheme, setNewScheme] = useState(ALL);
  const add = useMutation({
    mutationFn: () => incentiveApi.insertRow('incentive_access', { user_id: newUser, scheme_id: newScheme === ALL ? null : newScheme, view_level: 'self' }),
    onSuccess: () => { setNewUser(''); done('Akses ditambahkan')(); }, onError,
  });

  const nameOf = (uid: string | null) => profiles.find((p) => p.user_id === uid)?.full_name ?? '—';
  const schemeOf = (id: string | null) => (id ? schemes.find((s) => s.id === id)?.code ?? '—' : 'Semua skema');

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Akses Insentif</CardTitle>
        <CardDescription>
          Menu Insentif hanya muncul untuk super admin dan user yang terdaftar di sini. Akses skema ditentukan dari daftar ini,
          bukan dari segmen profil. "Tim" melihat semua anggota tim Sales; "Pribadi" hanya baris miliknya. Izin Setujui tidak bisa diberikan ke diri sendiri.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 overflow-x-auto">
        <div className="flex flex-wrap items-end gap-2">
          <Select value={newUser} onValueChange={setNewUser}>
            <SelectTrigger className="h-9 w-56"><SelectValue placeholder="Pilih user" /></SelectTrigger>
            <SelectContent>{profiles.map((p) => <SelectItem key={p.user_id} value={p.user_id}>{p.full_name} · {p.email}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={newScheme} onValueChange={setNewScheme}>
            <SelectTrigger className="h-9 w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Semua skema</SelectItem>
              {schemes.map((s) => <SelectItem key={s.id} value={s.id}>{s.code}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button size="sm" onClick={() => add.mutate()} disabled={!newUser || add.isPending}><Plus className="mr-2 h-4 w-4" />Tambah</Button>
        </div>
        <Table className="text-xs">
          <TableHeader><TableRow>
            <TableHead>User</TableHead><TableHead>Skema</TableHead><TableHead>Tampilan</TableHead>
            {PERMS.map(([k, l]) => <TableHead key={k} className="text-center">{l}</TableHead>)}
            <TableHead>Diberi oleh</TableHead><TableHead />
          </TableRow></TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{nameOf(r.user_id)}</TableCell>
                <TableCell>{schemeOf(r.scheme_id)}</TableCell>
                <TableCell>
                  <Select value={r.view_level} onValueChange={(v: AccessRow['view_level']) => update.mutate({ id: r.id, patch: { view_level: v } })}>
                    <SelectTrigger className="h-8 w-24"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="team">Tim</SelectItem><SelectItem value="self">Pribadi</SelectItem></SelectContent>
                  </Select>
                </TableCell>
                {PERMS.map(([k]) => (
                  <TableCell key={k} className="text-center">
                    <Checkbox checked={r[k]} aria-label={k}
                      disabled={k === 'can_approve' && r.user_id === user?.id}
                      onCheckedChange={(c) => update.mutate({ id: r.id, patch: { [k]: c === true } })} />
                  </TableCell>
                ))}
                <TableCell>{nameOf(r.granted_by)}</TableCell>
                <TableCell><Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Hapus" onClick={() => remove.mutate(r.id)}><Trash2 className="h-3.5 w-3.5" /></Button></TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-6">Belum ada akses.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
