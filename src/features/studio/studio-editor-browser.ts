import { indentLess, indentMore, indentWithTab } from '@codemirror/commands';
import { cpp } from '@codemirror/lang-cpp';
import { python } from '@codemirror/lang-python';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { openSearchPanel } from '@codemirror/search';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';

import { Palettes, type ColorScheme } from '../../constants/theme';
import { MAX_FILES, MAX_SOURCE_LENGTH } from './project';

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (payload: string) => void };
  }
}

const states = new Map<string, { path: string; state: EditorState }>();
const empty = EditorState.create({ extensions: [EditorState.readOnly.of(true)] });
let currentId: string | undefined;
let scheme: ColorScheme = 'dark';
const appearance = new Compartment();
const view = new EditorView({ state: empty, parent: document.getElementById('studio-editor')! });
const indentButtons = [
  { button: document.querySelector<HTMLButtonElement>('#editor-indent')!, command: indentMore },
  { button: document.querySelector<HTMLButtonElement>('#editor-outdent')!, command: indentLess },
];

for (const { button, command } of indentButtons) {
  // Keep the editor selection and soft keyboard in place when using touch controls.
  button.addEventListener('pointerdown', (event) => event.preventDefault());
  button.addEventListener('click', () => {
    view.focus();
    command(view);
  });
}

function editorTheme(mode: ColorScheme) {
  const colors = Palettes[mode];
  return [EditorView.theme({
    '&': { height: '100%', color: colors.text, backgroundColor: colors.terminal },
    '.cm-scroller': { fontFamily: '"JetBrains Mono", monospace' },
    '.cm-gutters': { color: colors.textSecondary, backgroundColor: colors.backgroundElement, border: 'none' },
    '.cm-content': { caretColor: colors.accent, padding: '8px 0' },
    '&.cm-focused': { outline: '1px solid ' + colors.border },
  }, { dark: mode === 'dark' }), syntaxHighlighting(HighlightStyle.define([
    { tag: [tags.keyword, tags.typeName, tags.definition(tags.variableName)], color: colors.accent },
    { tag: [tags.string, tags.number, tags.bool, tags.null, tags.character], color: colors.pending },
    { tag: [tags.comment, tags.meta], color: colors.textSecondary },
  ]))];
}

const themes = { light: editorTheme('light'), dark: editorTheme('dark') };

function applyAppearance() {
  const colors = Palettes[scheme];
  const rootStyle = document.documentElement.style;
  rootStyle.colorScheme = scheme;
  rootStyle.backgroundColor = colors.terminal;
  rootStyle.setProperty('--keys-background', colors.backgroundElement);
  rootStyle.setProperty('--keys-border', colors.border);
  rootStyle.setProperty('--keys-button', colors.backgroundSelected);
  rootStyle.setProperty('--keys-text', colors.accent);
  if (currentId && appearance.get(view.state) !== themes[scheme]) {
    view.dispatch({ effects: appearance.reconfigure(themes[scheme]) });
  }
}

function post(value: object) {
  window.ReactNativeWebView?.postMessage(JSON.stringify(value));
}

function open(id: string, path: string, source: string) {
  if (currentId) {
    const current = states.get(currentId);
    if (current) current.state = view.state;
  }
  let file = states.get(id);
  if (!file || file.path !== path) {
    const isPython = /\.py$/i.test(path);
    const language = isPython ? [python(), indentUnit.of('    '), EditorState.tabSize.of(4)]
      : /\.(c|cc|cxx|cpp|h|hpp)$/i.test(path) ? cpp() : [];
    file = { path, state: EditorState.create({
      doc: file?.state.doc.toString() ?? source,
      extensions: [basicSetup, keymap.of([indentWithTab]), language, appearance.of(themes[scheme]), EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': 'Source editor', autocapitalize: 'off', spellcheck: 'false' }),
        EditorState.changeFilter.of(({ newDoc }) => {
          if (newDoc.length <= MAX_SOURCE_LENGTH) return true;
          post({ type: 'limit', id });
          return false;
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) post({ type: 'edit', id, source: update.state.doc.toString() });
        }),
      ],
    }) };
  }
  states.delete(id);
  if (states.size >= MAX_FILES) {
    const oldest = states.keys().next().value;
    if (oldest) states.delete(oldest);
  }
  states.set(id, file);
  currentId = id;
  view.setState(file.state);
  for (const { button } of indentButtons) button.disabled = false;
  applyAppearance();
}

function receive(event: Event) {
  const data: unknown = (event as MessageEvent).data;
  if (typeof data !== 'string' || data.length > 6 * MAX_SOURCE_LENGTH + 1024) return;
  try {
    const value = JSON.parse(data);
    if (value?.type === 'open' && typeof value.id === 'string' && /^[a-f0-9]{32}$/.test(value.id) &&
        typeof value.path === 'string' && value.path.length <= 160 &&
        typeof value.source === 'string' && value.source.length <= MAX_SOURCE_LENGTH) {
      open(value.id, value.path, value.source);
    } else if (value?.type === 'appearance' && (value.scheme === 'light' || value.scheme === 'dark')) {
      scheme = value.scheme;
      applyAppearance();
    } else if (value?.type === 'find') {
      openSearchPanel(view);
    }
  } catch {
    // Ignore messages that do not match the local editor bridge.
  }
}

document.addEventListener('message', receive);
window.addEventListener('message', receive);
post({ type: 'ready' });
