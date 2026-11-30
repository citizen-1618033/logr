"use client";

import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { flattenMarkdown } from "@/domain/markdown";
import { cn } from "@/lib/utils";

/**
 * Markdown for text the user wrote.
 *
 * `react-markdown` never runs raw HTML — without `rehype-raw` the HTML in the
 * source is escaped and shown as text — so a task description is safe to
 * render anywhere. GFM is on: tables, task lists, strikethrough and
 * autolinks all work.
 *
 * The element styles are the app's own tokens, not a prose plugin, so a
 * rendered description reads like the rest of the cabinet.
 */

/** Inline formatting — the same in both modes. */
const inline: Components = {
  strong: ({ children }) => <strong className="font-semibold text-heading">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => <del className="text-muted-foreground line-through">{children}</del>,
  code: ({ children }) => (
    <code className="rounded-[4px] bg-wash px-1 py-0.5 font-mono text-[0.92em] text-ink">{children}</code>
  ),
  a: ({ href, children }) => {
    const url = href ?? "#";
    const external = /^https?:\/\//i.test(url);
    return (
      <a
        href={url}
        target={external ? "_blank" : undefined}
        rel={external ? "noopener noreferrer" : undefined}
        className="font-medium text-heading underline decoration-heading/25 underline-offset-2 hover:decoration-heading"
      >
        {children}
      </a>
    );
  },
};

/** Full rendering — blocks keep their shape. */
const blocks: Components = {
  ...inline,
  p: ({ children }) => <p className="mt-2 first:mt-0 last:mb-0">{children}</p>,
  h1: ({ children }) => <h4 className="mt-3 mb-1 text-[15px] font-semibold text-heading">{children}</h4>,
  h2: ({ children }) => <h4 className="mt-3 mb-1 text-[14px] font-semibold text-heading">{children}</h4>,
  h3: ({ children }) => <h4 className="mt-2 mb-1 text-[13px] font-semibold text-heading">{children}</h4>,
  h4: ({ children }) => <h4 className="mt-2 mb-1 text-[13px] font-semibold text-heading">{children}</h4>,
  ul: ({ children }) => (
    <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 marker:text-tertiary/60">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5 marker:text-tertiary/60">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-[1.6]">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="mt-2 border-l-2 border-line pl-3 text-muted-foreground">{children}</blockquote>
  ),
  hr: () => <hr className="my-3 border-line" />,
  pre: ({ children }) => (
    <pre className="mt-2 overflow-x-auto border border-line bg-wash p-3 font-mono text-[12px] leading-[1.5] text-ink [&_code]:bg-transparent [&_code]:p-0">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="mt-2 overflow-x-auto border border-line">
      <table className="w-full border-collapse text-[12px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-wash">{children}</thead>,
  th: ({ children }) => <th className="border-b border-line px-2 py-1 text-left font-semibold text-heading">{children}</th>,
  tr: ({ children }) => <tr>{children}</tr>,
  td: ({ children }) => <td className="border-b border-line px-2 py-1 align-top">{children}</td>,
  // GFM task lists: the checkbox carries the meaning, the bullet steps aside.
  input: (props) => <input {...props} className="mr-1.5 align-middle accent-heading" />,
};

/**
 * Every block becomes inline, so the whole description reads as one flow of
 * text. This is what a card wants: a two-line summary that a line clamp can
 * cut, not a stack of blocks.
 */
const compactBlocks: Components = {
  ...inline,
  p: ({ children }) => <span className="inline">{children}</span>,
  h1: ({ children }) => <span className="inline font-semibold text-heading">{children}</span>,
  h2: ({ children }) => <span className="inline font-semibold text-heading">{children}</span>,
  h3: ({ children }) => <span className="inline font-semibold text-heading">{children}</span>,
  h4: ({ children }) => <span className="inline font-semibold text-heading">{children}</span>,
  ul: ({ children }) => <span className="inline">{children}</span>,
  ol: ({ children }) => <span className="inline">{children}</span>,
  li: ({ children }) => <span className="inline">{children}</span>,
  blockquote: ({ children }) => <span className="inline">{children}</span>,
  pre: ({ children }) => <span className="inline font-mono">{children}</span>,
  table: ({ children }) => <span className="inline">{children}</span>,
  thead: ({ children }) => <span className="inline">{children}</span>,
  tbody: ({ children }) => <span className="inline">{children}</span>,
  tr: ({ children }) => <span className="inline">{children}</span>,
  th: ({ children }) => <span className="inline font-semibold text-heading">{children}</span>,
  td: ({ children }) => <span className="inline">{children}</span>,
  hr: () => null,
  input: () => null,
};

/**
 * Flattens a markdown source into a single line of inline markdown: the
 * block markers go, the inline formatting stays. What is left is one
 * paragraph, which is what the compact renderer needs to lay out as one flow
 * of text.
 */
export function Markdown({
  children,
  className,
  compact = false,
}: {
  children: string;
  className?: string;
  /** One flow of text instead of blocks — for the cards, which are two lines
   *  tall and cut whatever does not fit. */
  compact?: boolean;
}) {
  if (compact) {
    return (
      <span className={cn("inline min-w-0 break-words", className)}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={compactBlocks}>
          {flattenMarkdown(children)}
        </ReactMarkdown>
      </span>
    );
  }
  return (
    <div className={cn("min-w-0 break-words", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={blocks}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
