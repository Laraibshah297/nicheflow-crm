/** Long-form legal text: readable measure, numbered headings, a table of contents. */
export function LegalDoc({ title, updated, intro, sections }: { title: string; updated: string; intro: React.ReactNode; sections: { id: string; title: string; body: React.ReactNode }[] }) {
  return (
    <article className="mx-auto max-w-3xl px-4 py-16 sm:px-6" data-legal>
      <h1 className="font-display text-4xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated {updated}</p>
      <div className="mt-8 space-y-4 leading-relaxed text-muted-foreground [&_strong]:text-foreground">{intro}</div>
      <nav aria-label="Contents" className="mt-10 rounded-xl border border-border p-5">
        <p className="mb-3 text-sm font-semibold">Contents</p>
        <ol className="grid list-decimal gap-1.5 pl-5 text-sm text-muted-foreground sm:grid-cols-2">
          {sections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="hover:text-foreground hover:underline">
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      {sections.map((s, i) => (
        <section key={s.id} id={s.id} className="mt-12 scroll-mt-24">
          <h2 className="font-display text-xl font-semibold">
            {i + 1}. {s.title}
          </h2>
          <div className="mt-4 space-y-4 leading-relaxed text-muted-foreground [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-4 [&_li]:pl-1 [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
            {s.body}
          </div>
        </section>
      ))}
    </article>
  );
}
