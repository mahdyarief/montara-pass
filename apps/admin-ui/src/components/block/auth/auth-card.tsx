/**
 * The one generous layout of the admin: a single thing to ask, in a card in
 * the middle of the page.
 */
export default function AuthCard({
  title,
  note,
  children,
  foot,
}: {
  title: string
  /** One line under the title: what this screen asks for. */
  note?: React.ReactNode
  children?: React.ReactNode
  /** The way out of the screen, kept quieter than the way through it. */
  foot?: React.ReactNode
}) {
  return (
    <main className="bg-background flex min-h-svh items-center justify-center p-4 sm:p-6">
      {/* The door stays one size on every display — the same card the web
          app draws — so the whole --type-step ramp is pinned at 1 inside. */}
      <div className="rounded-sheet bg-panel flex w-full max-w-100 flex-col gap-3.5 border px-5 pt-10 pb-6 sm:px-7 sm:pt-13 [--type-step:1]">
        {/* Decorative: the title under it names what the screen is for. */}
        <img
          src="/static/logo-256.png"
          alt=""
          width={72}
          height={72}
          className="size-18 self-center"
        />
        <h1 className="mt-2 mb-1.5 text-center text-display leading-tight font-bold tracking-[-0.02em] text-balance">
          {title}
        </h1>
        {note && <p className="text-muted-foreground text-center text-meta text-balance">{note}</p>}
        {children}
        {foot && <div className="flex flex-col items-center gap-2 pt-6">{foot}</div>}
      </div>
    </main>
  )
}

/** A quiet text link of these screens: underlined, faint until it is pointed at. */
export const textLink =
  'text-muted-foreground hover:text-foreground text-meta rounded-sm px-1.5 py-1 font-medium underline decoration-border underline-offset-[3px] transition-colors duration-[120ms] hover:decoration-current motion-reduce:transition-none'
