import Link from "next/link";
import { BrandLogo } from "@/components/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  const product = process.env.PRODUCT_NAME ?? "Futuready Media";
  return (
    <main className="flex min-h-full flex-1 flex-col items-center justify-center px-4 py-16">
      <Link href="/" className="mb-8 rounded-md transition hover:opacity-80">
        <BrandLogo alt={product} className="block h-7 w-auto" />
      </Link>
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-8">{children}</div>
    </main>
  );
}
