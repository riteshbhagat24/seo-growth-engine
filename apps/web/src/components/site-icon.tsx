"use client";

import { useCallback, useState } from "react";

interface Props {
  slug: string;
  websiteId: string;
  /** The website's name; its first letter shows until the logo loads, and stays when the site has none. */
  name: string;
  /** Size, corner radius, colours and type size of the square. */
  className: string;
}

/** A website's own logo (fetched from the site by the server) over its initial letter. */
export function SiteIcon(p: Props) {
  return <Icon key={p.websiteId} {...p} />;
}

function Icon({ slug, websiteId, name, className }: Props) {
  const [state, setState] = useState<"loading" | "ok" | "none">("loading");
  // A logo that finished loading before React attached its handlers fires no event, so read the element.
  const settle = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete) setState(img.naturalWidth > 0 ? "ok" : "none");
  }, []);
  return (
    <span className={`relative grid shrink-0 place-items-center overflow-hidden ${state === "ok" ? "ring-1 ring-black/10" : ""} ${className}`} aria-hidden>
      {name.slice(0, 1).toUpperCase()}
      {state !== "none" && (
        // eslint-disable-next-line @next/next/no-img-element -- a small stored icon from our own API
        <img
          ref={settle}
          src={`/api/w/${slug}/websites/${websiteId}/icon`}
          alt=""
          // Lazy: a slow website never holds up the page's own load.
          loading="lazy"
          decoding="async"
          onLoad={() => setState("ok")}
          onError={() => setState("none")}
          className={`absolute inset-0 size-full bg-white object-contain ${state === "ok" ? "" : "opacity-0"}`}
        />
      )}
    </span>
  );
}
