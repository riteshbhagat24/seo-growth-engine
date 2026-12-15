import Image from "next/image";
import logo from "@/assets/brand/futuready-logo.png";
import mark from "@/assets/brand/futuready-mark.png";

// Small static PNGs: served as they are, so they never use the image optimisation quota.

/** The Futuready wordmark, in the brand navy, for light backgrounds. Set the height with className. */
export function BrandLogo({ alt, className = "h-6 w-auto" }: { alt: string; className?: string }) {
  return <Image src={logo} alt={alt} unoptimized loading="eager" className={className} />;
}

/** The round "F" mark, for tight spaces such as the collapsed sidebar. */
export function BrandMark({ alt = "", className = "size-8" }: { alt?: string; className?: string }) {
  return <Image src={mark} alt={alt} unoptimized loading="eager" className={className} />;
}
