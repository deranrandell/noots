import { cx } from '../lib/cx.js';
import Icon from './Icon.jsx';

// Each button: `kind` is the name formatEditor() acts on, `title` is the
// tooltip and accessible name, and the face is either an `icon` from the
// sprite or a short text `label`. Inner arrays are the visual groups.
const MARKDOWN_GROUPS = [
  [
    { kind: 'heading1', title: 'Heading 1', label: 'H1' },
    { kind: 'heading2', title: 'Heading 2', label: 'H2' },
    { kind: 'heading3', title: 'Heading 3', label: 'H3' },
  ],
  [
    { kind: 'bold', title: 'Bold', label: 'B' },
    { kind: 'italic', title: 'Italic', label: 'I' },
    { kind: 'bolditalic', title: 'Bold italic', label: 'BI' },
    { kind: 'strike', title: 'Strikethrough', label: 'S̶' },
  ],
  [
    { kind: 'bullet', title: 'Bulleted list', icon: 'list' },
    { kind: 'numbered', title: 'Numbered list', icon: 'list-ordered' },
    { kind: 'task', title: 'Checklist', icon: 'list-checks' },
    { kind: 'quote', title: 'Quote', icon: 'text-quote' },
  ],
  [
    { kind: 'link', title: 'Link', icon: 'link' },
    { kind: 'wikilink', title: 'Link to another note', label: '[[ ]]' },
    { kind: 'image', title: 'Insert image', label: 'Img' },
  ],
  [
    { kind: 'code', title: 'Inline code', icon: 'code' },
    { kind: 'codeblock', title: 'Code block', icon: 'square-code' },
    { kind: 'table', title: 'Table', icon: 'table' },
    { kind: 'divider', title: 'Divider', icon: 'minus' },
  ],
];

const LATEX_GROUPS = [
  [
    { kind: 'inline', title: 'Inline equation', label: '$…$' },
    { kind: 'display', title: 'Display equation', label: '$$…$$' },
  ],
  [
    { kind: 'fraction', title: 'Fraction', label: 'a/b' },
    { kind: 'sqrt', title: 'Square root', label: '√' },
    { kind: 'power', title: 'Superscript', label: 'x²' },
    { kind: 'subscript', title: 'Subscript', label: 'xᵢ' },
  ],
  [
    { kind: 'sum', title: 'Summation', label: '∑' },
    { kind: 'integral', title: 'Integral', label: '∫' },
  ],
  [
    { kind: 'matrix', title: 'Matrix', label: '[ ]' },
    { kind: 'align', title: 'Aligned equations', label: 'a=b' },
    { kind: 'mathtext', title: 'Text inside math', label: 'Text' },
  ],
  [
    { kind: 'pi', title: 'Pi', label: 'π' },
    { kind: 'alpha', title: 'Alpha', label: 'α' },
    { kind: 'image', title: 'Insert image', label: 'Img' },
  ],
];

// Everything that differs between the two toolbars. LaTeX buttons keep the
// global button look; Markdown buttons are flat until hovered.
const MARKDOWN_TOOLBAR = {
  groups: MARKDOWN_GROUPS,
  name: 'format-toolbar',
  ariaLabel: 'Markdown formatting',
  buttonClass:
    'min-h-[29px] min-w-[29px] border-transparent bg-transparent px-1.5 py-1 text-[.76rem] text-noot-muted hover:border-noot-border hover:bg-noot-accent-wash hover:text-noot-text',
};
const LATEX_TOOLBAR = {
  groups: LATEX_GROUPS,
  name: 'latex-toolbar',
  ariaLabel: 'LaTeX formatting',
  buttonClass: 'min-h-[29px] px-2 py-1 text-[.75rem]',
};

// Keep the textarea's focus and selection when a button is pressed, so the
// format applies to what the user had selected.
const keepEditorFocus = (event) => event.preventDefault();

export default function FormattingToolbar({ latex, disabled, onFormat }) {
  const toolbar = latex ? LATEX_TOOLBAR : MARKDOWN_TOOLBAR;
  return (
    <div className="format-toolbar-wrap min-w-0 max-w-full">
      <div className="format-toolbar-scroll max-w-full overflow-x-auto rounded-[10px] border border-noot-border bg-noot-soft p-1">
        <div
          className={cx(toolbar.name, 'inline-flex w-max flex-nowrap items-center gap-[5px]')}
          role="toolbar"
          aria-label={toolbar.ariaLabel}
        >
          {toolbar.groups.map((group, index) => (
            <div
              className="toolbar-group inline-flex flex-nowrap items-center gap-[3px] border-r border-noot-border pr-[5px] last:border-r-0 last:pr-0"
              key={index}
            >
              {group.map(({ kind, title, label, icon }) => (
                <button
                  type="button"
                  key={kind}
                  disabled={disabled}
                  title={title}
                  aria-label={title}
                  className={toolbar.buttonClass}
                  onMouseDown={keepEditorFocus}
                  onClick={() => onFormat(kind)}
                >
                  {icon ? <Icon name={icon} /> : label}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      {latex && (
        <small className="latex-hint">
          Equations can also be written directly on their own line.
        </small>
      )}
    </div>
  );
}
