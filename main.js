"use strict";
const obsidian = require("obsidian");
const {
  Plugin,
  ItemView,
  Component,
  Menu,
  Notice,
  MarkdownView,
  SuggestModal,
  EditorSuggest,
  PluginSettingTab,
  Setting,
  setIcon,
  debounce,
} = obsidian;

const VIEW_TYPE = "callout-navigator-view";
const FOOTNOTE_COLOR = "var(--color-green, #4CAF50)";
const FOOTNOTE_TEXT = `color-mix(in srgb, ${FOOTNOTE_COLOR} 75%, var(--text-muted))`;
const COMMENT_COLOR = "color-mix(in srgb, var(--text-muted) 60%, transparent)";
const COMMENT_TEXT = `color-mix(in srgb, ${COMMENT_COLOR} 75%, var(--text-muted))`;
const CUSTOM_CALLOUT_COLOR = "#ffd402";
const CUSTOM_CALLOUT_TEXT = `color-mix(in srgb, ${CUSTOM_CALLOUT_COLOR} 72%, var(--text-muted))`;
const MULTI_FILTER_COLOR = "#dc2626";
const MULTI_FILTER_TEXT = `color-mix(in srgb, ${MULTI_FILTER_COLOR} 75%, var(--text-muted))`;

const mixMuted = (color, pct) => `color-mix(in srgb, ${color} ${pct}%, var(--text-muted))`;

const FILTER_CARD_COLORS = {
  comment: COMMENT_COLOR,
  "inline-footnote": FOOTNOTE_COLOR,
  "referenced-footnote": FOOTNOTE_COLOR,
  note: "var(--color-blue, #3b82f6)",
  abstract: "#8b7cf6",
  info: "var(--color-blue, #3aa9ff)",
  todo: "#6b9cff",
  tip: "var(--color-cyan, #06b6d4)",
  success: "#83c86e",
  question: "#a970ff",
  warning: "#f0a500",
  failure: "#e55353",
  danger: "#ff5c5c",
  bug: "#d84fd2",
  example: "#7f8cff",
  quote: "#8a8f98",
  custom: CUSTOM_CALLOUT_COLOR,
};

const FILTER_ICON_COLORS = {
  comment: COMMENT_TEXT,
  "inline-footnote": FOOTNOTE_TEXT,
  "referenced-footnote": FOOTNOTE_TEXT,
  note: mixMuted("var(--color-blue, #3b82f6)", 72),
  abstract: mixMuted("#8b7cf6", 72),
  info: mixMuted("#3aa9ff", 75),
  todo: mixMuted("#6b9cff", 72),
  tip: mixMuted("#06b6d4", 72),
  success: mixMuted("#83c86e", 75),
  question: mixMuted("var(--color-purple, #a855f7)", 72),
  warning: mixMuted("var(--color-yellow, #eab308)", 78),
  failure: mixMuted("var(--color-red, #ef4444)", 75),
  danger: mixMuted("var(--color-red, #ef4444)", 80),
  bug: mixMuted("#d84fd2", 75),
  example: mixMuted("#7f8cff", 70),
  quote: mixMuted("#8a8f98", 72),
  custom: CUSTOM_CALLOUT_TEXT,
};

const CALLOUT_ALIASES = {
  abstract: "abstract", summary: "abstract", tldr: "abstract",
  todo: "todo",
  tip: "tip", hint: "tip", important: "tip",
  success: "success", check: "success", done: "success",
  question: "question", help: "question", faq: "question",
  warning: "warning", caution: "warning", attention: "warning",
  failure: "failure", fail: "failure", missing: "failure",
  danger: "danger", error: "danger",
  quote: "quote", cite: "quote",
};

const CALLOUT_ICONS = {
  note: "sticky-note",
  abstract: "file-text",
  info: "info",
  todo: "check-square",
  tip: "lightbulb",
  success: "check-circle",
  question: "help-circle",
  warning: "alert-triangle",
  failure: "x-circle",
  danger: "zap",
  bug: "bug",
  example: "flask-conical",
  quote: "quote",
  comment: "message-square-text",
  footnote: "bookmark",
  "referenced-footnote": "bookmark",
};

const DEFAULT_CALLOUT_TYPES = [
  "note", "abstract", "info", "todo", "tip", "success",
  "question", "warning", "failure", "danger", "bug", "example", "quote",
];

const ANNOTATION_MARKERS = { italic: "*", highlight: "==" };

const DEFAULT_SETTINGS = {
  calloutTypes: [...DEFAULT_CALLOUT_TYPES],
  recentTypes: [],
  skipClosingBracket: true,
  annotationWrap: "italic",
  annotationWrapBefore: "",
  annotationWrapAfter: "",
};

const CALLOUT_HEADER_RE = /^ {0,3}>\s*\[!([A-Za-z0-9_-]+)\]([+-])?\s*(.*)$/;
const FOOTNOTE_DEF_RE = /^ {0,3}\[\^([^\]]+)\]:[ \t]*(.*)$/;
const INLINE_FOOTNOTE_RE = /\^\[([^\]]+)\]/g;
const QUOTE_LINE_RE = /^ {0,3}>\s?(.*)$/;
const BLANK_RE = /^[ \t]*$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HTML_BLOCKS = new Set([
  "address", "article", "aside", "base", "basefont", "blockquote", "body", "caption",
  "center", "col", "colgroup", "dd", "details", "dialog", "dir", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "frame", "frameset", "h1", "h2",
  "h3", "h4", "h5", "h6", "head", "header", "hr", "html", "iframe", "legend", "hgroup",
  "li", "link", "main", "menu", "menuitem", "meta", "nav", "noframes", "ol", "optgroup",
  "option", "p", "param", "pre", "section", "source", "summary", "table", "tbody", "td",
  "tfoot", "th", "thead", "title", "tr", "track", "ul",
]);

function truncateTitle(text, fallback) {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim())?.trim() ?? "";
  const base = firstLine || fallback;
  return base.length > 80 ? `${base.slice(0, 80)}…` : base;
}

function getItemFilterType(item) {
  if (item.isComment) return "comment";
  if (item.isFootnote) return item.isInline ? "inline-footnote" : "referenced-footnote";
  return item.canonicalType;
}

