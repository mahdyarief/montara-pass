import type { ComponentType, ReactNode } from 'react'

import { cn } from '@montara-pass/shared/cn'
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconBlockquote,
  IconBold,
  IconCode,
  IconH1,
  IconH2,
  IconItalic,
  IconList,
  IconListNumbers,
  IconStrikethrough,
} from '@tabler/icons-react'

import {
  MarkdownEditorContent,
  MarkdownEditorProvider,
  useMarkdownEditor,
} from '@/hooks/use-markdown-editor'

// The web app's rich text editor: a toolbar and a frame around the Markdown
// editor in hooks/use-markdown-editor.ts.

/** The editing area: what is written in it is styled by PROSE_CLASS. */
const CONTENT_CLASS = () =>
  cn(
    'thin-scrollbar max-h-80 min-h-32 overflow-y-auto rounded-b-md px-3 py-2 break-words outline-none',
    PROSE_CLASS
  )

/** Tailwind resets headings and lists, so written text is styled from here. */
const PROSE_CLASS = cn(
  '[&_p]:mb-3 [&_p:last-child]:mb-0',
  '[&_:is(h1,h2,h3)]:text-foreground [&_:is(h1,h2,h3)]:mb-2 [&_:is(h1,h2,h3)]:font-semibold [&_:is(h1,h2,h3)]:tracking-[-0.01em]',
  '[&_h1]:text-base [&_h2]:text-[15px] [&_h3]:text-[15px]',
  '[&_strong]:text-foreground [&_strong]:font-semibold',
  '[&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5',
  '[&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5',
  '[&_li>p]:mb-0',
  '[&_blockquote]:border-border [&_blockquote]:text-muted-foreground [&_blockquote]:mb-3 [&_blockquote]:border-l-2 [&_blockquote]:pl-3',
  '[&_code]:bg-muted [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.9em]',
  // A command or a snippet: set apart on the page's own tone, as a terminal is.
  '[&_pre]:thin-scrollbar [&_pre]:bg-background [&_pre]:text-foreground/85 [&_pre]:mb-3 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:px-3 [&_pre]:py-2.5 [&_pre]:font-mono [&_pre]:text-[11.5px] [&_pre]:leading-[1.6] [&_pre]:tracking-[0.01em] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-[1em]',
  '[&_a]:text-focus [&_a]:font-mono [&_a]:text-[0.92em] [&_a]:underline [&_a]:decoration-current/40 [&_a]:underline-offset-[3px]',
  '[&_hr]:border-border/60 [&_hr]:my-4',
  '[&_table]:mb-3 [&_td]:border-border [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border-border [&_th]:border [&_th]:px-2 [&_th]:py-1'
)

interface ToolProps {
  label: string
  icon: ComponentType<{ className?: string }>
  active?: boolean
  disabled?: boolean
  onClick: () => void
}

function Tool({ label, icon: Icon, active, disabled, onClick }: ToolProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      // The selection stays in the text while a tool is clicked.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        'text-muted-foreground hover:bg-hover hover:text-foreground inline-flex size-7 items-center justify-center rounded-sm transition-colors duration-[120ms] motion-reduce:transition-none disabled:pointer-events-none disabled:opacity-40',
        active && 'bg-hover text-foreground'
      )}
    >
      <Icon className="size-4" />
    </button>
  )
}

function Divider() {
  return <span aria-hidden className="bg-border mx-1 h-4 w-px" />
}

export interface RichTextEditorProps {
  /**
   * The content as Markdown. It is read once, when the editor mounts: give
   * the editor a new `key` to load something else.
   */
  value: string
  /** Called with the content as Markdown whenever it changes. */
  onChange: (markdown: string) => void
  onBlur?: () => void
  placeholder?: string
  disabled?: boolean
  invalid?: boolean
  /** Labels the editing area for assistive technology. */
  'aria-labelledby'?: string
  className?: string
  /** Rendered at the end of the toolbar. */
  toolbarEnd?: ReactNode
}

function EditorBody({
  value,
  onChange,
  onBlur,
  placeholder,
  disabled = false,
  invalid = false,
  className,
  toolbarEnd,
  'aria-labelledby': labelledBy,
}: RichTextEditorProps) {
  const { active, off, tools } = useMarkdownEditor({
    value,
    onChange,
    onBlur,
    disabled,
    labelledBy,
    contentClass: CONTENT_CLASS(),
    imageClass: 'text-muted-foreground',
  })

  return (
    <div
      data-slot="rich-text-editor"
      data-invalid={invalid || undefined}
      aria-disabled={disabled}
      className={cn(
        'field-box bg-field rounded-control data-invalid:border-danger w-full text-sm aria-disabled:opacity-60',
        className
      )}
    >
      <div
        role="toolbar"
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-0.5 border-b p-1"
      >
        <Tool
          label="Bold"
          icon={IconBold}
          active={active.bold}
          disabled={off}
          onClick={tools.bold}
        />
        <Tool
          label="Italic"
          icon={IconItalic}
          active={active.italic}
          disabled={off}
          onClick={tools.italic}
        />
        <Tool
          label="Strikethrough"
          icon={IconStrikethrough}
          active={active.strike}
          disabled={off}
          onClick={tools.strikethrough}
        />
        <Tool
          label="Inline code"
          icon={IconCode}
          active={active.code}
          disabled={off}
          onClick={tools.code}
        />
        <Divider />
        <Tool
          label="Heading 1"
          icon={IconH1}
          active={active.h1}
          disabled={off}
          onClick={() => tools.heading(1)}
        />
        <Tool
          label="Heading 2"
          icon={IconH2}
          active={active.h2}
          disabled={off}
          onClick={() => tools.heading(2)}
        />
        <Tool
          label="Quote"
          icon={IconBlockquote}
          active={active.quote}
          disabled={off}
          onClick={tools.quote}
        />
        <Divider />
        <Tool
          label="Bulleted list"
          icon={IconList}
          active={active.bullet}
          disabled={off}
          onClick={tools.bulletList}
        />
        <Tool
          label="Numbered list"
          icon={IconListNumbers}
          active={active.ordered}
          disabled={off}
          onClick={tools.orderedList}
        />
        <Divider />
        <Tool
          label="Undo"
          icon={IconArrowBackUp}
          disabled={off || !active.canUndo}
          onClick={tools.undo}
        />
        <Tool
          label="Redo"
          icon={IconArrowForwardUp}
          disabled={off || !active.canRedo}
          onClick={tools.redo}
        />
        {toolbarEnd && <span className="ml-auto">{toolbarEnd}</span>}
      </div>

      <div className="relative">
        {placeholder && active.empty && (
          <div className="text-muted-foreground pointer-events-none absolute top-2 left-3">
            {placeholder}
          </div>
        )}
        <MarkdownEditorContent />
      </div>
    </div>
  )
}

/** A rich text editor whose value is Markdown. */
export default function RichTextEditor(props: RichTextEditorProps) {
  return (
    <MarkdownEditorProvider>
      <EditorBody {...props} />
    </MarkdownEditorProvider>
  )
}

function ViewBody({ value }: { value: string }) {
  useMarkdownEditor({
    value,
    onChange: () => undefined,
    readOnly: true,
    contentClass: cn('break-words outline-none', PROSE_CLASS),
    imageClass: 'text-muted-foreground',
  })

  return <MarkdownEditorContent />
}

/** Markdown as it reads, with nothing to edit it by. Give it a new `key` to show something else. */
export function MarkdownView({ value }: { value: string }) {
  return (
    <MarkdownEditorProvider>
      <ViewBody value={value} />
    </MarkdownEditorProvider>
  )
}
