import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { botUserAgent, ROBOTS_TOKEN } from "@sge/core";
import { BrandLogo } from "@/components/brand";

export const metadata: Metadata = {
  title: ROBOTS_TOKEN,
  description: `What ${ROBOTS_TOKEN} is, why it visited a site, and how to slow it down or block it.`,
};

const Code = ({ children }: { children: string }) => (
  <code className="block overflow-x-auto whitespace-pre rounded-lg border border-border bg-surface-2 px-3 py-2 font-mono text-xs">
    {children}
  </code>
);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/**
 * The page the crawler's User-Agent points at (`<APP_URL>/bot`): public, no sign-in. What it says about the
 * crawler's behaviour mirrors packages/crawler (robots, Crawl-delay), core/crawls.ts (pace, page limit) and
 * backlinks/net/fetcher.ts (listing checks); keep them in step.
 */
export default async function BotPage() {
  // Request time, not build time: the User-Agent shown is the one this deployment sends (it follows APP_URL).
  await connection();
  const product = process.env.PRODUCT_NAME ?? "Futuready Media";
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-10 px-4 py-16 sm:px-8">
      <Link
        href="/"
        className="self-start rounded-md transition hover:opacity-80"
      >
        <BrandLogo alt={product} className="block h-7 w-auto" />
      </Link>

      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">
          {ROBOTS_TOKEN}
        </h1>
        <p className="text-lg leading-8 text-muted">
          {ROBOTS_TOKEN} is the crawler of SEO Growth Engine, an SEO tool run by{" "}
          {product}. If it shows up in your server logs, this page explains why
          it came and how to control it.
        </p>
      </header>

      <Section title="How it identifies itself">
        <p className="text-muted">
          Every request it makes carries this User-Agent:
        </p>
        <Code>{botUserAgent()}</Code>
      </Section>

      <Section title="Why it visited your site">
        <ul className="flex list-disc flex-col gap-2 pl-5 text-muted">
          <li>
            <strong className="font-medium text-foreground">Audits.</strong>{" "}
            Someone who works on your site added it to SEO Growth Engine. The
            crawler reads its pages to look for SEO problems.
          </li>
          <li>
            <strong className="font-medium text-foreground">Listings.</strong>{" "}
            Your site lists other websites, as a directory does. The crawler
            reads the page where one of our users&apos; websites is listed, or
            could be, to check that the listing and its link are there. A
            listing is only sent to a site after a person has approved it.
          </li>
          <li>
            <strong className="font-medium text-foreground">
              Single requests.
            </strong>{" "}
            When someone adds a site, the crawler fetches the file or tag that
            proves they own it, and the site&apos;s icon to show next to its
            name. These few requests are made without reading robots.txt.
          </li>
        </ul>
      </Section>

      <Section title="What it respects">
        <ul className="flex list-disc flex-col gap-2 pl-5 text-muted">
          <li>
            <strong className="font-medium text-foreground">robots.txt.</strong>{" "}
            Crawls and listing checks follow it. Rules written for{" "}
            {ROBOTS_TOKEN} take priority over rules for{" "}
            <code className="font-mono text-xs">*</code>. If your robots.txt
            answers with a server error, the crawler stays out.
          </li>
          <li>
            <strong className="font-medium text-foreground">Pace.</strong> A
            crawl waits at least 1 second between pages, and listing checks wait
            at least 2 seconds between requests to the same site. A{" "}
            <code className="font-mono text-xs">Crawl-delay</code> in robots.txt
            is followed, up to 60 seconds.
          </li>
          <li>
            <strong className="font-medium text-foreground">Limits.</strong> A
            crawl reads at most 500 pages and stays on the one site. Links
            marked <code className="font-mono text-xs">nofollow</code> are not
            followed.
          </li>
        </ul>
      </Section>

      <Section title="Slow it down or block it">
        <p className="text-muted">
          To make it wait longer between requests, add this to your robots.txt:
        </p>
        <Code>{`User-agent: ${ROBOTS_TOKEN}\nCrawl-delay: 10`}</Code>
        <p className="text-muted">To keep it out completely:</p>
        <Code>{`User-agent: ${ROBOTS_TOKEN}\nDisallow: /`}</Code>
        <p className="text-muted">
          A change to robots.txt can take up to a day to take effect.
        </p>
      </Section>
    </main>
  );
}