function isInterruptingBlock(line, nextLine, hasNewline) {
  if (!line.trim() || /^ {4}|^ {0,3}\t/.test(line)) return true;
  const s = line.replace(/^ {0,3}/, "");
  if (
    (nextLine !== undefined && /^(?:=+|-+)$/.test(nextLine)) ||
    (hasNewline && /^\${2,}[^$]*$/.test(s)) ||
    /^%%[^%]*$/.test(s) ||
    /^#{1,6}(?:[ \t]|$)/.test(s) ||
    /^(?:[*+-]|1[.)])(?:[ \t]|$)/.test(s) ||
    /^(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,})$/.test(s)
  ) return true;
  const fence = s.match(FENCE_RE);
  if (
    (fence && (fence[1]?.[0] !== "`" || !fence[2]?.includes("`"))) ||
    /^<(?:!--|\?|![A-Za-z]|!\[CDATA\[)/.test(s) ||
    /^<(?:script|pre|style)(?=\s|>|$)/i.test(s)
  ) return true;
  const tag = s.match(/^<\/?([A-Za-z][A-Za-z0-9-]*)(?=\s|\/?>|$)/)?.[1];
  return tag !== undefined && HTML_BLOCKS.has(tag.toLowerCase());
}

function splitLines(text) {
  const parts = text.split(/(\r?\n)/);
  const lines = [];
  let pos = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i] ?? "";
    const nl = parts[i + 1] ?? "";
    if (!line.length && !nl.length) break;
    const end = pos + line.length;
    lines.push({ text: line, start: pos, end, newline: nl });
    pos = end + nl.length;
  }
  return lines;
}

function unwrapQuote(line, depth) {
  let cur = line;
  for (let i = 0; i < depth; i++) {
    const m = cur.match(QUOTE_LINE_RE);
    if (!m) return { text: cur, depth: i };
    cur = m[1] ?? "";
  }
  return { text: cur, depth };
}

function scanFence(line, fence, nextLine, hasNewline) {
  if (fence) {
    const unwrapped = unwrapQuote(line, fence.quoteDepth);
    let broken = false;
    for (let d = unwrapped.depth; d < fence.quoteDepth; d++) {
      const nextUnwrapped = nextLine === undefined ? undefined : unwrapQuote(nextLine, d).text;
      if (isInterruptingBlock(unwrapped.text, nextUnwrapped, hasNewline)) {
        broken = true;
        break;
      }
    }
    if (!broken) {
      const m = unwrapped.text.match(FENCE_RE);
      const marker = m?.[1] ?? "";
      const closed = marker[0] === fence.marker && marker.length >= fence.length && BLANK_RE.test(m?.[2] ?? "");
      return { fence: closed ? null : fence, isCode: true };
    }
  }
  let cur = line;
  let depth = 0;
  for (let m = cur.match(QUOTE_LINE_RE); m; m = cur.match(QUOTE_LINE_RE)) {
    cur = m[1] ?? "";
    depth++;
  }
  const m = cur.match(FENCE_RE);
  const marker = m?.[1] ?? "";
  if (!marker || (marker[0] === "`" && m?.[2]?.includes("`"))) {
    return { fence: null, isCode: false };
  }
  return { fence: { marker: marker[0], length: marker.length, quoteDepth: depth }, isCode: true };
}

