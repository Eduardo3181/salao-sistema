"use client";

import { CalendarDays } from "lucide-react";
import { useRouter } from "next/navigation";

/** Escolher o dia pelo calendário do próprio aparelho. */
export default function SeletorData({ data, extra }: { data: string; extra: string }) {
  const router = useRouter();
  return (
    <label className="relative flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-white md:px-3 md:text-sm">
      <CalendarDays aria-hidden className="hidden h-4 w-4 md:block" strokeWidth={1.75} />
      <span className="sr-only">Escolher dia</span>
      <input
        type="date"
        value={data}
        onChange={(e) => e.target.value && router.push(`/agenda?data=${e.target.value}${extra}`)}
        className="w-[7.25rem] md:w-[8.5rem] bg-transparent outline-none"
      />
    </label>
  );
}
