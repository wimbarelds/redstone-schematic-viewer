// Progressive-learning help dialog: renders HELP_TOPICS, powers search and keyboard navigation,
// and copies the full guide as Markdown from the same source of truth.
import { isBlock } from "../minecraft/resources";
import { parseDocument } from "../language/parser";
import { highlightedHtml } from "../ui/code";
import { escape } from "../ui/elements";
import { addressOf, currentAddress, onNavigate, parseRoute } from "../ui/route";
import {
  HELP_TOPICS,
  helpMarkdown,
  searchHelp,
  type HelpBlock,
  type HelpDetail,
  type HelpTopic,
} from "./help-content";

/** Applies the same semantic v2 syntax highlighting used by the editor to `<pre>` examples in `#help`. */
export function highlightHelpExamples(dialog: HTMLElement) {
  for (const pre of dialog.querySelectorAll("pre")) {
    const source = pre.textContent ?? "";
    if (!source.trim()) continue;
    pre.innerHTML = highlightedHtml(source, { doc: parseDocument(source, { isBlock }), isBlock });
  }
}

/** Renders inline `` `code` ``, `**strong**`, and `[Label](#topic[/detail])` cross-links safely. */
export function inlineHtml(text: string): string {
  const token =
    /``(.+?)``|`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(#([a-z0-9-]+)(?:\/([a-z0-9-]+))?\)/g;
  let out = "";
  let cursor = 0;
  for (const match of text.matchAll(token)) {
    const at = match.index!;
    if (at > cursor) out += escape(text.slice(cursor, at));
    // Two backticks on both sides are for code that has backticks itself.
    const code = match[1]?.trim() ?? match[2];
    if (code !== undefined) {
      out += `<code>${escape(code)}</code>`;
    } else if (match[3] !== undefined) {
      out += `<strong>${escape(match[3])}</strong>`;
    } else {
      const label = escape(match[4]!);
      const topic = escape(match[5]!);
      const detail = match[6] ? ` data-jump-detail="${escape(match[6])}"` : "";
      out += `<button type="button" class="help-jump" data-jump-topic="${topic}"${detail}>${label}</button>`;
    }
    cursor = at + match[0].length;
  }
  return out + escape(text.slice(cursor));
}

/** Turns a shortcut like `"Alt+← / Alt+→"` into `<kbd>` badges. */
function keysHtml(keys: string): string {
  return keys
    .split(" / ")
    .map((combo) =>
      combo
        .split("+")
        .map((part) => `<kbd>${escape(part)}</kbd>`)
        .join("+"),
    )
    .join('<span class="help-key-sep" aria-hidden="true">/</span>');
}

function blockHtml(block: HelpBlock): string {
  switch (block.kind) {
    case "p":
      return `<p>${inlineHtml(block.text)}</p>`;
    case "ul":
      return `<ul>${block.items.map((item) => `<li>${inlineHtml(item)}</li>`).join("")}</ul>`;
    case "code": {
      const label = block.caption ? escape(block.caption) : "Schematic example";
      const caption = block.caption
        ? `<figcaption class="help-caption">${escape(block.caption)}</figcaption>`
        : "";
      return `<figure class="help-example">${caption}<pre tabindex="0" aria-label="${label}">${escape(block.source)}</pre></figure>`;
    }
    case "keys":
      return `<dl class="help-keys">${block.rows
        .map(({ keys, desc }) => `<dt>${keysHtml(keys)}</dt><dd>${inlineHtml(desc)}</dd>`)
        .join("")}</dl>`;
    case "cards": {
      const intro = block.intro ? `<p class="help-cards-intro">${escape(block.intro)}</p>` : "";
      const cards = block.items
        .map(
          ({ topicId, title, summary }) =>
            `<button type="button" class="help-card" data-jump-topic="${escape(topicId)}"><strong>${escape(title)}</strong><span>${escape(summary)}</span></button>`,
        )
        .join("");
      return `${intro}<div class="help-cards">${cards}</div>`;
    }
  }
}

function detailHtml(topicId: string, detail: HelpDetail): string {
  const id = `help-${topicId}-${detail.id}`;
  return `<details class="help-more" id="${escape(id)}" data-detail="${escape(detail.id)}"><summary><span class="help-more-title">${escape(detail.title)}</span><span class="help-more-hint">${escape(detail.hint)}</span></summary><div class="help-more-body">${detail.blocks.map(blockHtml).join("")}</div></details>`;
}

function topicPanelHtml(topic: HelpTopic, index: number, topics: readonly HelpTopic[]): string {
  const prev = topics[index - 1];
  const next = topics[index + 1];
  const pager = `<nav class="help-pager" aria-label="Next and previous topics">${
    prev
      ? `<button type="button" class="help-page-btn" data-jump-topic="${escape(prev.id)}"><span class="muted">Previous</span><strong>← ${escape(prev.navTitle)}</strong></button>`
      : "<span></span>"
  }${
    next
      ? `<button type="button" class="help-page-btn next" data-jump-topic="${escape(next.id)}"><span class="muted">Next</span><strong>${escape(next.navTitle)} →</strong></button>`
      : "<span></span>"
  }</nav>`;

  return `<section id="help-panel-${escape(topic.id)}" class="help-panel" role="tabpanel" aria-labelledby="help-tab-${escape(topic.id)}" data-topic="${escape(topic.id)}"${index === 0 ? "" : " hidden"}><h3 tabindex="-1">${escape(topic.title)}</h3><p class="help-lead">${inlineHtml(topic.lead)}</p>${topic.blocks.map(blockHtml).join("")}${
    topic.details.length
      ? `<div class="help-details">${topic.details.map((d) => detailHtml(topic.id, d)).join("")}</div>`
      : ""
  }${pager}</section>`;
}

/** Fills the help, which opens over the app, or takes up the whole page at `/help`. Returns what makes it follow the address,
 * for when that changes without a move to another page. */
export function setUpHelp(
  dialog: HTMLElement,
  page: HTMLElement,
  topics: readonly HelpTopic[] = HELP_TOPICS,
) {
  const shell = dialog.querySelector<HTMLElement>(".help-shell")!;
  const copyButton = dialog.querySelector<HTMLButtonElement>("#copy-help")!;
  const windowLink = dialog.querySelector<HTMLAnchorElement>("#help-window")!;
  const tabList = dialog.querySelector<HTMLElement>("#help-tabs")!;
  const panelsHost = dialog.querySelector<HTMLElement>("#help-panels")!;
  const mainPane = dialog.querySelector<HTMLElement>("#help-main")!;
  const searchInput = dialog.querySelector<HTMLInputElement>("#help-search")!;
  const resultsHost = dialog.querySelector<HTMLElement>("#help-results")!;
  const statusEl = dialog.querySelector<HTMLElement>("#help-status")!;

  tabList.innerHTML = topics
    .map(
      (topic, i) =>
        `<button type="button" role="tab" id="help-tab-${escape(topic.id)}" aria-controls="help-panel-${escape(topic.id)}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-topic="${escape(topic.id)}"><span class="help-step" aria-hidden="true">${i + 1}</span><span>${escape(topic.navTitle)}</span></button>`,
    )
    .join("");
  panelsHost.innerHTML = topics.map((topic, i) => topicPanelHtml(topic, i, topics)).join("");
  highlightHelpExamples(panelsHost);

  const tabs = [...tabList.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const panels = [...panelsHost.querySelectorAll<HTMLElement>("[data-topic]")];

  const narrowQuery = window.matchMedia("(max-width: 680px)");
  const syncOrientation = () => {
    tabList.setAttribute("aria-orientation", narrowQuery.matches ? "horizontal" : "vertical");
  };
  syncOrientation();
  narrowQuery.addEventListener("change", syncOrientation);

  function clearSearch() {
    if (!searchInput.value && resultsHost.hidden) return;
    searchInput.value = "";
    resultsHost.hidden = true;
    resultsHost.replaceChildren();
    panelsHost.hidden = false;
  }

  function selectTopic(
    topicId: string,
    opts: { detailId?: string; focusTarget?: "none" | "heading" | "tab" } = {},
    moveTo: "push" | "replace" | "stay" = "push",
  ) {
    const targetTab = tabs.find((tab) => tab.dataset.topic === topicId);
    const targetPanel = panels.find((panel) => panel.dataset.topic === topicId);
    if (!targetTab || !targetPanel) return;

    clearSearch();
    const topic = opts.detailId ? `${topicId}/${opts.detailId}` : topicId;
    const address = addressOf({ view: "help", topic });
    windowLink.setAttribute("href", address);
    if (page.contains(shell)) {
      document.title = `${targetTab.lastElementChild!.textContent} · Help · Redstone TextSchematics`;
      if (moveTo !== "stay" && address !== currentAddress())
        history[moveTo === "push" ? "pushState" : "replaceState"](null, "", address);
    }
    for (const tab of tabs) {
      const selected = tab === targetTab;
      tab.ariaSelected = String(selected);
      tab.tabIndex = selected ? 0 : -1;
      // Where the focus goes when the help opens over the app.
      tab.autofocus = selected && dialog.contains(shell);
    }
    for (const panel of panels) panel.hidden = panel !== targetPanel;

    targetTab.scrollIntoView({ block: "nearest", inline: "nearest" });

    if (opts.detailId) {
      const details = targetPanel.querySelector<HTMLDetailsElement>(
        `details[data-detail="${CSS.escape(opts.detailId)}"]`,
      );
      if (details) {
        details.open = true;
        details.scrollIntoView({ block: "nearest" });
        details.querySelector("summary")?.focus();
        return;
      }
    }

    mainPane.scrollTop = 0;
    if (opts.focusTarget === "heading") {
      targetPanel.querySelector<HTMLElement>("h3")?.focus();
    } else if (opts.focusTarget === "tab") {
      targetTab.focus();
    }
  }

  tabList.addEventListener("click", (event) => {
    const tab = (event.target as HTMLElement).closest<HTMLButtonElement>('[role="tab"]');
    if (tab?.dataset.topic) selectTopic(tab.dataset.topic);
  });

  tabList.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const at = tabs.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    const to = {
      ArrowUp: at - 1,
      ArrowLeft: at - 1,
      ArrowDown: (at + 1) % tabs.length,
      ArrowRight: (at + 1) % tabs.length,
      Home: 0,
      End: -1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = tabs.at(to)!;
    // Without a step in the history for each topic on the way.
    selectTopic(next.dataset.topic!, { focusTarget: "tab" }, "replace");
  });

  // In-help navigation: Start-here cards, inline cross-links, pager buttons, and search results.
  mainPane.addEventListener("click", (event) => {
    const jump = (event.target as HTMLElement).closest<HTMLElement>("[data-jump-topic]");
    if (!jump) return;
    selectTopic(jump.dataset.jumpTopic!, {
      detailId: jump.dataset.jumpDetail,
      focusTarget: "heading",
    });
  });

  function renderSearch() {
    const query = searchInput.value.trim();
    if (!query) {
      resultsHost.hidden = true;
      resultsHost.replaceChildren();
      panelsHost.hidden = false;
      statusEl.textContent = "";
      return;
    }
    const matches = searchHelp(query, topics);
    panelsHost.hidden = true;
    resultsHost.hidden = false;
    mainPane.scrollTop = 0;

    if (matches.length === 0) {
      resultsHost.innerHTML = `<p class="help-empty muted">No matches for “${escape(query)}”.</p>`;
      statusEl.textContent = `No matches for ${query}.`;
      return;
    }

    statusEl.textContent = `${matches.length} ${matches.length === 1 ? "match" : "matches"} in help.`;
    resultsHost.innerHTML = `<p class="help-results-count muted">${matches.length} ${
      matches.length === 1 ? "match" : "matches"
    }</p><div class="help-results-list">${matches
      .map(
        (m) =>
          `<button type="button" class="help-result" data-jump-topic="${escape(m.topicId)}"${
            m.detailId ? ` data-jump-detail="${escape(m.detailId)}"` : ""
          }><span class="help-result-head"><strong>${escape(m.title)}</strong><span class="help-result-topic">${escape(m.topicTitle)}</span></span><span class="help-result-snippet">${escape(m.snippet)}</span></button>`,
      )
      .join("")}</div>`;
  }

  searchInput.addEventListener("input", renderSearch);
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && searchInput.value) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      statusEl.textContent = "Search cleared.";
    } else if (event.key === "Enter") {
      const first = resultsHost.querySelector<HTMLButtonElement>("[data-jump-topic]");
      if (first) {
        event.preventDefault();
        first.click();
      }
    }
  });

  /** Shows the help as the page if the address says so, and otherwise has it ready to open over the app. */
  function followAddress() {
    const { view, topic } = parseRoute();
    const place = view === "help" ? page : dialog;
    // Moving it would lose what has the focus, and how far it was scrolled.
    if (!place.contains(shell)) {
      dialog.hidePopover();
      // The browser would focus it as soon as it is on the page.
      for (const tab of tabs) tab.autofocus = false;
      place.append(shell);
    }
    if (view !== "help") {
      for (const tab of tabs) tab.autofocus = tab.ariaSelected === "true";
      return;
    }
    const [topicId = "", detailId] = topic?.split("/") ?? [];
    const known = topics.some(({ id }) => id === topicId);
    selectTopic(known ? topicId : topics[0]!.id, { detailId }, "stay");
  }
  onNavigate(followAddress);
  followAddress();

  windowLink.addEventListener("click", (event) => {
    // Those open it as a tab.
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    const { href, target } = windowLink;
    const opened = window.open(href, target, "popup,width=820,height=760");
    // If the browser does not allow it, the link still does what links do.
    if (!opened) return;
    event.preventDefault();
    opened.focus();
    dialog.hidePopover();
  });

  const label = copyButton.textContent;
  let reset = 0;
  copyButton.addEventListener("click", async () => {
    const markdown = helpMarkdown(topics);
    let result = "Copied";
    try {
      await navigator.clipboard.writeText(markdown);
    } catch {
      result = "Copy failed";
    }
    copyButton.textContent = result;
    statusEl.textContent =
      result === "Copied" ? "Full help copied as Markdown." : "Could not copy Markdown.";
    clearTimeout(reset);
    reset = window.setTimeout(() => {
      copyButton.textContent = label;
    }, 1500);
  });

  return followAddress;
}