function resolveTitle(lines, index, rawType, explicitTitle) {
  if (explicitTitle) return explicitTitle;
  for (let i = index + 1; i < lines.length; i++) {
    const m = lines[i]?.text.match(QUOTE_LINE_RE);
    if (!m) break;
    const text = (m[1] ?? "").trim();
    if (text) return text;
  }
  return rawType.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function parseCallouts(markdown) {
  const lines = splitLines(markdown);
  const result = [];
  let current = null;
  let fence = null;

  for (let i = 0; i < lines.length; i++) {
    const item = lines[i];
    if (!item) continue;
    const nextText = lines[i + 1]?.text;
    const hasNewline = item.newline.length > 0;
    if (!QUOTE_LINE_RE.test(item.text) && isInterruptingBlock(item.text, nextText, hasNewline)) {
      current = null;
    }
    const scan = scanFence(item.text, fence, nextText, hasNewline);
    fence = scan.fence;
    const m = scan.isCode ? null : item.text.match(CALLOUT_HEADER_RE);
    if (m?.[1] !== undefined) {
      const rawType = m[1];
      const lower = rawType.toLowerCase();
      current = {
        line: i,
        endLine: i + 1,
        startCol: 0,
        rawType,
        canonicalType: CALLOUT_ALIASES[lower] ?? lower,
        title: resolveTitle(lines, i, rawType, m[3]?.trim() ?? ""),
        foldState: m[2] === "+" || m[2] === "-" ? m[2] : "",
        isComment: false,
        isFootnote: false,
      };
      result.push(current);
    } else if (current) {
      current.endLine = i + 1;
    }
  }
  return result;
}

// 单次遍历同时提取 %% 注释与脚注（行内 ^[text] + 两段式 [^id]:）
function parseAnnotations(markdown) {
  const lines = splitLines(markdown);
  const comments = [];
  const footnotes = [];
  let fence = null;
  let openComment = null;

  const pushComment = (startLine, endLine, startCol, endCol, content) => {
    const trimmed = content.trim();
    comments.push({
      line: startLine,
      endLine,
      startCol,
      endCol,
      rawType: "comment",
      canonicalType: "comment",
      title: truncateTitle(trimmed, "(empty comment)"),
      content: trimmed,
      foldState: "",
      isComment: true,
      isFootnote: false,
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const item = lines[i];
    if (!item) continue;
    const scan = scanFence(item.text, fence, lines[i + 1]?.text, item.newline.length > 0);
    fence = scan.fence;
    if (scan.isCode) continue;

    const line = item.text;
    let pos = 0;
    while (pos < line.length) {
      if (!openComment) {
        const idx = line.indexOf("%%", pos);
        if (idx === -1) break;
        const closeIdx = line.indexOf("%%", idx + 2);
        if (closeIdx !== -1) {
          pushComment(i, i, idx, closeIdx + 2, line.slice(idx + 2, closeIdx));
          pos = closeIdx + 2;
        } else {
          openComment = { startLine: i, startCol: idx, content: [line.slice(idx + 2)] };
          break;
        }
      } else {
        const closeIdx = line.indexOf("%%", pos);
        if (closeIdx === -1) {
          openComment.content.push(line.slice(pos));
          break;
        }
        openComment.content.push(line.slice(pos, closeIdx));
        pushComment(openComment.startLine, i, openComment.startCol, closeIdx + 2, openComment.content.join("\n"));
        openComment = null;
        pos = closeIdx + 2;
      }
    }

    INLINE_FOOTNOTE_RE.lastIndex = 0;
    let im;
    while ((im = INLINE_FOOTNOTE_RE.exec(line)) !== null) {
      const content = im[1].trim();
      if (!content) continue;
      footnotes.push({
        line: i,
        endLine: i,
        startCol: im.index,
        endCol: im.index + im[0].length,
        id: `inline-${i}-${im.index}`,
        rawType: "footnote",
        canonicalType: "footnote",
        title: truncateTitle(content, ""),
        content,
        foldState: "",
        isComment: false,
        isFootnote: true,
        isInline: true,
      });
    }

    const defMatch = line.match(FOOTNOTE_DEF_RE);
    if (!defMatch) continue;

    const startLine = i;
    const id = defMatch[1];
    const contentLines = [defMatch[2] ?? ""];
    let endLine = i;
    let j = i + 1;
    while (j < lines.length) {
      const ln = lines[j]?.text ?? "";
      if (BLANK_RE.test(ln)) {
        if (/^(?: {4}|\t)/.test(lines[j + 1]?.text ?? "")) {
          contentLines.push("");
          endLine = j++;
          continue;
        }
        break;
      }
      if (/^(?: {4}|\t)/.test(ln)) {
        contentLines.push(ln.replace(/^(?: {4}|\t)/, ""));
        endLine = j++;
        continue;
      }
      break;
    }

    i = endLine;
    const content = contentLines.join("\n").trim();
    footnotes.push({
      line: startLine,
      endLine,
      startCol: 0,
      endCol: 0,
      id,
      rawType: "footnote",
      canonicalType: "footnote",
      title: truncateTitle(content, `footnote ${id}`),
      content,
      foldState: "",
      isComment: false,
      isFootnote: true,
      isInline: false,
    });
  }

  return { lines, comments, footnotes };
}

function isPositionInComments(comments, line, col) {
  return comments.some((cm) => {
    if (line < cm.line || line > cm.endLine) return false;
    if (cm.line === cm.endLine) return col >= cm.startCol && col < cm.endCol;
    if (line === cm.line) return col >= cm.startCol;
    if (line === cm.endLine) return col < cm.endCol;
    return true;
  });
}

function getDeleteRange(markdown, target) {
  const { lines, comments, footnotes } = parseAnnotations(markdown);

  if (target.isComment) {
    const matched = comments.find(
      (c) => c.line === target.line && c.endLine === target.endLine && c.startCol === target.startCol && c.endCol === target.endCol,
    );
    if (!matched || !lines[matched.line] || !lines[matched.endLine]) return null;
    return { from: lines[matched.line].start + matched.startCol, to: lines[matched.endLine].start + matched.endCol, text: "" };
  }

  if (target.isFootnote) {
    if (target.isInline) {
      const matched = footnotes.find((f) => f.isInline && f.line === target.line && f.startCol === target.startCol);
      const line = matched && lines[matched.line];
      return line ? { from: line.start + matched.startCol, to: line.start + matched.endCol, text: "" } : null;
    }
    const matched = footnotes.find((f) => !f.isInline && f.line === target.line && f.id === target.id);
    if (!matched) return null;
    let end = matched.endLine + 1;
    while (end < lines.length && BLANK_RE.test(lines[end]?.text ?? "")) end++;
    return { from: lines[matched.line]?.start ?? 0, to: lines[end]?.start ?? markdown.length, text: "" };
  }

  const matched = parseCallouts(markdown).find(
    (c) =>
      c.line === target.line &&
      c.endLine === target.endLine &&
      c.rawType === target.rawType &&
      c.canonicalType === target.canonicalType &&
      c.title === target.title &&
      c.foldState === target.foldState,
  );
  if (!matched) return null;

  let start = matched.line;
  let end = matched.endLine;
  while (start > 0 && BLANK_RE.test(lines[start - 1]?.text ?? "")) start--;
  while (end < lines.length && BLANK_RE.test(lines[end]?.text ?? "")) end++;

  const prev = lines[start - 1];
  const next = lines[end];
  let from = lines[start]?.start ?? 0;
  if (prev && !next && !markdown.endsWith("\n")) from = prev.end;
  return { from, to: next?.start ?? markdown.length, text: prev && next ? prev.newline : "" };
}

function findMarkdownView(app, file, requireSource = false) {
  const match = (view) => view instanceof MarkdownView && view.file === file && (!requireSource || view.getMode() === "source");
  const active = app.workspace.getActiveViewOfType(MarkdownView);
  if (match(active)) return requireSource ? active.editor : active;
  for (const leaf of app.workspace.getLeavesOfType("markdown")) {
    if (match(leaf.view)) return requireSource ? leaf.view.editor : leaf.view;
  }
  return null;
}

async function deleteCalloutFromNote(app, file, snapshot, target) {
  const range = getDeleteRange(snapshot, target);
  if (!range) return false;

  const editor = findMarkdownView(app, file, true);
  if (editor) {
    if (editor.getValue() !== snapshot) return false;
    editor.replaceRange(range.text, editor.offsetToPos(range.from), editor.offsetToPos(range.to));
    return true;
  }

  const view = findMarkdownView(app, file, false);
  if (view && (view.getViewData() !== snapshot || (await view.save(), view.file !== file || view.getViewData() !== snapshot))) {
    return false;
  }

  let deleted = false;
  await app.vault.process(file, (content) => {
    if (content !== snapshot || findMarkdownView(app, file, true)) return content;
    const currentView = findMarkdownView(app, file, false);
    if (currentView && currentView.getViewData() !== snapshot) return content;
    deleted = true;
    return content.slice(0, range.from) + range.text + content.slice(range.to);
  });
  return deleted;
}

function parseCalloutTypes(value) {
  const types = String(value).split("\n").map((t) => t.trim().toLowerCase()).filter(Boolean);
  return types.length ? types : [...DEFAULT_CALLOUT_TYPES];
}

function renderSuggestion(type, el) {
  el.addClass("sidebar-callouts-suggestion");
  setIcon(el.createSpan({ cls: "sidebar-callouts-suggestion-icon" }), CALLOUT_ICONS[type] || "pencil");
  el.createSpan({ text: type });
}

class CalloutSuggestModal extends SuggestModal {
  constructor(app, types, onChoose) {
    super(app);
    this.types = types;
    this.onChoose = onChoose;
    this.setPlaceholder("Select a callout type…");
  }
  getSuggestions(query) {
    const q = query.trim().toLowerCase();
    return this.types.filter((t) => t.toLowerCase().includes(q));
  }
  renderSuggestion = renderSuggestion;
  onChooseSuggestion(type) { this.onChoose(type); }
}

class CalloutEditorSuggest extends EditorSuggest {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
  }
  onTrigger(cursor, editor) {
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const m = before.match(/^(\s*(?:>\s*)+)\[!([^\][\s]*)$/);
    return m ? { start: { line: cursor.line, ch: m[1].length }, end: cursor, query: m[2] } : null;
  }
  getSuggestions(ctx) {
    const q = ctx.query.toLowerCase();
    return this.plugin.getOrderedCalloutTypes().filter((t) => t.toLowerCase().includes(q));
  }
  renderSuggestion = renderSuggestion;
  selectSuggestion(type) {
    const ctx = this.context;
    if (!ctx) return;
    const { editor, start } = ctx;
    let end = ctx.end;
    if (this.plugin.settings.skipClosingBracket && editor.getLine(end.line).charAt(end.ch) === "]") {
      end = { line: end.line, ch: end.ch + 1 };
    }
    const heading = `[!${type}] `;
    editor.replaceRange(heading, start, end);
    editor.setCursor({ line: start.line, ch: start.ch + heading.length });
    this.plugin.markCalloutUsed(type);
  }
}

class CalloutSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  async setSetting(key, value) {
    this.plugin.settings[key] = value;
    await this.plugin.saveCalloutSettings();
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName("Callout insertion").setHeading();
    new Setting(containerEl)
      .setName("Callout types")
      .setDesc("Types shown in the picker and autocomplete, one per line. Custom callout names are allowed.")
      .addTextArea((text) => {
        text.setValue(this.plugin.settings.calloutTypes.join("\n"));
        text.inputEl.rows = 13;
        text.onChange((value) => this.setSetting("calloutTypes", parseCalloutTypes(value)));
      });
    new Setting(containerEl)
      .setName("Don't insert the closing bracket")
      .setDesc('When autocompleting, do not duplicate a "]" already after the cursor.')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.skipClosingBracket).onChange((v) => this.setSetting("skipClosingBracket", v)),
      );
    new Setting(containerEl)
      .setName("Reset to defaults")
      .setDesc("Restore the 13 built-in Obsidian callout types and their order.")
      .addButton((button) =>
        button.setButtonText("Reset").onClick(async () => {
          await this.setSetting("calloutTypes", [...DEFAULT_CALLOUT_TYPES]);
          this.display();
        }),
      );

    new Setting(containerEl).setName("Annotation").setHeading();
    new Setting(containerEl)
      .setName("Wrap style")
      .setDesc(
        "How selected text is wrapped before the ^[] footnote placeholder. " +
        "Custom uses the opening and closing characters below. The ^[] placeholder is always appended.",
      )
      .addDropdown((dd) => {
        dd.addOption("italic", "Italic (*text*)");
        dd.addOption("highlight", "Highlight (==text==)");
        dd.addOption("custom", "Custom");
        dd.setValue(this.plugin.settings.annotationWrap);
        dd.onChange(async (value) => {
          await this.setSetting("annotationWrap", value);
          customCharactersSetting.settingEl.style.display = value === "custom" ? "" : "none";
        });
      });

    const addCustomCharInput = (setting, key, placeholder, label) =>
      setting.addText((text) => {
        text.inputEl.placeholder = placeholder;
        text.inputEl.setAttribute("aria-label", label);
        text.inputEl.style.width = "100%";
        text.setValue(this.plugin.settings[key]).onChange((v) => this.setSetting(key, v));
      });

    const customCharactersSetting = new Setting(containerEl)
      .setName("Custom characters")
      .setDesc("Opening and closing characters inserted around selected text.");
    addCustomCharInput(customCharactersSetting, "annotationWrapBefore", "Opening", "Custom opening characters");
    addCustomCharInput(customCharactersSetting, "annotationWrapAfter", "Closing", "Custom closing characters");
    customCharactersSetting.settingEl.classList.add("annotation-custom-characters");
    customCharactersSetting.settingEl.style.display =
      this.plugin.settings.annotationWrap === "custom" ? "" : "none";
  }
}

class SidebarCalloutsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.refreshVersion = 0;
    this.renderComponent = null;
    this.contextMenu = null;
    this.selectedFilters = new Set(); // 空集合 = All；单元素 = 单选；多元素 = 多选
    this.excludedFilters = new Set();
    this.filterOpen = false;
    this.moreFiltersOpen = false;
    this.outsideClickCleanups = [];
    this.longPressTimer = null;
    this.suppressFilterClick = false;
    this.lastState = null;
    this.lastFilePath = null;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Annotation Assistant"; }
  getIcon() { return "message-square-warning"; }

  async onOpen() {
    this.register(() => this.contextMenu?.hide());
    this.contentEl.addClass("callout-nav");
    await this.refresh();
  }
  async onClose() {
    this.refreshVersion++;
    this.contextMenu?.hide();
    this.clearOutsideClicks();
    if (this.renderComponent) {
      this.removeChild(this.renderComponent);
      this.renderComponent = null;
    }
    this.contentEl.empty();
  }

  clearOutsideClicks() {
    while (this.outsideClickCleanups.length) this.outsideClickCleanups.pop()();
  }

  registerOutsideClick(targets, onDismiss) {
    const win = this.containerEl.win;
    let active = true;
    const handler = (evt) => {
      if (active && targets.every((t) => !t.contains(evt.target))) {
        active = false;
        win.removeEventListener("mousedown", handler, true);
        onDismiss();
      }
    };
    const timer = win.setTimeout(() => {
      if (active) win.addEventListener("mousedown", handler, true);
    }, 0);
    this.outsideClickCleanups.push(() => {
      active = false;
      win.clearTimeout(timer);
      win.removeEventListener("mousedown", handler, true);
    });
  }

  async refresh() {
    const version = ++this.refreshVersion;
    const activeFile = this.app.workspace.getActiveFile();
    const state = await this.plugin.getCurrentState();
    if (version !== this.refreshVersion || activeFile !== this.app.workspace.getActiveFile()) return;

    const newPath = state.file?.path ?? null;
    if (this.lastFilePath !== null && this.lastFilePath !== newPath) this.filterOpen = false;
    this.lastFilePath = newPath;
    this.lastState = state;
    this.renderUI();
  }

  renderUI() {
    this.clearOutsideClicks();
    if (this.renderComponent) {
      this.removeChild(this.renderComponent);
      this.renderComponent = null;
    }
    const comp = (this.renderComponent = this.addChild(new Component()));
    const el = this.contentEl;
    el.empty();
    el.addClass("callout-nav");

    const state = this.lastState;
    const header = el.createDiv({ cls: "callout-nav__header" });
    header.style.cssText =
      "display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--background-modifier-border);position:relative;";
    header.createDiv({ text: "Annotation Assistant", cls: "callout-nav__header-title" });

    if (!state?.file) {
      el.createDiv({ cls: "callout-nav__empty" }).setText("No active Markdown note.");
      return;
    }

    const { file, markdown, callouts } = state;
    const counts = new Map();
    for (const item of callouts) {
      const key = getItemFilterType(item);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const totalCount = callouts.length;

    for (const key of [...this.selectedFilters]) {
      if (!counts.has(key)) this.selectedFilters.delete(key);
    }

    const singleKey = this.selectedFilters.size === 1 ? [...this.selectedFilters][0] : "all";
    const metaFor = (key) => {
      if (key === "all") return { label: "All", count: totalCount, icon: "filter" };
      if (key === "comment") return { label: "Comment", count: counts.get(key) || 0, icon: "message-square-text" };
      if (key === "inline-footnote" || key === "referenced-footnote") {
        return { label: key === "inline-footnote" ? "inline" : "reference", count: counts.get(key) || 0, icon: "bookmark" };
      }
      return { label: key, count: counts.get(key) || 0, icon: CALLOUT_ICONS[key] ?? "pencil" };
    };

    const filtered = callouts.filter((item) => {
      const type = getItemFilterType(item);
      return (this.selectedFilters.size === 0 || this.selectedFilters.has(type)) && !this.excludedFilters.has(type);
    });

    const plural = (n) => `${n} item${n === 1 ? "" : "s"}`;
    const isSingle = this.selectedFilters.size === 1;
    const baseCount = isSingle ? metaFor(singleKey).count : totalCount;
    const countText = filtered.length === baseCount
      ? isSingle ? `${baseCount} / ${plural(totalCount)}` : plural(totalCount)
      : `${filtered.length} / ${plural(baseCount)}`;

    const countEl = header.createDiv({ text: countText, cls: "callout-nav__count" });
    countEl.style.cssText = "color:var(--text-muted);font-size:12px;white-space:nowrap;";
    header.createSpan().style.cssText = "flex:1;";

    if (totalCount === 0) {
      el.createDiv({ cls: "callout-nav__empty" }).setText("This note has no callouts, comments, or footnotes.");
      return;
    }

    const typeKeys = [...counts.keys()];
    const isMultiFiltering = this.moreFiltersOpen || this.selectedFilters.size > 1 || this.excludedFilters.size > 0;
    const isSingleFiltering = !isMultiFiltering && isSingle;

    const filterBtn = header.createEl("button", { cls: "callout-nav__filter-btn" });
    filterBtn.setAttrs({ "aria-label": "Filter items", "aria-expanded": String(this.filterOpen) });
    filterBtn.dataset.active = String(isSingleFiltering);
    filterBtn.dataset.filter = singleKey;
    filterBtn.dataset.multiActive = String(isMultiFiltering);

    const icWrap = filterBtn.createSpan();
    if (isMultiFiltering) {
      icWrap.style.color = MULTI_FILTER_TEXT;
      filterBtn.style.backgroundColor = `color-mix(in srgb, ${MULTI_FILTER_COLOR} 10%, var(--background-primary))`;
    } else if (!isSingleFiltering) {
      icWrap.style.color = "#000";
      filterBtn.style.removeProperty("background-color");
    } else {
      icWrap.style.color = FILTER_ICON_COLORS[singleKey] ?? CUSTOM_CALLOUT_TEXT;
      const cardColor = FILTER_CARD_COLORS[singleKey] ?? CUSTOM_CALLOUT_COLOR;
      filterBtn.style.backgroundColor = `color-mix(in srgb, ${cardColor} 10%, var(--background-primary))`;
    }
    setIcon(icWrap, isMultiFiltering ? "sliders-horizontal" : (isSingleFiltering ? metaFor(singleKey).icon : "filter"));

    comp.registerDomEvent(filterBtn, "click", (e) => {
      e.stopPropagation();
      if (this.suppressFilterClick) {
        this.suppressFilterClick = false;
        return;
      }
      this.filterOpen = !this.filterOpen;
      this.moreFiltersOpen = false;
      this.renderUI();
    });

    const win = this.containerEl.win;
    const clearLongPress = () => {
      if (this.longPressTimer) {
        win.clearTimeout(this.longPressTimer);
        this.longPressTimer = null;
      }
    };
    const openMore = () => {
      this.filterOpen = false;
      this.moreFiltersOpen = true;
      this.renderUI();
    };
    comp.registerDomEvent(filterBtn, "pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      clearLongPress();
      this.longPressTimer = win.setTimeout(() => {
        this.longPressTimer = null;
        this.suppressFilterClick = true;
        openMore();
        win.setTimeout(() => { this.suppressFilterClick = false; }, 700);
      }, 520);
    });
    comp.registerDomEvent(filterBtn, "pointerup", clearLongPress);
    comp.registerDomEvent(filterBtn, "pointercancel", clearLongPress);
    comp.registerDomEvent(filterBtn, "contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openMore();
    });

    if (this.filterOpen) {
      const menu = header.createDiv({ cls: "callout-nav__filter-menu" });
      const addOption = (key, iconName) => {
        const meta = metaFor(key);
        const active = key === "all" ? this.selectedFilters.size === 0 : (isSingle && this.selectedFilters.has(key));
        const opt = menu.createEl("button", { cls: "callout-nav__filter-option" });
        opt.dataset.active = String(active);
        opt.dataset.filter = key;
        const ic = opt.createSpan();
        ic.style.color = key === "all" ? "#000" : (FILTER_ICON_COLORS[key] ?? CUSTOM_CALLOUT_TEXT);
        setIcon(ic, iconName ?? meta.icon);
        opt.createSpan({ text: meta.label });
        opt.createSpan({ text: `(${meta.count})`, cls: "callout-nav__filter-count" });
        comp.registerDomEvent(opt, "click", (e) => {
          e.stopPropagation();
          this.selectedFilters.clear();
          if (key !== "all") {
            this.selectedFilters.add(key);
            this.excludedFilters.delete(key);
          }
          this.filterOpen = false;
          this.renderUI();
        });
      };

      addOption("all", "list");
      for (const key of typeKeys) addOption(key);
      this.registerOutsideClick([filterBtn, menu], () => {
        if (this.filterOpen) {
          this.filterOpen = false;
          this.renderUI();
        }
      });
    }

    if (this.moreFiltersOpen) {
      const morePanel = header.createDiv({ cls: "callout-nav__more-panel" });
      morePanel.setAttrs({ role: "dialog", "aria-label": "More filters" });

      const panelHeader = morePanel.createDiv({ cls: "callout-nav__more-panel-header" });
      panelHeader.createSpan({ text: "More filters", cls: "callout-nav__more-panel-title" });
      const headerActions = panelHeader.createDiv({ cls: "callout-nav__more-panel-header-actions" });

      const clearBtn = headerActions.createEl("button", { text: "Clear", cls: "callout-nav__more-panel-clear" });
      comp.registerDomEvent(clearBtn, "click", (e) => {
        e.stopPropagation();
        this.selectedFilters.clear();
        this.excludedFilters.clear();
        this.renderUI();
      });
      const okBtn = headerActions.createEl("button", { text: "OK", cls: "callout-nav__more-panel-ok" });
      comp.registerDomEvent(okBtn, "click", (e) => {
        e.stopPropagation();
        this.moreFiltersOpen = false;
        this.renderUI();
      });

      const panelHeadings = morePanel.createDiv({ cls: "callout-nav__more-panel-columns" });
      panelHeadings.createSpan({ text: "Type" });
      panelHeadings.createSpan({ text: "Show" });
      panelHeadings.createSpan({ text: "Hide" });

      for (const key of typeKeys) {
        const meta = metaFor(key);
        const row = morePanel.createDiv({ cls: "callout-nav__more-panel-row" });
        const label = row.createSpan({ cls: "callout-nav__more-panel-label" });
        label.style.color = FILTER_ICON_COLORS[key] ?? CUSTOM_CALLOUT_TEXT;
        setIcon(label.createSpan(), meta.icon);
        label.createSpan({ text: meta.label });

        const addToggle = (set, otherSet, cls, verbOn, verbOff) => {
          const active = set.has(key);
          const btn = row.createEl("button", { cls });
          btn.setAttrs({ "aria-pressed": String(active), "aria-label": `${active ? verbOff : verbOn} ${meta.label}` });
          btn.dataset.state = String(active);
          comp.registerDomEvent(btn, "click", (e) => {
            e.stopPropagation();
            if (set.has(key)) set.delete(key);
            else {
              set.add(key);
              otherSet.delete(key);
            }
            this.renderUI();
          });
        };
        addToggle(this.selectedFilters, this.excludedFilters, "callout-nav__more-panel-toggle", "Select", "Unselect");
        addToggle(this.excludedFilters, this.selectedFilters, "callout-nav__more-panel-toggle callout-nav__more-panel-hide", "Hide", "Unhide");
      }

      this.registerOutsideClick([morePanel, filterBtn], () => {
        this.moreFiltersOpen = false;
        this.renderUI();
      });
    }

    if (filtered.length === 0) {
      el.createDiv({ cls: "callout-nav__empty" }).setText("No items match the filter.");
      return;
    }

    const list = el.createDiv({ cls: "callout-nav__list" });
    for (const item of filtered) {
      const filterKey = getItemFilterType(item);
      const row = list.createDiv({ cls: "callout-nav__item" });
      row.dataset.calloutType = filterKey;
      row.setAttrs({ role: "button", tabindex: "0", "aria-label": `Jump to ${item.title} at line ${item.line + 1}` });

      const iconEl = row.createDiv({ cls: "callout-nav__icon" });
      const tint = item.isComment ? COMMENT_TEXT : item.isFootnote ? FOOTNOTE_TEXT : "";
      if (tint) iconEl.style.color = tint;
      setIcon(iconEl, metaFor(filterKey).icon);

      const body = row.createDiv({ cls: "callout-nav__body" });
      const titleRow = body.createDiv({ cls: "callout-nav__title-row" });
      titleRow.createSpan({ text: item.title, cls: "callout-nav__title" });
      if (item.isFootnote && !item.isInline) titleRow.createSpan({ text: item.id, cls: "callout-nav__fold-state" });
      if (item.foldState) {
        titleRow.createSpan({ text: item.foldState === "-" ? "collapsed" : "expanded", cls: "callout-nav__fold-state" });
      }

      const metaRow = body.createDiv({ cls: "callout-nav__meta-row" });
      const metaType = item.isComment ? "comment" : item.isFootnote ? (item.isInline ? "inline" : "reference") : item.rawType;
      const typeSpan = metaRow.createSpan({ text: metaType, cls: "callout-nav__type" });
      if (tint) typeSpan.style.color = tint;
      metaRow.createSpan({ text: `Line ${item.line + 1}`, cls: "callout-nav__line" });

      const jump = () => this.plugin.jumpToCallout(item, file);
      comp.registerDomEvent(row, "click", jump);
      comp.registerDomEvent(row, "keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          jump();
        }
      });
      comp.registerDomEvent(row, "contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.contextMenu?.hide();
        const menu = (this.contextMenu = new Menu());
        menu.addItem((i) =>
          i.setTitle("Delete").setIcon("trash-2").setWarning(true).onClick(() => this.plugin.deleteCallout(file, markdown, item)),
        );
        menu.onHide(() => { if (this.contextMenu === menu) this.contextMenu = null; });
        menu.showAtMouseEvent(e);
      });
    }
  }
}

