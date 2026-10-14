// Pages through a Supabase query so results are not truncated at the default 1000-row cap.
export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000,
  maxPages = 20,
): Promise<{ data: T[]; error: string | null }> {
  const out: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const { data, error } = await build(page * pageSize, page * pageSize + pageSize - 1);
    if (error) return { data: out, error: error.message };
    out.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return { data: out, error: null };
}

export const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}`;
