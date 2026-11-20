/**
 * The one generous layout of the admin: a single thing to ask, in a card in
 * the middle of the page.
 */
export default function AuthCard({
  title,
  note,
  children,
}: {
  title: string
  /** One line under the title: what this screen asks for. */
  note?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <main className="bg-background flex min-h-svh items-center justify-center p-4 sm:p-6">
      <div className="rounded-sheet bg-panel flex w-full max-w-[calc(400px*var(--type-step))] flex-col gap-3.5 border px-5 pt-10 pb-8 sm:px-7 sm:pt-[calc(52px*var(--type-step))]">
        {/* Decorative: the title under it names what the screen is for. */}
        <img
          src="/static/logo-128.png"
          alt=""
          width={72}
          height={72}
          className="size-[calc(72px*var(--type-step))] self-center"
        />
        <h1 className="mt-2 mb-1.5 text-center text-display leading-tight font-bold tracking-[-0.02em] text-balance">
          {title}
        </h1>
        {note && <p className="text-muted-foreground text-center text-meta text-balance">{note}</p>}
        {children}
      </div>
    </main>
  )
}

/** A quiet text link of these screens. */
export const textLink =
  'text-muted-foreground hover:text-foreground text-meta underline-offset-4 hover:underline'
