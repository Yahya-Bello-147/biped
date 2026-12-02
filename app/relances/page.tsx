import { redirect } from "next/navigation";

// Ancienne adresse : tout est maintenant dans « Cette semaine ».
export default async function Relances({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = new URLSearchParams(await searchParams);
  sp.delete("run");
  const q = sp.toString();
  redirect(q ? `/?${q}` : "/");
}