module.exports = class SidebarCalloutsPlugin extends Plugin {
  constructor() {
    super(...arguments);
    this.requestRefresh = debounce(() => void this.refreshAllViews(), 100, true);
  }

  async onload() {
    await this.loadCalloutSettings();

    this.registerMarkdownPostProcessor((element, context) => {
      const section = context.getSectionInfo(element);
      if (!section) return;
      const callouts = Array.from(element.querySelectorAll(".callout"));
      if (element.matches(".callout")) callouts.unshift(element);
      const own = callouts.filter((c) => !c.closest(".markdown-embed"));
      if (!own.length) return;
      const entries = parseCallouts(section.text).filter(
        (e) => e.line >= section.lineStart && e.line <= section.lineEnd,
      );
      if (entries.length !== own.length) return;
      own.forEach((c, i) => { c.dataset.sidebarCalloutLine = String(entries[i].line); });
    });

    this.registerView(VIEW_TYPE, (leaf) => new SidebarCalloutsView(leaf, this));
    this.addRibbonIcon("message-square-warning", "Open Annotation Assistant", () => this.activateView());
    this.addCommand({ id: "open-sidebar-callouts", name: "Open Annotation Assistant", callback: () => this.activateView() });
    this.addCommand({ id: "insert-callout", name: "Insert callout", icon: "message-square-plus", editorCallback: (ed) => this.chooseAndInsertCallout(ed) });
    this.addCommand({ id: "remove-callout", name: "Remove callout", editorCallback: (ed) => this.removeCallout(ed) });
    this.addCommand({
      id: "wrap-selection-annotation",
      name: "Wrap selection with annotation (^[])",
      icon: "highlighter",
      editorCallback: (ed) => this.wrapSelectionAsAnnotation(ed),
    });

    if (this.app.plugins?.enabledPlugins?.has("insert-callout")) {
      new Notice("Disable Insert Callout to avoid duplicate autocomplete; its settings have been imported.");
    } else {
      this.registerEditorSuggest(new CalloutEditorSuggest(this));
    }

    const refresh = () => this.requestRefresh();
    this.registerEvent(this.app.workspace.on("active-leaf-change", refresh));
    this.registerEvent(this.app.workspace.on("file-open", refresh));
    this.registerEvent(this.app.workspace.on("editor-change", refresh));
    this.registerEvent(this.app.vault.on("modify", (f) => {
      if (this.getTrackedFile()?.path === f.path) refresh();
    }));
    this.app.workspace.onLayoutReady(refresh);
    this.addSettingTab(new CalloutSettingTab(this.app, this));
  }

  getTrackedFile() {
    const file = this.app.workspace.getActiveFile();
    return file?.extension === "md" ? file : null;
  }

  async getCurrentState() {
    const file = this.getTrackedFile();
    if (!file) return { file: null, markdown: "", callouts: [] };
    const editor = findMarkdownView(this.app, file, true);
    const view = findMarkdownView(this.app, file, false);
    const markdown = editor ? editor.getValue() : view ? view.getViewData() : await this.app.vault.cachedRead(file);

    const { comments, footnotes } = parseAnnotations(markdown);
    const insideMultiLineComment = (line) =>
      comments.some((cm) => cm.line < cm.endLine && line > cm.line && line < cm.endLine);

    const callouts = parseCallouts(markdown).filter((c) => !insideMultiLineComment(c.line));
    const filteredFootnotes = footnotes.filter(
      (f) => !insideMultiLineComment(f.line) && !(f.isInline && isPositionInComments(comments, f.line, f.startCol)),
    );

    const items = [...callouts, ...comments, ...filteredFootnotes].sort(
      (a, b) => a.line - b.line || (a.startCol ?? 0) - (b.startCol ?? 0),
    );
    return { file, markdown, callouts: items };
  }

  sanitizeRecent(list, types) {
    return (Array.isArray(list) ? list : [])
      .filter((t) => typeof t === "string" && types.includes(t))
      .slice(0, 20);
  }

  async loadCalloutSettings() {
    const stored = await this.loadData();
    const data = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
    this.settings = { ...DEFAULT_SETTINGS, ...data };
    this.settings.calloutTypes = parseCalloutTypes(
      Array.isArray(this.settings.calloutTypes) ? this.settings.calloutTypes.join("\n") : "",
    );
    this.settings.recentTypes = this.sanitizeRecent(this.settings.recentTypes, this.settings.calloutTypes);
    if (typeof this.settings.skipClosingBracket !== "boolean") this.settings.skipClosingBracket = true;
    if (!["italic", "highlight", "custom"].includes(this.settings.annotationWrap)) this.settings.annotationWrap = "italic";
    if (typeof this.settings.annotationWrapBefore !== "string") this.settings.annotationWrapBefore = "";
    if (typeof this.settings.annotationWrapAfter !== "string") this.settings.annotationWrapAfter = "";

    if (data.insertCalloutSettingsMigrated) return;
    const legacyPath = `${this.app.vault.configDir}/plugins/insert-callout/data.json`;
    if (!(await this.app.vault.adapter.exists(legacyPath))) return;
    try {
      const legacy = JSON.parse(await this.app.vault.adapter.read(legacyPath));
      if (legacy && typeof legacy === "object" && !Array.isArray(legacy)) {
        if (!Object.prototype.hasOwnProperty.call(data, "calloutTypes") && Array.isArray(legacy.calloutTypes) && legacy.calloutTypes.length) {
          this.settings.calloutTypes = parseCalloutTypes(legacy.calloutTypes.join("\n"));
        }
        if (!Object.prototype.hasOwnProperty.call(data, "recentTypes") && Array.isArray(legacy.recentTypes)) {
          this.settings.recentTypes = this.sanitizeRecent(legacy.recentTypes, this.settings.calloutTypes);
        }
        if (!Object.prototype.hasOwnProperty.call(data, "skipClosingBracket") && typeof legacy.skipClosingBracket === "boolean") {
          this.settings.skipClosingBracket = legacy.skipClosingBracket;
        }
      }
      this.settings.insertCalloutSettingsMigrated = true;
      await this.saveCalloutSettings();
      new Notice("Imported Insert Callout settings into Annotation Assistant.");
    } catch (err) {
      console.error("[Annotation Assistant] Could not import Insert Callout settings", err);
      new Notice("Could not import Insert Callout settings. Check the console for details.");
    }
  }

  async saveCalloutSettings() {
    try {
      await this.saveData(this.settings);
    } catch (err) {
      console.error("[Annotation Assistant] Could not save settings", err);
      new Notice("Could not save Annotation Assistant settings.");
    }
  }

  getOrderedCalloutTypes() {
    const recent = this.settings.recentTypes.filter((t) => this.settings.calloutTypes.includes(t));
    return [...recent, ...this.settings.calloutTypes.filter((t) => !recent.includes(t))];
  }

  markCalloutUsed(type) {
    this.settings.recentTypes = [type, ...this.settings.recentTypes.filter((v) => v !== type)].slice(0, 20);
    void this.saveCalloutSettings();
  }

  chooseAndInsertCallout(editor) {
    new CalloutSuggestModal(this.app, this.getOrderedCalloutTypes(), (type) => {
      this.markCalloutUsed(type);
      this.insertCallout(editor, type);
    }).open();
  }

  insertCallout(editor, type) {
    let startLine = editor.getCursor("from").line;
    let endLine = editor.getCursor("to").line;
    if (editor.somethingSelected()) {
      const to = editor.getCursor("to");
      if (endLine > startLine && to.ch === 0) endLine--;
    } else {
      startLine = endLine = editor.getCursor().line;
    }
    const body = [];
    for (let line = startLine; line <= endLine; line++) body.push(`> ${editor.getLine(line)}`);
    const replacement = `> [!${type}]\n${body.join("\n")}`;
    editor.replaceRange(replacement, { line: startLine, ch: 0 }, { line: endLine, ch: editor.getLine(endLine).length });
    const cursorLine = endLine + 1;
    editor.setCursor({ line: cursorLine, ch: editor.getLine(cursorLine).length });
  }

  removeCallout(editor) {
    const cursor = editor.getCursor();
    let startLine = editor.getCursor("from").line;
    let endLine = editor.getCursor("to").line;
    if (endLine > startLine && editor.getCursor("to").ch === 0) endLine--;

    while (startLine <= endLine && !/^\s*>/.test(editor.getLine(startLine))) startLine++;
    while (endLine >= startLine && !/^\s*>/.test(editor.getLine(endLine))) endLine--;
    if (startLine > endLine) return void new Notice("No quote or callout found");

    while (startLine > 0 && /^\s*>/.test(editor.getLine(startLine - 1))) startLine--;
    while (endLine < editor.lastLine() && /^\s*>/.test(editor.getLine(endLine + 1))) endLine++;

    const strip = (line) => {
      const m = line.match(/^(\s*)>[ \t]?(.*)$/);
      return m ? m[1] + m[2] : line;
    };
    const lines = [];
    for (let line = startLine; line <= endLine; line++) lines.push(strip(editor.getLine(line)));

    let removedHeading = false;
    const heading = lines[0].match(/^\[!([^\]]+)\]([+-]?)[ \t]*(.*)$/);
    if (heading) {
      if (heading[3].trim()) lines[0] = heading[3].trim();
      else {
        lines.shift();
        removedHeading = true;
      }
    }

    const cursorLineText = editor.getLine(cursor.line);
    const removedPrefix = cursor.line >= startLine && cursor.line <= endLine
      ? cursorLineText.length - strip(cursorLineText).length
      : 0;

    editor.replaceRange(lines.join("\n"), { line: startLine, ch: 0 }, { line: endLine, ch: editor.getLine(endLine).length });
    const targetLine = Math.min(
      Math.max(cursor.line - (removedHeading ? 1 : 0), startLine),
      startLine + Math.max(lines.length - 1, 0),
    );
    const targetText = editor.getLine(targetLine);
    editor.setCursor({ line: targetLine, ch: Math.max(0, Math.min(cursor.ch - removedPrefix, targetText.length)) });
    editor.focus();
  }

  wrapSelectionAsAnnotation(editor) {
    if (!editor) return;
    const isCustom = this.settings.annotationWrap === "custom";
    const marker = ANNOTATION_MARKERS[this.settings.annotationWrap] ?? "";
    const before = isCustom ? this.settings.annotationWrapBefore : marker;
    const after = isCustom ? this.settings.annotationWrapAfter : marker;
    const from = editor.getCursor("from");
    const to = editor.getCursor("to");
    const selected = editor.getSelection();
    const wrapped = selected ? `${before}${selected}${after}^[]` : "^[]";
    const startOffset = editor.posToOffset(from);
    editor.replaceRange(wrapped, from, to);
    editor.setCursor(editor.offsetToPos(startOffset + wrapped.length - 1));
    editor.focus();
  }

  async deleteCallout(file, snapshot, target) {
    try {
      if (!(await deleteCalloutFromNote(this.app, file, snapshot, target))) {
        new Notice("The note changed. Select the item again to delete it.");
      }
    } catch {
      new Notice("Could not delete the item. Try again.");
    } finally {
      await this.refreshAllViews();
    }
  }

  async refreshAllViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof SidebarCalloutsView) await leaf.view.refresh();
    }
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0] || null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) || workspace.getLeftLeaf(false) || workspace.getLeaf("tab") || workspace.getLeaf(true);
      if (!leaf) return void new Notice("Could not open Annotation Assistant: no workspace leaf is available.");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await leaf.loadIfDeferred();
    await workspace.revealLeaf(leaf);
    if (leaf.view instanceof SidebarCalloutsView) await leaf.view.refresh();
  }

  async jumpToCallout(entry, file) {
    const targetFile = file || this.getTrackedFile();
    if (!targetFile) return void new Notice("No active Markdown note.");
    const target = this.app.workspace.getLeavesOfType("markdown")
      .map((l) => l.view)
      .find((v) => v instanceof MarkdownView && v.file?.path === targetFile.path);
    if (!target) return void new Notice("The note is no longer open. Open it again and retry.");

    try {
      this.app.workspace.setActiveLeaf(target.leaf, { focus: true });

      if (entry.isComment || entry.isFootnote) {
        if (target.getMode() !== "source") {
          try {
            if (typeof target.setMode === "function") await target.setMode("source");
            else this.app.commands?.executeCommandById?.("markdown:toggle-preview");
            await new Promise((r) => setTimeout(r, 60));
          } catch (e) {
            console.warn("[Annotation Assistant] Could not switch to source mode", e);
          }
        }
        const pos = { line: entry.line, ch: entry.startCol ?? 0 };
        target.editor.setCursor(pos);
        target.editor.scrollIntoView({ from: pos, to: pos }, true);
        target.editor.focus();
        return;
      }

      target.leaf.setEphemeralState({ line: entry.line, focus: true });
      if (target.getMode() === "source") {
        const pos = { line: entry.line, ch: 0 };
        target.editor.setCursor(pos);
        target.editor.scrollIntoView({ from: pos, to: pos }, true);
        target.editor.focus();
        return;
      }

      const preview = target.previewMode;
      if (!preview?.containerEl) throw new Error("Preview unavailable");
      const win = target.containerEl.win;
      const waitFrames = () => new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(r)));
      await waitFrames();
      if (target.file?.path !== targetFile.path || target.getMode() !== "preview") {
        this.requestRefresh();
        new Notice("The callout list changed. Select the callout again.");
        return;
      }
      const selector = `[data-sidebar-callout-line="${entry.line}"]`;
      let el = preview.containerEl.querySelector(selector);
      if (!el && typeof preview.rerender === "function") {
        await preview.rerender(true);
        await waitFrames();
        el = preview.containerEl.querySelector(selector);
      }
      if (!el) return void new Notice("Could not find the callout in the rendered note.");
      for (let p = el; p && p !== preview.containerEl; p = p.parentElement) {
        if (p.matches(".callout.is-collapsed")) p.querySelector(":scope > .callout-title")?.click();
      }
      await waitFrames();
      el.scrollIntoView({ block: "center" });
    } catch (err) {
      console.error("[Annotation Assistant] Jump failed", err);
      new Notice("Could not jump to item.");
    }
  }
};