(() => {
  "use strict";

  const APP_ROOT = new URL(".", document.currentScript?.src || location.href);
  // 英語版（/en/playground/）は <html lang="en">。画面の言葉は L(日本語, 英語) で選ぶ。
  const EN = document.documentElement.lang === "en";
  const L = (ja, en) => (EN ? en : ja);
  let userFunctionNames = new Set();

  const track = (name, v) => {
    try { window.itya?.track(name, v === undefined ? undefined : { v: String(v).slice(0, 60) }); } catch { }
  };

  const STORAGE = {
    source: "popcorn.playground.source.v4",
    theme: "popcorn.playground.theme.v2",
    editorTheme: "popcorn.playground.editorTheme.v1",
    fontSize: "popcorn.playground.fontSize",
    lessonIndex: "popcorn.playground.lessonIndex.v1",
    lessonProgress: "popcorn.playground.lessonProgress.v2",
    tutorWelcomed: "popcorn.playground.tutorWelcomed.v2",
    tutorProfile: "popcorn.playground.tutorProfile.v1",
    tutorLearning: "popcorn.playground.tutorLearning.v1",
    sidebarCollapsed: "popcorn.playground.sidebarCollapsed.v1",
    resultCollapsed: "popcorn.playground.resultCollapsed.v1",
    sidebarWidth: "popcorn.playground.sidebarWidth.v1",
    resultHeight: "popcorn.playground.panelHeight.v1",
    mobileResultHeight: "popcorn.playground.mobileResultHeight.v1",
    // 秘密の値（API キーなど）。ファイルとは別にしまうので，共有リンク・ダウンロード・ZIP には入らない。
    secrets: "popcorn.playground.secrets.v1",
  };
  const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const FALLBACK_SOURCE = `[1, 2, 3, 4] >> Map as value:
    value * 2.
>> doubled.

doubled >> Display.`;
  const LESSON_FEATURES = {
    map: "Map",
    filter: "Filter",
    reduce: "Reduce",
    update: "Update",
    check: "Check",
    function: "pop",
    loop: "Loop",
  };

  const elements = Object.fromEntries(
    [
      "runtimeStatus", "appStatus", "runButton", "stopButton", "closeAllTabsButton", "saveFileButton",
      "runFeedback",
      "formatButton", "copyCodeButton", "downloadButton", "fileInput",
      "loadFileButton", "shareButton", "decreaseFontButton", "increaseFontButton",
      "themeButton", "newFileButton", "newFolderButton", "renameButton", "deleteButton", "uploadFileButton", "downloadFileButton", "uploadInput", "fileList", "editorTabs", "mdView", "mediaView", "activeName", "moreTools",
      "sidebarResizer", "resultResizer", "resultDrawerHandle",
      "closeResultDrawerButton",
      "examplesTab", "lessonTab", "lessonTabProgress",
      "examplesPanel", "lessonPanel", "explorerTab", "explorerPanel",
      "exampleSearch", "exampleList",
      "lessonProgressText", "lessonProgressBar", "previousLessonButton",
      "lessonTitleButton", "nextLessonButton", "lessonBadge", "lessonTitle",
      "lessonGoal", "lessonChat", "robotAvatar", "tutorStatus",
      "tutorWelcome", "tutorSession", "welcomeIntro", "welcomeTutorButton",
      "tutorProfileForm", "tutorGoal", "tutorAge", "tutorGender", "tutorLocation",
      "tutorOccupation", "tutorThinking", "lessonTuning", "resetLessonButton",
      "checkLessonButton",
      "hintButton", "showAnswerButton", "lessonQuestionForm", "lessonQuestion",
      "aiLessonButton", "advanceLessonButton",
      "editor", "editorFallback", "saveStatus", "cursorStatus",
      "characterStatus", "outputPanel", "diagnosticsPanel", "astPanel",
      "diagnosticCount", "copyResultButton", "resultBody", "runState", "runTime", "toast",
      "terminalLog", "commandForm", "commandPrompt", "commandInput",
    ].map((id) => [id, document.getElementById(id)]),
  );

  let editor = null;
  // 画像・バイナリ・仕様書をタブで見ている間は true。そのあいだ、エディターの中身はどのファイルのものでもない。
  let viewerActive = false;
  let worker = null;
  let runtimeReady = false;
  let running = false;
  let sourceChanged = false;
  let saveTimer = null;
  let analysisTimer = null;
  let analysisSequence = 0;
  let latestAnalysis = 0;
  let currentAst = null;
  let currentInputId = null;
  // "shell"（popcorn コマンドを打つ）か "repl"（PopCorn の文を 1 つずつ打つ）
  let terminalMode = "shell";
  let toastTimer = null;
  let examples = [];
  let galleryLoaded = false;
  let runtimeNames = [];
  let currentResultTab = "output";
  let currentSidePanel = "examples";
  let mobilePane = "code";
  let sidebarCollapsed = localStorage.getItem(STORAGE.sidebarCollapsed) === "yes";
  let resultCollapsed = localStorage.getItem(STORAGE.resultCollapsed) === "yes";
  let sidebarWidth = Number(localStorage.getItem(STORAGE.sidebarWidth)) || 290;
  let resultHeight = Number(localStorage.getItem(STORAGE.resultHeight)) || 260;
  let mobileResultHeight =
    Number(localStorage.getItem(STORAGE.mobileResultHeight)) || 280;
  let mobileResultOpen = false;
  let mobileResultExpanded = false;
  let runFeedbackTimer = null;
  const compactViewport = window.matchMedia("(max-width: 900px)");
  let lessons = [];
  let lessonIndex = Number(localStorage.getItem(STORAGE.lessonIndex)) || 0;
  let activeLessonId = null;
  let hintIndex = 0;
  let completedLessons = new Set();
  let robotMoodTimer = null;
  let aiLesson = null;
  let tunedLessons = new Map();
  let tuningRequests = new Map();
  let tutorWelcomed = localStorage.getItem(STORAGE.tutorWelcomed) === "yes";
  let tutorProfile = {
    level: "はじめて",
    goal: "",
    age: "",
    gender: "",
    location: "",
    occupation: "",
  };
  let tutorLearning = { lessons: {}, recent: [], conversation: [], aiCompleted: 0 };
  let tutorProfileRevision = 0;
  let tutorRequestSequence = 0;
  let sourceValidationSequence = 0;
  const sourceValidationRequests = new Map();
  let programPreflightSequence = 0;
  const programPreflightRequests = new Map();
  let currentChatSection = null;
  let geminiRequestQueue = Promise.resolve();
  let lastGeminiRequestAt = 0;

  try {
    completedLessons = new Set(
      JSON.parse(localStorage.getItem(STORAGE.lessonProgress) || "[]"),
    );
  } catch {
    completedLessons = new Set();
  }
  try {
    tutorProfile = {
      ...tutorProfile,
      ...JSON.parse(localStorage.getItem(STORAGE.tutorProfile) || "{}"),
    };
  } catch {
    tutorProfile = {
      level: "はじめて",
      goal: "",
      age: "",
      gender: "",
      location: "",
      occupation: "",
    };
  }
  try {
    tutorLearning = {
      lessons: {},
      recent: [],
      conversation: [],
      aiCompleted: 0,
      ...JSON.parse(localStorage.getItem(STORAGE.tutorLearning) || "{}"),
    };
  } catch {
    tutorLearning = { lessons: {}, recent: [], conversation: [], aiCompleted: 0 };
  }
  if (!Array.isArray(tutorLearning.conversation)) tutorLearning.conversation = [];

  function getSharedSource() {
    if (!location.hash.startsWith("#code=")) return null;
    try {
      const encoded = location.hash.slice(6).replace(/-/g, "+").replace(/_/g, "/");
      const binary = atob(encoded);
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    } catch {
      return null;
    }
  }

  function encodeSource(source) {
    const bytes = new TextEncoder().encode(source);
    let binary = "";
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function initialSource() {
    return getSharedSource() ?? localStorage.getItem(STORAGE.source) ?? FALLBACK_SOURCE;
  }

  function defineAceMode() {
    if (!window.ace) return;
    ace.define("ace/mode/popcorn_highlight_rules", [
      "require", "exports", "module", "ace/lib/oop", "ace/mode/text_highlight_rules",
    ], (require, exports) => {
      const oop = require("ace/lib/oop");
      const TextHighlightRules = require("ace/mode/text_highlight_rules").TextHighlightRules;
      const PopCornHighlightRules = function PopCornHighlightRules() {
        this.$rules = {
          start: [
            {
              // `//:` の下の、それより深く字下げした行（と空行）は、まとめてコメント
              regex: "^[ \\t]*\\/\\/:.*$",
              onMatch(value) {
                const indent = Math.min(/^[ \t]*/.exec(value)[0].length, 80);
                this.next = `blockComment${indent}`;
                return "comment";
              },
            },
            { token: "comment", regex: "\\/\\/.*$" },
            // "…" は補間あり：中の {式} はコードとして色分けする（下の qqstring と interpolation の状態）
            { token: "string", regex: '"', next: "qqstring" },
            { token: "string", regex: '\\\'(?:\\\\.|[^\\\'\\\\])*\\\'|`[^`\\n]*`' },
            {
              token: ["keyword.operator", "text", "variable.assignment.final"],
              regex: "(>\\??>)(\\s*)(\\(\\s*[a-z_][a-zA-Z0-9_]*\\s*(?:,\\s*[a-z_][a-zA-Z0-9_]*\\s*)+\\))(?=\\s*\\.\\s*(?://.*)?$)",
            },
            {
              token: ["keyword.operator", "text", "variable.assignment.final"],
              regex: "(>\\??>)(\\s*)([a-z_][a-zA-Z0-9_]*)(?=\\s*(?:\\[[^\\]\\r\\n]*\\]\\s*)*\\.\\s*(?://.*)?$)",
            },
            { token: "constant.language", regex: "\\b(?:true|false|null)\\b" },
            // `pop Name` の Name は、関数を定義する名前
            { token: ["keyword.control", "text", "entity.name.function"], regex: "\\b(pop)(\\s+)([A-Z][A-Za-z0-9_]*)\\b" },
            { token: "keyword.control", regex: "\\b(?:pop|when|else|as|and|or|not|in)\\b" },
            {
              // 自分で定義した関数（今のファイルの `pop` の名前）は、標準の関数と見分ける
              regex: "\\b[A-Z][A-Za-z0-9_]*\\b",
              onMatch(value) {
                return userFunctionNames.has(value) ? "support.function.user" : "support.function";
              },
            },
            { token: "variable.language", regex: "@" },
            // 式の途中で使う変数（最終代入先と同じ系統の色を薄く）
            { token: "variable.other", regex: "\\b[a-z_][A-Za-z0-9_]*\\b" },
            { token: "constant.numeric", regex: "\\b\\d+(?:\\.\\d+)?\\b" },
            { token: "keyword.operator", regex: ">[?!]?>|::|==|!=|>=|<=|~(?!\\/\\/)[+\\-*\\/%^]|[+\\-*\\/%^><~]" },
            { token: "punctuation.operator", regex: "[.():,\\[\\]{}]" },
          ],
        };
        this.$rules.qqstring = [
          { token: "constant.language.escape", regex: "\\\\." },
          { token: "string", regex: "\\{\\{|\\}\\}" },
          { token: "string.interpolation", regex: "\\{", next: "interpolation" },
          { token: "string", regex: '"', next: "start" },
          { token: "string", regex: '[^"\\\\{}]+' },
          { token: "string", regex: "$", next: "start" },
          { defaultToken: "string" },
        ];
        // {式} の中：コードと同じ規則（コメント・"…"・最終代入先は除く）。`}` で文字列へ戻る
        this.$rules.interpolation = [
          { token: "string.interpolation", regex: "\\}", next: "qqstring" },
          { token: "string", regex: '"(?:\\\\.|[^"\\\\])*"' },
          { token: "string", regex: '\\\'(?:\\\\.|[^\\\'\\\\])*\\\'|`[^`\\n]*`' },
          { token: "keyword.operator", regex: ":(?=\\s*\\d+\\s*\\})" },
          ...this.$rules.start.filter((rule) => !rule.next && !String(rule.token).includes("comment") && !String(rule.token).includes("string") && !String(rule.token).includes("assignment")),
          { token: "text", regex: "$", next: "start" },
        ];
        for (let indent = 0; indent <= 80; indent += 1) {
          this.$rules[`blockComment${indent}`] = [
            { token: "comment", regex: `^(?:[ \\t]{${indent + 1}}.*|[ \\t]*)$`, next: `blockComment${indent}` },
            { token: "text", regex: "(?=.)", next: "start" },
          ];
        }
        this.normalizeRules();
      };
      oop.inherits(PopCornHighlightRules, TextHighlightRules);
      exports.PopCornHighlightRules = PopCornHighlightRules;
    });
    ace.define("ace/mode/popcorn", [
      "require", "exports", "module", "ace/lib/oop", "ace/mode/text",
      "ace/mode/popcorn_highlight_rules",
    ], (require, exports) => {
      const oop = require("ace/lib/oop");
      const TextMode = require("ace/mode/text").Mode;
      const Rules = require("ace/mode/popcorn_highlight_rules").PopCornHighlightRules;
      const Mode = function Mode() { this.HighlightRules = Rules; };
      oop.inherits(Mode, TextMode);
      Mode.prototype.lineCommentStart = "//";
      Mode.prototype.getNextLineIndent = function getNextLineIndent(_state, line, tab) {
        return window.PopCornFormatter ? window.PopCornFormatter.nextLineIndent(line, tab) : this.$getIndent(line);
      };
      Mode.prototype.checkOutdent = function checkOutdent(_state, line, input) {
        return Boolean(window.PopCornFormatter) && /^[:a-z]$/.test(input) && /^\s+$/.test(line);
      };
      Mode.prototype.autoOutdent = function autoOutdent(_state, doc, row) {
        const line = doc.getLine(row);
        if (!window.PopCornFormatter || !window.PopCornFormatter.isBranchLine(line) || row === 0) return;
        const indent = this.$getIndent(line);
        const previous = this.$getIndent(doc.getLine(row - 1));
        if (indent.length && indent.length >= previous.length) {
          const unit = doc.getTabString ? doc.getTabString() : "    ";
          doc.replace({ start: { row, column: 0 }, end: { row, column: indent.length } }, indent.slice(unit.length));
        }
      };
      Mode.prototype.$id = "ace/mode/popcorn";
      exports.Mode = Mode;
    });
  }

  function setupEditor() {
    const source = initialSource();
    if (!window.ace) {
      elements.editor.hidden = true;
      elements.editorFallback.style.display = "block";
      elements.editorFallback.value = source;
      elements.editorFallback.addEventListener("input", onSourceChanged);
      elements.editorFallback.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing || event.shiftKey || !window.PopCornFormatter) return;
        const area = elements.editorFallback;
        const lineStart = area.value.lastIndexOf("\n", area.selectionStart - 1) + 1;
        const indent = window.PopCornFormatter.nextLineIndent(area.value.slice(lineStart, area.selectionStart));
        event.preventDefault();
        area.setRangeText(`\n${indent}`, area.selectionStart, area.selectionEnd, "end");
        onSourceChanged();
      });
      elements.editorFallback.addEventListener("keyup", updateEditorStatus);
      elements.editorFallback.addEventListener("click", updateEditorStatus);
      return;
    }

    defineAceMode();
    ace.config.set("basePath", "https://cdn.jsdelivr.net/npm/ace-builds@1.36.5/src-min-noconflict");
    editor = ace.edit("editor");
    editor.session.setMode("ace/mode/popcorn");
    editor.session.setUseSoftTabs(true);
    editor.session.setTabSize(4);
    editor.session.setUseWrapMode(true);
    editor.setShowPrintMargin(false);
    editor.setOptions({
      fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace",
      fontSize: Number(localStorage.getItem(STORAGE.fontSize)) || 14,
      enableBasicAutocompletion: true,
      enableLiveAutocompletion: true,
      scrollPastEnd: 0.25,
    });
    editor.setValue(source, -1);
    editor.session.on("change", onSourceChanged);
    editor.selection.on("changeCursor", updateEditorStatus);
    updateAceTheme();
    setupFunctionHover();
    installCompleter([]);
  }

  function getSource() {
    return editor ? editor.getValue() : elements.editorFallback.value;
  }

  function setSource(source, options = {}) {
    const config = typeof options === "boolean"
      ? { markChanged: options }
      : options;
    const markChanged = config.markChanged ?? true;
    const focus = config.focus ?? true;
    // 画像や仕様書を見ている間にコードが差し込まれたら、まずコードのファイルへ戻る。
    // 戻らないと、隠れたエディターの中身が画像のファイルへ保存されてしまう。
    if (viewerActive && !config.keepViewer) leaveViewer();
    if (editor) {
      quietChange = true;
      try { editor.setValue(source, -1); } finally { quietChange = false; }
      if (focus) editor.focus();
    } else {
      elements.editorFallback.value = source;
      if (focus) elements.editorFallback.focus();
      onSourceChanged();
    }
    if (!markChanged) sourceChanged = false;
  }

  function announce(message) {
    if (!elements.appStatus) return;
    elements.appStatus.textContent = "";
    requestAnimationFrame(() => {
      elements.appStatus.textContent = message;
    });
  }

  function resizeEditor() {
    requestAnimationFrame(() => editor?.resize());
  }

  function clampNumber(value, minimum, maximum) {
    return Math.min(Math.max(Number(value) || minimum, minimum), maximum);
  }

  function applyWorkspaceSizes({ persist = false } = {}) {
    sidebarWidth = clampNumber(sidebarWidth, 170, Math.max(200, Math.min(560, window.innerWidth - 480)));
    resultHeight = clampNumber(resultHeight, 90, Math.max(120, window.innerHeight - 220));
    document.documentElement.style.setProperty("--workspace-sidebar-width", `${sidebarWidth}px`);
    document.documentElement.style.setProperty("--workspace-result-height", `${resultHeight}px`);
    elements.sidebarResizer?.setAttribute("aria-valuenow", String(Math.round(sidebarWidth)));
    elements.resultResizer?.setAttribute("aria-valuenow", String(Math.round(resultHeight)));
    if (persist) {
      localStorage.setItem(STORAGE.sidebarWidth, String(Math.round(sidebarWidth)));
      localStorage.setItem(STORAGE.resultHeight, String(Math.round(resultHeight)));
    }
    resizeEditor();
  }

  function syncLayoutPresetButtons(activePreset = "") {
    document.querySelectorAll("[data-layout-preset]").forEach((button) => {
      const active = button.dataset.layoutPreset === activePreset;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function applyLayoutPreset(preset) {
    if (compactViewport.matches) {
      if (preset === "learn") {
        closeMobileResultDrawer();
        switchSidePanel("lesson");
        setMobilePane("learn");
      } else if (preset === "try") {
        setMobilePane("code");
        openMobileResultDrawer({ expanded: true });
      } else {
        closeMobileResultDrawer();
        setMobilePane("code", { focus: true });
      }
      closeToolMenu();
      return;
    }

    if (preset === "focus") {
      setSidebarCollapsed(true);
      setResultCollapsed(true);
    } else if (preset === "try") {
      resultHeight = Math.round(window.innerHeight * 0.42);
      applyWorkspaceSizes({ persist: true });
      setSidebarCollapsed(true);
      setResultCollapsed(false);
    } else if (preset === "learn") {
      sidebarWidth = 360;
      applyWorkspaceSizes({ persist: true });
      switchSidePanel("lesson");
      setSidebarCollapsed(false);
      setResultCollapsed(true);
    } else {
      return;
    }
    syncLayoutPresetButtons(preset);
    announce(L(`「${preset === "focus" ? "集中" : preset === "try" ? "試す" : "学ぶ"}」レイアウトにしました`, `Layout: ${preset === "focus" ? "Focus" : preset === "try" ? "Try" : "Learn"}`));
    closeToolMenu();
  }

  function setRunFeedback(kind = "", text = "", timeout = 0) {
    clearTimeout(runFeedbackTimer);
    document.body.dataset.runFeedback = kind;
    elements.runFeedback.textContent = text;
    elements.runFeedback.classList.toggle("visible", Boolean(text));
    if (timeout > 0) {
      runFeedbackTimer = setTimeout(() => {
        document.body.dataset.runFeedback = "";
        elements.runFeedback.classList.remove("visible");
        elements.runFeedback.textContent = "";
      }, timeout);
    }
  }

  function setSidebarCollapsed(collapsed, persist = true) {
    sidebarCollapsed = Boolean(collapsed);
    document.body.classList.toggle("sidebar-collapsed", sidebarCollapsed);
    elements.toggleSidebarButton?.setAttribute("aria-pressed", String(sidebarCollapsed));
    elements.toggleSidebarButton?.setAttribute(
      "aria-label",
      sidebarCollapsed ? L("サンプル棚を開く", "Open the sidebar") : L("サンプル棚を閉じる", "Close the sidebar"),
    );
    if (persist) {
      localStorage.setItem(
        STORAGE.sidebarCollapsed,
        sidebarCollapsed ? "yes" : "no",
      );
    }
    syncLayoutPresetButtons();
    resizeEditor();
  }

  function setResultCollapsed(collapsed, persist = true) {
    resultCollapsed = Boolean(collapsed);
    document.body.classList.toggle("result-collapsed", resultCollapsed);
    elements.toggleResultButton?.setAttribute("aria-pressed", String(resultCollapsed));
    elements.toggleResultButton?.setAttribute(
      "aria-label",
      resultCollapsed ? L("結果棚を開く", "Open the panel") : L("結果棚を閉じる", "Close the panel"),
    );
    if (persist) {
      localStorage.setItem(
        STORAGE.resultCollapsed,
        resultCollapsed ? "yes" : "no",
      );
    }
    if (resultCollapsed && compactViewport.matches) closeMobileResultDrawer();
    syncLayoutPresetButtons();
    resizeEditor();
  }

  function updateMobileResultHeight(height, persist = false) {
    const maximum = Math.max(240, window.innerHeight - 178);
    mobileResultHeight = clampNumber(height, 150, maximum);
    document.documentElement.style.setProperty(
      "--mobile-result-height",
      `${Math.round(mobileResultHeight)}px`,
    );
    if (persist) {
      localStorage.setItem(STORAGE.mobileResultHeight, String(Math.round(mobileResultHeight)));
    }
  }

  function openMobileResultDrawer({ expanded = false } = {}) {
    if (!compactViewport.matches) return;
    mobileResultOpen = true;
    mobileResultExpanded = Boolean(expanded);
    const targetHeight = expanded
      ? Math.min(window.innerHeight * 0.68, window.innerHeight - 178)
      : mobileResultHeight;
    updateMobileResultHeight(targetHeight);
    document.body.classList.add("mobile-result-open");
    document.body.classList.toggle("mobile-result-expanded", mobileResultExpanded);
    elements.resultDrawerHandle?.setAttribute("aria-expanded", String(mobileResultExpanded));
    elements.resultDrawerHandle?.setAttribute(
      "aria-label",
      mobileResultExpanded ? L("結果棚を小さくする", "Shrink the panel") : L("結果棚を広げる", "Expand the panel"),
    );
    applyMobilePaneState();
  }

  function closeMobileResultDrawer({ focusCode = false } = {}) {
    mobileResultOpen = false;
    mobileResultExpanded = false;
    document.body.classList.remove("mobile-result-open", "mobile-result-expanded");
    elements.resultDrawerHandle?.setAttribute("aria-expanded", "false");
    elements.resultDrawerHandle?.setAttribute("aria-label", L("結果棚を広げる", "Expand the panel"));
    applyMobilePaneState({ focus: focusCode });
  }

  function revealResult({ input = false } = {}) {
    setResultCollapsed(false, false);
    if (compactViewport.matches) {
      if (mobilePane === "result") mobilePane = "code";
      openMobileResultDrawer({ expanded: input });
    } else {
      setMobilePane("result");
    }
  }

  function applyMobilePaneState({ focus = false } = {}) {
    document.body.dataset.mobilePane = mobilePane;
    document.querySelectorAll(".mobile-pane-button").forEach((button) => {
      const pane = button.dataset.mobilePane;
      const selected = pane === "result"
        ? mobileResultOpen || mobilePane === "result"
        : pane === mobilePane && !mobileResultOpen;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });

    const compact = compactViewport.matches;
    const panes = {
      learn: document.querySelector(".sidebar"),
      code: document.querySelector(".editor-column"),
      result: document.querySelector(".result-column"),
    };
    Object.entries(panes).forEach(([name, pane]) => {
      if (!pane) return;
      const drawerPane = compact && mobileResultOpen && name === "result";
      const inactive = compact && name !== mobilePane && !drawerPane;
      pane.inert = inactive;
      if (compact) pane.setAttribute("aria-hidden", String(inactive));
      else pane.removeAttribute("aria-hidden");
    });
    if (mobilePane === "code") {
      resizeEditor();
      if (focus && compact) requestAnimationFrame(() => editor?.focus());
    }
  }

  function setMobilePane(pane, options = {}) {
    if (!["learn", "code", "result"].includes(pane)) return;
    if (pane !== "result") closeMobileResultDrawer();
    mobilePane = pane;
    applyMobilePaneState(options);
  }

  function bindWorkspaceResizer(handle, side) {
    if (!handle) return;
    const vertical = side === "result";
    let start = 0;
    let startSize = 0;
    let activePointerId = null;

    const updateSize = (nextSize, persist = false) => {
      if (side === "sidebar") sidebarWidth = nextSize;
      else resultHeight = nextSize;
      syncLayoutPresetButtons();
      applyWorkspaceSizes({ persist });
    };

    handle.addEventListener("pointerdown", (event) => {
      if (compactViewport.matches) return;
      start = vertical ? event.clientY : event.clientX;
      startSize = side === "sidebar" ? sidebarWidth : resultHeight;
      activePointerId = event.pointerId;
      handle.setPointerCapture?.(event.pointerId);
      document.body.classList.add("is-resizing-workspace", vertical ? "is-resizing-y" : "is-resizing-x");
    });
    handle.addEventListener("pointermove", (event) => {
      if (activePointerId !== event.pointerId) return;
      const delta = (vertical ? event.clientY : event.clientX) - start;
      updateSize(startSize + (vertical ? -delta : delta));
    });
    const finishResize = (event) => {
      if (activePointerId !== event.pointerId) return;
      if (handle.hasPointerCapture?.(event.pointerId)) {
        handle.releasePointerCapture?.(event.pointerId);
      }
      activePointerId = null;
      document.body.classList.remove("is-resizing-workspace", "is-resizing-x", "is-resizing-y");
      applyWorkspaceSizes({ persist: true });
    };
    handle.addEventListener("pointerup", finishResize);
    handle.addEventListener("pointercancel", finishResize);
    handle.addEventListener("dblclick", () => updateSize(side === "sidebar" ? 280 : 260, true));
    handle.addEventListener("keydown", (event) => {
      const keys = vertical ? ["ArrowUp", "ArrowDown", "Home"] : ["ArrowLeft", "ArrowRight", "Home"];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      const step = event.shiftKey ? 48 : 16;
      const current = side === "sidebar" ? sidebarWidth : resultHeight;
      const grow = event.key === "ArrowRight" || event.key === "ArrowUp";
      const next = event.key === "Home" ? (side === "sidebar" ? 280 : 260) : current + (grow ? step : -step);
      updateSize(next, true);
    });
  }

  function bindMobileResultDrawer() {
    if (!elements.resultDrawerHandle) return;
    let startY = 0;
    let startHeight = 0;
    let latestRawHeight = 0;
    let moved = false;
    let suppressClick = false;
    let activePointerId = null;

    elements.resultDrawerHandle.addEventListener("pointerdown", (event) => {
      if (!compactViewport.matches || !mobileResultOpen) return;
      startY = event.clientY;
      startHeight = mobileResultHeight;
      latestRawHeight = startHeight;
      moved = false;
      activePointerId = event.pointerId;
      elements.resultDrawerHandle.setPointerCapture?.(event.pointerId);
      document.body.classList.add("is-resizing-result");
    });
    elements.resultDrawerHandle.addEventListener("pointermove", (event) => {
      if (activePointerId !== event.pointerId) return;
      latestRawHeight = startHeight + startY - event.clientY;
      if (Math.abs(event.clientY - startY) > 4) moved = true;
      updateMobileResultHeight(latestRawHeight);
    });
    const finishDrawerResize = (event) => {
      if (activePointerId !== event.pointerId) return;
      if (elements.resultDrawerHandle.hasPointerCapture?.(event.pointerId)) {
        elements.resultDrawerHandle.releasePointerCapture?.(event.pointerId);
      }
      activePointerId = null;
      document.body.classList.remove("is-resizing-result");
      if (moved) {
        suppressClick = true;
        if (latestRawHeight < 120) {
          closeMobileResultDrawer({ focusCode: true });
          return;
        }
        mobileResultExpanded = mobileResultHeight > window.innerHeight * 0.54;
        document.body.classList.toggle("mobile-result-expanded", mobileResultExpanded);
        elements.resultDrawerHandle.setAttribute(
          "aria-expanded",
          String(mobileResultExpanded),
        );
        localStorage.setItem(
          STORAGE.mobileResultHeight,
          String(Math.round(mobileResultHeight)),
        );
      }
    };
    elements.resultDrawerHandle.addEventListener("pointerup", finishDrawerResize);
    elements.resultDrawerHandle.addEventListener("pointercancel", finishDrawerResize);
    elements.resultDrawerHandle.addEventListener("click", () => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      openMobileResultDrawer({ expanded: !mobileResultExpanded });
    });
    elements.closeResultDrawerButton?.addEventListener("click", () =>
      closeMobileResultDrawer({ focusCode: true }));
  }

  function closeToolMenu() {
    if (elements.moreTools) elements.moreTools.open = false;
  }

  function updateEditorStatus() {
    const source = getSource();
    let row = 0;
    let column = 0;
    if (editor) {
      ({ row, column } = editor.getCursorPosition());
    } else {
      const before = source.slice(0, elements.editorFallback.selectionStart);
      const lines = before.split("\n");
      row = lines.length - 1;
      column = lines.at(-1).length;
    }
    elements.cursorStatus.textContent = L(`行 ${row + 1}, 列 ${column + 1}`, `Ln ${row + 1}, Col ${column + 1}`);
    elements.characterStatus.textContent = L(`${source.length} 文字`, `${source.length} chars`);
  }

  let quietChange = false;

  // 保存していない変更があるファイル → 最後に保存したときの中身。
  // 自動では保存しない。Ctrl+S（保存ボタン）で保存するまで、ブラウザーに残るのは保存した中身だけ。
  const unsaved = new Map();

  function markTabDirty(path, on) {
    const tab = [...elements.editorTabs.querySelectorAll("[data-tab]")].find((el) => el.dataset.tab === path);
    tab?.classList.toggle("dirty", on);
    const close = tab?.querySelector(".etab-close");
    if (close) close.dataset.tip = on ? L("保存していない変更があります（Ctrl+S で保存）", "Unsaved changes (Ctrl+S to save)") : L("閉じる", "Close");
  }

  function setDirty(on) {
    markTabDirty(activeFile, on);
    if (elements.saveFileButton) elements.saveFileButton.disabled = !on;
    elements.saveStatus.textContent = on ? L("未保存", "Unsaved") : L("保存済み", "Saved");
  }

  // 今のエディターの中身が、最後に保存した中身と違うかどうかで、未保存の印を付けたり外したりする
  function trackUnsaved() {
    if (!editorOwnsFile() || files[activeFile] === undefined) return;
    const saved = unsaved.has(activeFile) ? unsaved.get(activeFile) : files[activeFile];
    const now = getSource();
    if (now === saved) unsaved.delete(activeFile);
    else if (!unsaved.has(activeFile)) unsaved.set(activeFile, saved ?? "");
    setDirty(unsaved.has(activeFile));
  }

  // path を保存する（今のファイルならエディターの中身を）。印を外して、ブラウザーへ書く
  function saveFiles(paths) {
    if (editorOwnsFile()) files[activeFile] = getSource();
    paths.forEach((path) => unsaved.delete(path));
    const ok = persistFiles();
    paths.forEach((path) => markTabDirty(path, false));
    setDirty(unsaved.has(activeFile));
    return ok;
  }

  // 閉じる前に、保存していないファイルがあれば「保存する／保存しない／キャンセル」を聞く
  async function confirmUnsaved(paths) {
    if (editorOwnsFile() && files[activeFile] !== undefined) trackUnsaved();
    const dirty = paths.filter((path) => unsaved.has(path));
    if (!dirty.length) return true;
    const message = dirty.length === 1
      ? L(`「${baseOf(dirty[0])}」の変更を保存しますか？`, `Save changes to "${baseOf(dirty[0])}"?`)
      : L(`${dirty.length} 個のファイルの変更を保存しますか？`, `Save changes to ${dirty.length} files?`);
    const detail = L("保存しないと、変更は失われます", "Your changes will be lost if you don't save them");
    const choice = window.PopShell?.choose
      ? await window.PopShell.choose({ message, detail, choices: [
        { value: "cancel", label: L("キャンセル", "Cancel") },
        { value: "discard", label: L("保存しない", "Don't Save") },
        { value: "save", label: L("保存する", "Save"), primary: true },
      ] })
      : (window.confirm(message) ? "save" : "discard");
    if (choice === "save") { saveFiles(dirty); return true; }
    if (choice === "discard") {
      dirty.forEach((path) => { files[path] = unsaved.get(path); unsaved.delete(path); });
      if (dirty.includes(activeFile) && editorOwnsFile()) setSource(files[activeFile], { markChanged: false, focus: false });
      persistFiles();
      return true;
    }
    return false;
  }

  let userFunctionTimer = 0;
  function onSourceChanged() {
    sourceChanged = true;
    updateEditorStatus();
    clearTimeout(userFunctionTimer);
    userFunctionTimer = setTimeout(refreshUserFunctionNames, 250);
    trackUnsaved();
    scheduleAnalysis();
  }

  function scheduleAnalysis() {
    clearTimeout(analysisTimer);
    if (!runtimeReady || running || viewerActive) return;
    analysisTimer = setTimeout(() => {
      const requestId = ++analysisSequence;
      latestAnalysis = requestId;
      worker.postMessage({ type: "analyze", source: getSource(), requestId });
    }, 550);
  }

  function setRuntimeStatus(kind, text) {
    elements.runtimeStatus.dataset.runtimeState = kind;
    elements.runtimeStatus.dataset.tip = text;
    elements.runtimeStatus.removeAttribute("title");
    if (kind !== "loading") announce(text);
  }

  function createWorker() {
    runtimeReady = false;
    if (terminalMode === "repl") {
      // 実行環境を作り直すと，REPL で作った変数は消える
      setTerminalMode("shell");
    }
    elements.runButton.disabled = true;
    elements.checkLessonButton.disabled = true;
    setRuntimeStatus("loading", L("実行環境を準備しています", "Preparing the runtime"));
    worker = new Worker(new URL(`playground-worker.js${EN ? "?lang=en" : ""}`, APP_ROOT));
    worker.addEventListener("message", handleWorkerMessage);
    worker.addEventListener("error", (event) => {
      finishRun();
      setRuntimeStatus("error", L("実行環境を開始できません", "Could not start the runtime"));
      showDiagnostics([event.message || L("Web Worker の起動に失敗しました", "The Web Worker failed to start")]);
    });
  }

  function handleWorkerMessage(event) {
    const message = event.data ?? {};
    if (message.type === "ready") {
      runtimeReady = true;
      elements.runButton.disabled = false;
      setRuntimeStatus("ready", L("現行 Python 実装に接続済み", "Connected to the Python implementation"));
      setRunFeedback("ready", L("準備完了", "Ready"), 1200);
      runtimeNames = [...new Set([
        ...(message.builtins ?? []),
        ...(message.specialForms ?? []),
        ...(message.keywords ?? []),
      ])];
      lessons = message.lessons ?? [];
      if (message.gallery?.length) {
        galleryLoaded = true;
        examples = message.gallery;
        seedSamples();
        renderExamples();
      }
      worker.postMessage({ type: "migrate-files", files: textFilesOnly() });
      lessonIndex = Math.min(Math.max(0, lessonIndex), Math.max(0, lessons.length - 1));
      completedLessons = new Set(
        [...completedLessons].filter((id) => lessons.some((lesson) => lesson.id === id)),
      );
      installCompleter(runtimeNames);
      renderLesson();
      scheduleAnalysis();
      return;
    }
    if (message.type === "migrated-files") {
      const changed = Object.keys(message.files ?? {}).filter((path) => typeof files[path] === "string");
      if (!changed.length) return;
      try {
        if (!localStorage.getItem(BLOCK_BACKUP_KEY)) localStorage.setItem(BLOCK_BACKUP_KEY, localStorage.getItem(FS_KEY) || "");
      } catch {}
      changed.forEach((path) => { files[path] = message.files[path]; });
      if (changed.includes(activeFile) && editorOwnsFile()) setSource(files[activeFile], { markChanged: false, focus: false });
      persistFiles();
      showToast(L(`保存してあった ${changed.length} 個のコードの { } ブロックを、新しい書き方（: と字下げ）に直しました`, `Rewrote the { } blocks in ${changed.length} saved files to the new style (: and indentation)`));
      return;
    }
    if (message.type === "boot-error") {
      setRuntimeStatus("error", L("実行環境の読み込みに失敗", "Failed to load the runtime"));
      setRunFeedback("error", L("準備できませんでした", "Not ready"), 2600);
      showDiagnostics([message.message]);
      return;
    }
    if (message.type === "stream") {
      terminalWrite(message.text, message.channel === "stderr" ? "term-error" : "");
      return;
    }
    if (message.type === "command-result" || message.type === "repl-result") {
      handleCommandResult(message);
      return;
    }
    if (message.type === "input") {
      // Input は，出力の下のコマンドの行で受け取る
      currentInputId = message.id;
      setCommandPrompt(message.prompt || L("入力", "Input"), { input: true });
      setRunFeedback("waiting", L("入力待ち", "Waiting for input"));
      revealResult({ input: true });
      selectResultTab("output");
      focusCommandInput();
      return;
    }
    if (message.type === "analysis" && message.requestId === latestAnalysis) {
      currentAst = message.ast;
      showDiagnostics(message.diagnostics ?? [], message.warnings ?? []);
      renderAst(currentAst);
      return;
    }
    if (message.type === "source-validation") {
      const pending = sourceValidationRequests.get(message.requestId);
      if (pending) {
        sourceValidationRequests.delete(message.requestId);
        clearTimeout(pending.timeout);
        pending.resolve({ ok: message.ok === true, error: message.error || "" });
      }
      return;
    }
    if (message.type === "program-preflight") {
      const pending = programPreflightRequests.get(message.requestId);
      if (pending) {
        programPreflightRequests.delete(message.requestId);
        clearTimeout(pending.timeout);
        pending.resolve({
          ok: message.ok === true,
          result: message.result,
          output: String(message.output || ""),
          error: message.error || "",
        });
      }
      return;
    }
    if (message.type === "result") {
      currentAst = message.ast;
      renderAst(currentAst);
      showDiagnostics(message.ok ? [] : [message.error]);
      track(message.ok ? "pc_ok" : "pc_error", message.elapsedMs < 50 ? "<50ms" : message.elapsedMs < 500 ? "<500ms" : message.elapsedMs < 3000 ? "<3s" : "3s+");
      if (message.ok) {
        elements.runState.textContent = L("完了", "Done");
        setRunFeedback(
          "success",
          message.tests ? L(`テスト ${message.tests.total} 件すべて成功`, `All ${message.tests.total} tests passed`) : L("できました", "Done"),
          1800,
        );
        if (message.lesson) handleLessonResult(message.lesson);
        else if (
          currentLesson()?.dynamic &&
          activeLessonId === currentLesson()?.id &&
          currentSidePanel === "lesson"
        ) {
          evaluateAiLesson(message.result);
        }
      } else {
        appendOutput(localizeError(message.error), true);
        elements.runState.textContent = L("エラー", "Error");
        setRunFeedback("error", L("確認が必要です", "Check the error"), 2600);
        if (!message.tests) selectResultTab("diagnostics");
        if (activeLessonId && currentSidePanel === "lesson") {
          recordLearning("failure", activeLessonId, localizeError(message.error));
          askRobot("runtime_error", {
            extra: `実行エラー:\n${localizeError(message.error)}`,
            fallback: explainLessonError(message.error),
          });
        }
      }
      elements.runTime.textContent = `${message.elapsedMs ?? 0} ms`;
      announce(message.ok ? L("実行が完了しました", "Run finished") : L("実行でエラーが見つかりました", "The run hit an error"));
      finishRun();
    }
  }

  function installCompleter(names) {
    if (!editor || !window.ace) return;
    try {
      ace.require("ace/ext/language_tools");
      editor.completers = [{
        getCompletions(_editor, _session, _position, _prefix, callback) {
          const own = userFunctionDefinitions();
          const ownNames = new Set(own.map((definition) => definition.name));
          callback(null, [
            ...own.map((definition) => ({
              caption: definition.name,
              value: definition.name,
              meta: L("自分の関数", "your function"),
              docText: userFunctionDocText(definition),
              score: 1100,
            })),
            ...names.filter((name) => !ownNames.has(name)).map((name) => ({
              caption: name,
              value: name,
              meta: /^[A-Z]/.test(name) ? L("PopCorn 処理", "PopCorn process") : L("予約語", "keyword"),
              score: 1000,
            })),
          ]);
        },
      }];
    } catch {
    }
  }

  // 今のファイルにある `pop` の定義（関数の説明つき）。同じ文章なら読み直さない。
  let userFunctionCache = { source: null, definitions: [] };
  function userFunctionDefinitions() {
    const source = getSource();
    if (userFunctionCache.source !== source) {
      const definitions = window.PopCornFormatter?.findFunctionDefinitions?.(source) || [];
      userFunctionCache = { source, definitions };
    }
    return userFunctionCache.definitions;
  }

  // 色分けで「自分の関数」を見分けるための名前の集まり。定義が変わったら色分けをやり直す
  function refreshUserFunctionNames() {
    if (!editor) return;
    const names = new Set(userFunctionDefinitions().map((definition) => definition.name));
    if (names.size === userFunctionNames.size && [...names].every((name) => userFunctionNames.has(name))) return;
    userFunctionNames = names;
    editor.session.bgTokenizer.start(0);
  }

  function userFunctionDocText(definition) {
    const lines = [window.PopCornFormatter.functionSignature(definition)];
    if (definition.doc) lines.push("", definition.doc);
    const processParams = definition.params.filter((param) => param.process).map((param) => param.name);
    if (processParams.length) lines.push("", L(`処理引数: ${processParams.join("，")}（丸括弧の式か : のブロックで渡す）`, `Process arguments: ${processParams.join(", ")} (pass an expression in parentheses or a : block)`));
    lines.push("", L(`${definition.line + 1} 行目で定義`, `Defined on line ${definition.line + 1}`));
    return lines.join("\n");
  }

  // エディタの中で，自分の関数の名前にマウスを乗せると，その説明を出す。
  function setupFunctionHover() {
    if (!editor) return;
    const tip = document.createElement("div");
    tip.className = "caption-tip code-tip";
    tip.setAttribute("role", "tooltip");
    document.body.appendChild(tip);
    let showTimer = 0;
    let shownKey = "";

    function hide() {
      clearTimeout(showTimer);
      tip.classList.remove("visible");
      shownKey = "";
    }

    function wordAt(row, column) {
      const line = editor.session.getLine(row);
      const pattern = /[A-Za-z_][A-Za-z0-9_]*/g;
      let match;
      while ((match = pattern.exec(line))) {
        if (column >= match.index && column < match.index + match[0].length) {
          return { word: match[0], start: match.index };
        }
      }
      return null;
    }

    function show(definition, row, start) {
      tip.replaceChildren();
      const signature = document.createElement("code");
      signature.className = "code-tip-signature";
      signature.textContent = window.PopCornFormatter.functionSignature(definition);
      tip.appendChild(signature);
      const body = userFunctionDocText(definition).split("\n").slice(1).join("\n").replace(/\n\n/g, "\n").trim();
      if (body) {
        const text = document.createElement("div");
        text.className = "code-tip-doc";
        text.textContent = body;
        tip.appendChild(text);
      }
      tip.style.left = "0px";
      tip.style.top = "0px";
      tip.classList.add("visible");
      const anchor = editor.renderer.textToScreenCoordinates(row, start);
      const lineHeight = editor.renderer.lineHeight || 18;
      const box = tip.getBoundingClientRect();
      const margin = 8;
      const left = Math.max(margin, Math.min(anchor.pageX, window.innerWidth - box.width - margin));
      let top = anchor.pageY + lineHeight + 4;
      if (top + box.height > window.innerHeight - margin) top = Math.max(margin, anchor.pageY - box.height - 4);
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    }

    editor.on("mousemove", (event) => {
      const position = event.getDocumentPosition();
      const screen = editor.renderer.textToScreenCoordinates(position.row, position.column);
      // 行の終わりより右にマウスがあるときは出さない
      if (event.clientX > screen.pageX + (editor.renderer.characterWidth || 8)) { hide(); return; }
      const found = wordAt(position.row, position.column);
      const token = found && editor.session.getTokenAt(position.row, found.start + 1);
      if (!found || /comment|string/.test(token?.type || "")) { hide(); return; }
      const definition = userFunctionDefinitions().find((candidate) => candidate.name === found.word);
      if (!definition) { hide(); return; }
      const key = `${position.row}:${found.start}:${found.word}`;
      if (key === shownKey) return;
      clearTimeout(showTimer);
      tip.classList.remove("visible");
      shownKey = key;
      showTimer = setTimeout(() => show(definition, position.row, found.start), 300);
    });
    editor.container.addEventListener("mouseleave", hide);
    editor.on("change", hide);
    editor.container.addEventListener("wheel", hide, { passive: true });
    editor.on("blur", hide);
    document.addEventListener("keydown", (event) => { if (event.key === "Escape") hide(); });
  }

  function loadSecrets() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE.secrets) || "{}");
      if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
      return Object.fromEntries(
        Object.entries(stored).filter(([name, value]) => SECRET_NAME.test(name) && typeof value === "string"),
      );
    } catch {
      return {};
    }
  }

  function saveSecrets(secrets) {
    if (Object.keys(secrets).length) localStorage.setItem(STORAGE.secrets, JSON.stringify(secrets));
    else localStorage.removeItem(STORAGE.secrets);
  }

  function setSecret(name, value) {
    const key = String(name || "").trim();
    if (!SECRET_NAME.test(key)) throw new Error(L("名前は英字・数字・_ だけで，数字から始めない", "Use only letters, digits and _, and do not start with a digit"));
    const secrets = loadSecrets();
    secrets[key] = String(value ?? "");
    saveSecrets(secrets);
  }

  function removeSecret(name) {
    const secrets = loadSecrets();
    delete secrets[name];
    saveSecrets(secrets);
  }

  // コードに秘密の値がそのまま書かれていたら，共有やコピーで漏れる前に知らせる
  function secretWrittenInSource(source) {
    return Object.entries(loadSecrets()).find(([, value]) => value.length >= 6 && source.includes(value))?.[0] ?? null;
  }

  function startRun() {
    if (!runtimeReady || running) return;
    if (viewerActive) { showToast(activeFile === SPEC_FILE ? L("仕様書は、実行できません", "The specification can't be run") : L("画像やバイナリのファイルは、実行できません", "Images and binary files can't be run")); return; }
    track("pc_run", currentSidePanel === "lesson" && activeLessonId ? "lesson" : String(activeFile || "").startsWith("samples/") ? "sample" : "own");
    running = true;
    document.body.classList.add("is-running");
    sourceChanged = false;
    clearTimeout(analysisTimer);
    elements.runButton.disabled = true;
    elements.stopButton.disabled = false;
    terminalWrite(`${elements.commandPrompt.textContent} popcorn ${shellQuote(String(activeFile || ""))}`.trim(), "term-command");
    setCommandPrompt("", { input: false });
    elements.commandForm.classList.add("is-busy");
    elements.runState.textContent = L("実行中", "Running");
    elements.runTime.textContent = L("計測中…", "Timing…");
    setRunFeedback("running", L("実行中…", "Running…"));
    if (activeLessonId && currentSidePanel === "lesson") {
      setRobotMood("thinking");
    }
    revealResult();
    selectResultTab("output");
    announce(L("実行を開始しました", "Run started"));
    elements.checkLessonButton.disabled = true;
    const source = getSource();
    const runFiles = { ...files };
    if (editorOwnsFile()) runFiles[activeFile] = source;
    const leaked = secretWrittenInSource(source);
    if (leaked) showToast(L(`秘密の値 ${leaked} がコードに書かれています。"${leaked}" >> Env で読もう`, `The secret ${leaked} is written in your code. Read it with "${leaked}" >> Env instead`));
    worker.postMessage({
      type: "run",
      source,
      secrets: loadSecrets(),
      path: files[activeFile] !== undefined ? activeFile : null,
      files: runFiles,
      lessonId:
        currentSidePanel === "lesson" && !currentLesson()?.dynamic
          ? activeLessonId
          : null,
    });
  }

  function stopRun() {
    if (!worker) return;
    track("pc_stop");
    worker.terminate();
    worker = null;
    currentInputId = null;
    terminalWrite("^C", "term-error");
    elements.runState.textContent = L("停止", "Stopped");
    elements.runTime.textContent = "— ms";
    setRunFeedback("stopped", L("停止しました", "Stopped"), 1800);
    setRobotMood("encourage", 1800);
    finishRun();
    createWorker();
  }

  function finishRun() {
    running = false;
    finishCommand();
    document.body.classList.remove("is-running");
    elements.stopButton.disabled = true;
    elements.runButton.disabled = !runtimeReady;
    elements.checkLessonButton.disabled =
      !runtimeReady || !activeLessonId || currentSidePanel !== "lesson";
    if (sourceChanged) scheduleAnalysis();
  }

  // ---- ターミナル（コマンドライン）----------------------------------------
  // CLI の popcorn コマンドと同じ使い方で，Playground のファイルを動かす。
  // popcorn に続く引数は Python 側（popcorn_lang/playground_cli.py）が CLI と同じ argparse で読む。
  const HISTORY_KEY = "popcorn.playground.history.v1";
  const POPCORN_OPTIONS = ["test", "--ast", "--migrate", "--version", "--help"];
  let commandHistory = [];
  try {
    commandHistory = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]")
      .filter((item) => typeof item === "string").slice(-100);
  } catch {}
  let historyIndex = commandHistory.length;
  let historyDraft = "";
  let replPrompt = ">>";

  function scrollTerminal() {
    elements.outputPanel.scrollTop = elements.outputPanel.scrollHeight;
  }

  function terminalWrite(text, className = "") {
    const span = document.createElement("span");
    if (className) span.className = className;
    span.textContent = String(text ?? "").replace(/\n$/, "");
    elements.terminalLog.append(span);
    while (elements.terminalLog.childNodes.length > 3000) elements.terminalLog.firstChild.remove();
    scrollTerminal();
  }

  function shellQuote(word) {
    return /^[\w./@:+-]+$/.test(word) ? word : `"${word.replace(/(["\\])/g, "\\$1")}"`;
  }

  function textWidth(text) {
    return [...text].reduce((total, char) => total + (char.codePointAt(0) > 0xff ? 2 : 1), 0);
  }

  function terminalUsage() {
    const file = "main.pop";
    const rows = [
      [`popcorn ${file} a b`, L(`${file} を実行する（Args は ["a", "b"]）`, `run ${file} (Args is ["a", "b"])`)],
      [L("popcorn test [フォルダー]", "popcorn test [folder]"), L("_test.pop のファイルの、名前が Test で始まる関数をテストとして実行する", "run functions named Test… in _test.pop files as tests")],
      [`popcorn --ast ${file}`, L("構文木を JSON で表示する", "print the syntax tree as JSON")],
      [`popcorn --migrate ${file}`, L("古い { } ブロックを : と字下げに書きかえる", "rewrite old { } blocks to : and indentation")],
      ["popcorn --version", L("版を表示する", "print the version")],
      ["popcorn", L("REPL を始める（:quit で終わる）", "start the REPL (:quit to leave)")],
      ["ls / cd / pwd", L("ファイルの一覧・フォルダーの移動・いまのフォルダー", "list, change and show folders")],
      ["mkdir / touch", L("フォルダー・空のファイルを作る", "make a folder or an empty file")],
      ["rm [-r] / mv / cp [-r]", L("消す・動かす（名前を変える）・写す", "remove, move (rename) and copy")],
      ["cat / open", L("中身を表示する・エディターで開く", "print a file or open it in the editor")],
      [L("echo 文字 > ファイル", "echo text > file"), L("ファイルに書く（>> で追記）", "write to a file (>> appends)")],
      ["clear", L("画面を消す（Ctrl+L）", "clear the screen (Ctrl+L)")],
    ];
    const width = Math.max(...rows.map(([command]) => textWidth(command)));
    return rows.map(([command, text]) => `  ${command}${" ".repeat(width - textWidth(command) + 2)}${text}`).join("\n");
  }

  function setCommandPrompt(label, { input = false } = {}) {
    elements.commandPrompt.textContent = label;
    elements.commandForm.classList.toggle("is-input", input);
    elements.commandInput.placeholder = input
      ? L("入力して Enter", "Type and press Enter")
      : terminalMode === "repl"
        ? L("PopCorn の文（:quit で終わる）", "PopCorn statement (:quit to leave)")
        : L("popcorn ファイル 引数…", "popcorn file args…");
  }

  function setTerminalMode(mode) {
    terminalMode = mode;
    replPrompt = ">>";
    setCommandPrompt(mode === "repl" ? replPrompt : shellPrompt());
  }

  function focusCommandInput() {
    if (currentResultTab !== "output") return;
    requestAnimationFrame(() => elements.commandInput.focus({ preventScroll: true }));
  }

  function openTerminal() {
    setResultCollapsed(false);
    selectResultTab("output");
    if (compactViewport.matches) openMobileResultDrawer({ expanded: true });
    else setMobilePane("result");
    if (!running) setCommandPrompt(terminalMode === "repl" ? replPrompt : shellPrompt());
    focusCommandInput();
  }

  // シェルと同じように，空白で区切る。"…" と '…' の中の空白は区切らない。
  function splitCommandLine(line) {
    const words = [];
    let word = "";
    let started = false;
    let quote = "";
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (quote) {
        if (char === quote) quote = "";
        else if (char === "\\" && quote === '"' && /["\\]/.test(line[index + 1] ?? "")) word += line[++index];
        else word += char;
        continue;
      }
      if (char === '"' || char === "'") { quote = char; started = true; continue; }
      if (char === "\\" && index + 1 < line.length) { word += line[++index]; started = true; continue; }
      if (/\s/.test(char)) {
        if (started) words.push(word);
        word = "";
        started = false;
        continue;
      }
      word += char;
      started = true;
    }
    if (quote) return { error: L(`引用符 ${quote} が閉じていない`, `unclosed quote ${quote}`) };
    if (started) words.push(word);
    return { words };
  }

  // ターミナルのいまのフォルダー（"" はいちばん上）
  let terminalCwd = "";
  const shellPrompt = () => (terminalCwd ? `${terminalCwd} $` : "$");
  const SHELL_COMMANDS = ["popcorn", "ls", "cd", "pwd", "mkdir", "touch", "rm", "mv", "cp", "cat", "echo", "open", "clear", "help"];

  // "a/../b" や "/x" を，Playground のパス（先頭の / なし）にする。いちばん上より上へは出ない。
  function resolvePath(target, base = terminalCwd) {
    const raw = String(target ?? "");
    const parts = raw.startsWith("/") ? [] : base.split("/").filter(Boolean);
    raw.split("/").forEach((part) => {
      if (!part || part === ".") return;
      if (part === "..") parts.pop();
      else parts.push(part);
    });
    return parts.join("/");
  }

  const isDirectory = (path) => path === "" || isFolder(path);
  const fileText = (path) => (path === activeFile && editorOwnsFile() ? getSource() : files[path]);

  function knownPaths() {
    const paths = new Set(Object.keys(files));
    allFolders().forEach((folder) => paths.add(`${folder}/`));
    return [...paths].sort();
  }

  function listDirectory(target) {
    const folder = resolvePath(target);
    if (!isDirectory(folder)) return files[folder] !== undefined ? [baseOf(folder)] : null;
    const prefix = folder ? `${folder}/` : "";
    const children = new Set();
    knownPaths().forEach((path) => {
      if (!path.startsWith(prefix) || path === prefix) return;
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf("/");
      children.add(slash === -1 ? rest : rest.slice(0, slash + 1));
    });
    return [...children].sort((a, b) => (b.endsWith("/") - a.endsWith("/")) || a.localeCompare(b));
  }

  function completeCommandLine() {
    const input = elements.commandInput;
    const before = input.value.slice(0, input.selectionStart);
    const after = input.value.slice(input.selectionEnd);
    const match = /(\S*)$/.exec(before);
    const partial = match[1].replace(/^["']/, "");
    if (!before.trim() || terminalMode === "repl") return; // 何も打っていないときは補完しない
    const words = before.trim().split(/\s+/);
    const first = words.length <= 1 && !/\s$/.test(before);
    let candidates;
    if (first) {
      candidates = SHELL_COMMANDS.filter((name) => name.startsWith(partial));
    } else {
      // いまのフォルダーから見た名前で補完する
      const slash = partial.lastIndexOf("/");
      const dirPart = slash === -1 ? "" : partial.slice(0, slash + 1);
      const children = listDirectory(dirPart || ".") || [];
      candidates = [
        ...(words[0] === "popcorn" ? POPCORN_OPTIONS : []),
        ...children.map((name) => dirPart + name),
      ].filter((candidate) => candidate.startsWith(partial));
    }
    if (!candidates.length) return;
    let common = candidates[0];
    candidates.forEach((candidate) => {
      while (!candidate.startsWith(common)) common = common.slice(0, -1);
    });
    if (candidates.length > 1 && common === partial) {
      terminalWrite(`${elements.commandPrompt.textContent} ${input.value}`, "term-command");
      terminalWrite(candidates.join("  "), "term-note");
      return;
    }
    const unique = candidates.length === 1;
    const completed = unique && !common.endsWith("/") ? `${shellQuote(common)} ` : (/[\s"'\\]/.test(common) ? shellQuote(common) : common);
    const head = before.slice(0, before.length - match[1].length);
    input.value = `${head}${completed}${after}`;
    const caret = head.length + completed.length;
    input.setSelectionRange(caret, caret);
  }

  // エクスプローラーやエディターを，ファイルの変更に合わせる
  function afterFileChange({ reopen = false } = {}) {
    if (!openTabs.length || !openTabs.some((path) => files[path] !== undefined || path === SPEC_FILE)) {
      if (!Object.keys(files).length) files["main.pop"] = "";
      openTabs = [Object.keys(files)[0]];
    }
    openTabs = openTabs.filter((path) => files[path] !== undefined || path === SPEC_FILE);
    if (activeFile !== SPEC_FILE && files[activeFile] === undefined) {
      activeFile = openTabs[0];
      selected = activeFile;
      showFile(activeFile);
    } else if (reopen && activeFile !== SPEC_FILE && editorOwnsFile()) {
      setSource(files[activeFile], { markChanged: false, focus: false });
    }
    persistFiles();
    renderExplorer();
  }

  function splitFlags(words) {
    const flags = new Set();
    const names = [];
    let ended = false;
    words.forEach((word) => {
      if (!ended && word === "--") ended = true;
      else if (!ended && /^-[a-zA-Z]+$/.test(word)) [...word.slice(1)].forEach((flag) => flags.add(flag));
      else names.push(word);
    });
    return { flags, names };
  }

  const shellError = (command, ja, en) => terminalWrite(`${command}: ${L(ja, en)}`, "term-error");

  function makeFolder(path) {
    let current = path;
    while (current) {
      if (!folders.includes(current)) folders.push(current);
      current = parentOf(current);
    }
  }

  function copyInto(from, to) {
    if (isFolder(from)) {
      makeFolder(to);
      Object.keys(files).filter((path) => path.startsWith(`${from}/`)).forEach((path) => { files[to + path.slice(from.length)] = files[path]; });
      allFolders().filter((path) => path.startsWith(`${from}/`)).forEach((path) => makeFolder(to + path.slice(from.length)));
    } else {
      files[to] = fileText(from);
    }
  }

  // シェルの組み込みコマンド。ファイルはこのブラウザーの中だけにある
  const SHELL = {
    clear() { elements.terminalLog.replaceChildren(); },
    cls() { SHELL.clear(); },
    help() { terminalWrite(terminalUsage(), "term-note"); },
    pwd() { terminalWrite(`/${terminalCwd}`); },
    cd(args) {
      const target = resolvePath(args[0] ?? "/");
      if (!isDirectory(target)) { shellError("cd", `'${args[0]}' というフォルダーはない`, `no folder named '${args[0]}'`); return; }
      terminalCwd = target;
      setCommandPrompt(shellPrompt());
    },
    ls(args) {
      const { names } = splitFlags(args);
      const targets = names.length ? names : ["."];
      targets.forEach((target) => {
        const children = listDirectory(target);
        if (!children) { shellError("ls", `'${target}' というファイルもフォルダーもない`, `no file or folder named '${target}'`); return; }
        if (targets.length > 1) terminalWrite(`${target}:`, "term-note");
        if (children.length) terminalWrite(children.join("  "));
      });
    },
    dir(args) { SHELL.ls(args); },
    mkdir(args) {
      const { names } = splitFlags(args);
      if (!names.length) { shellError("mkdir", "作るフォルダーの名前を書く", "name a folder"); return; }
      names.forEach((name) => {
        const path = resolvePath(name);
        if (!path || files[path] !== undefined) { shellError("mkdir", `'${name}' はもうある`, `'${name}' already exists`); return; }
        makeFolder(path);
      });
      afterFileChange();
    },
    touch(args) {
      if (!args.length) { shellError("touch", "作るファイルの名前を書く", "name a file"); return; }
      args.forEach((name) => {
        const path = resolvePath(name);
        if (!path || isFolder(path)) { shellError("touch", `'${name}' はフォルダーだ`, `'${name}' is a folder`); return; }
        if (files[path] === undefined) files[path] = "";
      });
      afterFileChange();
    },
    rm(args) {
      const { flags, names } = splitFlags(args);
      if (!names.length) { shellError("rm", "消すファイルの名前を書く", "name a file"); return; }
      if (editorOwnsFile()) files[activeFile] = getSource();
      names.forEach((name) => {
        const path = resolvePath(name);
        if (!path) { shellError("rm", "いちばん上のフォルダーは消せない", "can't remove the top folder"); return; }
        if (isFolder(path)) {
          if (!flags.has("r")) { shellError("rm", `'${name}' はフォルダーだ（中身ごと消すときは rm -r）`, `'${name}' is a folder (use rm -r)`); return; }
          const doomed = (p) => p === path || p.startsWith(`${path}/`);
          Object.keys(files).filter(doomed).forEach((p) => delete files[p]);
          folders = folders.filter((p) => !doomed(p));
          expanded = expanded.filter((p) => !doomed(p));
          if (doomed(terminalCwd)) { terminalCwd = parentOf(path); setCommandPrompt(shellPrompt()); }
        } else if (files[path] !== undefined) {
          delete files[path];
        } else if (!flags.has("f")) {
          shellError("rm", `'${name}' というファイルはない`, `no file named '${name}'`);
        }
      });
      afterFileChange();
    },
    mv(args) {
      const { names } = splitFlags(args);
      if (names.length < 2) { shellError("mv", "mv 元 先 の形で書く", "usage: mv from to"); return; }
      const to = resolvePath(names[names.length - 1]);
      const sources = names.slice(0, -1);
      if (sources.length > 1 && !isDirectory(to)) { shellError("mv", `'${names[names.length - 1]}' というフォルダーはない`, `no folder named '${names[names.length - 1]}'`); return; }
      sources.forEach((name) => {
        const from = resolvePath(name);
        if (!from || (files[from] === undefined && !isFolder(from))) { shellError("mv", `'${name}' はない`, `no file or folder named '${name}'`); return; }
        const target = isDirectory(to) ? joinPath(to, baseOf(from)) : to;
        if (!isDirectory(parentOf(target))) makeFolder(parentOf(target));
        relocate(from, target);
      });
      afterFileChange();
    },
    cp(args) {
      const { flags, names } = splitFlags(args);
      if (names.length < 2) { shellError("cp", "cp 元 先 の形で書く", "usage: cp from to"); return; }
      const to = resolvePath(names[names.length - 1]);
      const sources = names.slice(0, -1);
      if (sources.length > 1 && !isDirectory(to)) { shellError("cp", `'${names[names.length - 1]}' というフォルダーはない`, `no folder named '${names[names.length - 1]}'`); return; }
      if (editorOwnsFile()) files[activeFile] = getSource();
      sources.forEach((name) => {
        const from = resolvePath(name);
        if (isFolder(from) && !flags.has("r")) { shellError("cp", `'${name}' はフォルダーだ（中身ごと写すときは cp -r）`, `'${name}' is a folder (use cp -r)`); return; }
        if (!from || (files[from] === undefined && !isFolder(from))) { shellError("cp", `'${name}' はない`, `no file or folder named '${name}'`); return; }
        const target = isDirectory(to) ? joinPath(to, baseOf(from)) : to;
        if (target === from || target.startsWith(`${from}/`)) { shellError("cp", `'${name}' をそこへは写せない`, `can't copy '${name}' there`); return; }
        if (!isDirectory(parentOf(target))) makeFolder(parentOf(target));
        copyInto(from, target);
      });
      afterFileChange({ reopen: true });
    },
    cat(args) {
      if (!args.length) { shellError("cat", "表示するファイルを書く", "name a file"); return; }
      args.forEach((name) => {
        const path = resolvePath(name);
        const content = fileText(path);
        if (typeof content !== "string") shellError("cat", `'${name}' というファイルはない`, `no file named '${name}'`);
        else if (fileMode(path) !== "text") shellError("cat", `'${name}' はテキストのファイルではない`, `'${name}' is not a text file`);
        else if (content) terminalWrite(content);
      });
    },
    echo(args) {
      // echo 文字 > ファイル / >> ファイル で書きこむ
      const at = args.findIndex((word) => word === ">" || word === ">>");
      const text = (at === -1 ? args : args.slice(0, at)).join(" ");
      if (at === -1) { terminalWrite(text); return; }
      const name = args[at + 1];
      const path = name && resolvePath(name);
      if (!path || isFolder(path)) { shellError("echo", "書きこむファイルの名前を書く", "name a file to write"); return; }
      if (editorOwnsFile()) files[activeFile] = getSource();
      const previous = typeof files[path] === "string" && args[at] === ">>" ? files[path] : "";
      files[path] = `${previous}${previous && !previous.endsWith("\n") ? "\n" : ""}${text}\n`;
      if (!isDirectory(parentOf(path))) makeFolder(parentOf(path));
      afterFileChange({ reopen: true });
    },
    open(args) {
      const path = resolvePath(args[0] ?? "");
      if (files[path] === undefined) { shellError("open", `'${args[0] ?? ""}' というファイルはない`, `no file named '${args[0] ?? ""}'`); return; }
      openFile(path);
    },
  };

  function rememberCommand(line) {
    if (line.trim() && commandHistory[commandHistory.length - 1] !== line) {
      commandHistory.push(line);
      commandHistory = commandHistory.slice(-100);
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify(commandHistory)); } catch {}
    }
    historyIndex = commandHistory.length;
    historyDraft = "";
  }

  function startCommand(message) {
    if (!runtimeReady || !worker) {
      terminalWrite(L("実行環境の準備中", "The runtime is loading"), "term-note");
      return;
    }
    if (running) {
      terminalWrite(L("実行中（Ctrl+C で停止）", "Running (Ctrl+C to stop)"), "term-note");
      return;
    }
    track("pc_command", message.type === "command" ? (message.argv[0] || "repl").replace(/^[^-].*\.pop(corn)?$/i, "file") : "repl");
    running = true;
    document.body.classList.add("is-running");
    clearTimeout(analysisTimer);
    elements.runButton.disabled = true;
    elements.stopButton.disabled = false;
    setCommandPrompt("", { input: false });
    elements.commandForm.classList.add("is-busy");
    if (message.type === "command") setRunFeedback("running", L("実行中…", "Running…"));
    const runFiles = { ...files };
    if (editorOwnsFile()) runFiles[activeFile] = getSource();
    worker.postMessage({ ...message, files: runFiles, secrets: loadSecrets() });
  }

  function runShellCommand(line) {
    const parsed = splitCommandLine(line);
    if (parsed.error) { terminalWrite(parsed.error, "term-error"); return; }
    const [command, ...rest] = parsed.words;
    if (!command) return;
    if (command === "popcorn" || command === "pop") {
      startCommand({ type: "command", argv: rest, cwd: terminalCwd });
      return;
    }
    if (Object.hasOwn(SHELL, command)) { SHELL[command](rest); return; }
    if (/\.pop(corn)?$/i.test(command)) {
      terminalWrite(L(`ファイルを実行するときは，前に popcorn をつける: popcorn ${line.trim()}`, `To run a file, put popcorn first: popcorn ${line.trim()}`), "term-error");
      return;
    }
    terminalWrite(L(`${command}: このコマンドはない（help で一覧を表示する）`, `${command}: command not found (type help for a list)`), "term-error");
  }

  function submitCommandLine() {
    const input = elements.commandInput;
    const line = input.value;
    if (running) {
      if (currentInputId === null || !worker) return;
      terminalWrite(`${elements.commandPrompt.textContent} ${line}`, "term-command");
      worker.postMessage({ type: "input-result", id: currentInputId, value: line });
      currentInputId = null;
      input.value = "";
      setCommandPrompt("", { input: false });
      setRunFeedback("running", L("実行中…", "Running…"));
      return;
    }
    input.value = "";
    terminalWrite(`${elements.commandPrompt.textContent} ${line}`, "term-command");
    if (terminalMode === "repl") {
      if (line.trim() === "clear" && replPrompt === ">>") { elements.terminalLog.replaceChildren(); return; }
      if (line.trim()) rememberCommand(line);
      startCommand({ type: "repl-line", line });
      return;
    }
    rememberCommand(line);
    runShellCommand(line);
  }

  function applyChangedFiles(changed = {}) {
    const paths = Object.keys(changed).filter((path) => typeof changed[path] === "string");
    if (!paths.length) return;
    paths.forEach((path) => { files[path] = changed[path]; });
    if (paths.includes(activeFile) && editorOwnsFile()) setSource(files[activeFile], { markChanged: true, focus: false });
    persistFiles();
    renderExplorer();
  }

  function handleCommandResult(message) {
    const ok = !message.error && !message.code;
    if (message.error) terminalWrite(localizeError(message.error), "term-error");
    if (message.type === "command-result") {
      applyChangedFiles(message.files);
      if (message.repl) setTerminalMode("repl");
      setRunFeedback(ok ? "success" : "error", ok ? L("できました", "Done") : L("確認が必要です", "Needs a look"), ok ? 1400 : 2600);
      if (Number.isFinite(message.elapsedMs)) elements.runTime.textContent = `${message.elapsedMs} ms`;
      elements.runState.textContent = ok ? L("完了", "Done") : L("エラー", "Error");
    } else if (message.quit) {
      setTerminalMode("shell");
    } else if (message.prompt !== undefined) {
      replPrompt = message.prompt.trim() ? ">>" : "..";
    }
    finishRun();
  }

  function finishCommand() {
    currentInputId = null;
    elements.commandForm.classList.remove("is-busy");
    setCommandPrompt(terminalMode === "repl" ? replPrompt : shellPrompt());
    focusCommandInput();
  }

  function bindTerminal() {
    setCommandPrompt(shellPrompt());
    elements.commandForm.addEventListener("submit", (event) => {
      event.preventDefault();
      submitCommandLine();
    });
    elements.commandInput.addEventListener("keydown", (event) => {
      const input = elements.commandInput;
      const primary = event.ctrlKey || event.metaKey;
      if (event.key === "Tab" && !event.shiftKey && !running) {
        event.preventDefault();
        completeCommandLine();
        return;
      }
      if (event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "c" && input.selectionStart === input.selectionEnd) {
        event.preventDefault();
        if (running) { stopRun(); return; }
        terminalWrite(`${elements.commandPrompt.textContent} ${input.value}^C`, "term-command");
        input.value = "";
        // REPL では，書きかけの文も捨てる
        if (terminalMode === "repl" && replPrompt !== ">>") startCommand({ type: "repl-line", line: "", cancel: true });
        return;
      }
      if (primary && event.key.toLowerCase() === "l") {
        event.preventDefault();
        elements.terminalLog.replaceChildren();
        return;
      }
      if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !running && commandHistory.length) {
        event.preventDefault();
        if (historyIndex === commandHistory.length) historyDraft = input.value;
        historyIndex = Math.max(0, Math.min(commandHistory.length, historyIndex + (event.key === "ArrowUp" ? -1 : 1)));
        input.value = historyIndex === commandHistory.length ? historyDraft : commandHistory[historyIndex];
        const end = input.value.length;
        requestAnimationFrame(() => input.setSelectionRange(end, end));
      }
    });
    elements.outputPanel.addEventListener("mouseup", () => {
      if (window.getSelection()?.isCollapsed !== false) elements.commandInput.focus({ preventScroll: true });
    });
    document.getElementById("outputTab")?.addEventListener("click", focusCommandInput);
  }

  function valueText(value) {
    if (value === null) return "null";
    if (value === true) return "true";
    if (value === false) return "false";
    if (typeof value === "string") return JSON.stringify(value);
    if (typeof value === "object") {
      const compact = compactValueText(value);
      return compact.length <= 100 ? compact : JSON.stringify(value, null, 2);
    }
    return String(value);
  }

  function compactValueText(value) {
    if (Array.isArray(value)) {
      return `[${value.map(compactValueText).join(", ")}]`;
    }
    if (value !== null && typeof value === "object") {
      return `{${Object.entries(value).map(([key, item]) =>
        `${JSON.stringify(key)}: ${compactValueText(item)}`).join(", ")}}`;
    }
    if (value === null) return "null";
    if (value === true) return "true";
    if (value === false) return "false";
    return typeof value === "string" ? JSON.stringify(value) : String(value);
  }

  function appendOutput(text, isError = false) {
    terminalWrite(text, isError ? "term-error" : "");
  }

  function goToSourceLine(line) {
    const targetLine = Math.max(1, Number(line) || 1);
    if (compactViewport.matches) {
      closeMobileResultDrawer();
      setMobilePane("code");
    }
    requestAnimationFrame(() => {
      if (editor) {
        editor.gotoLine(targetLine, 0, true);
        editor.focus();
        return;
      }
      const lines = elements.editorFallback.value.split("\n");
      const offset = lines.slice(0, targetLine - 1)
        .reduce((total, value) => total + value.length + 1, 0);
      elements.editorFallback.focus();
      elements.editorFallback.setSelectionRange(offset, offset);
    });
  }

  let problemMarkers = [];

  function showDiagnostics(diagnostics, warnings = []) {
    const errorItems = (diagnostics ?? []).filter(Boolean);
    const warningItems = (warnings ?? []).filter(Boolean);
    const items = [...errorItems, ...warningItems];
    const kinds = items.map((_, index) => (index < errorItems.length ? "error" : "warning"));
    const localizedItems = items.map(localizeError);
    elements.diagnosticCount.textContent = String(items.length);
    document.dispatchEvent(new CustomEvent("pop:diagnostics", { detail: { errors: errorItems.length, warnings: warningItems.length } }));
    elements.diagnosticsPanel.replaceChildren();
    if (!items.length) {
      elements.diagnosticsPanel.textContent = L("構文上の問題はありません。", "No syntax problems.");
    } else {
      items.forEach((item, index) => {
        const line = Math.max(
          1,
          Number(window.PopCornLocalization?.errorLine(item) ?? 1),
        );
        const button = document.createElement("button");
        button.type = "button";
        button.className = kinds[index] === "warning" ? "diagnostic-item warning" : "diagnostic-item";
        button.setAttribute("aria-label", L(`${line}行目へ移動: ${localizedItems[index]}`, `Go to line ${line}: ${localizedItems[index]}`));
        const location = document.createElement("span");
        location.className = "diagnostic-location";
        location.textContent = L(`${line}行目`, `Line ${line}`);
        const description = document.createElement("span");
        description.className = "diagnostic-message";
        description.textContent = localizedItems[index];
        button.append(location, description);
        button.addEventListener("click", () => goToSourceLine(line));
        elements.diagnosticsPanel.append(button);
      });
    }
    elements.diagnosticsPanel.classList.toggle("error", errorItems.length > 0);
    if (editor) {
      const Range = ace.require("ace/range").Range;
      problemMarkers.forEach((id) => editor.session.removeMarker(id));
      problemMarkers = items.map((item, index) => {
        const row = Math.max(0, Number(window.PopCornLocalization?.errorLine(item) ?? 1) - 1);
        return editor.session.addMarker(new Range(row, 0, row, 1), `pop-problem-line ${kinds[index]}`, "fullLine");
      });
      editor.session.setAnnotations(items.map((item, index) => {
        const line = window.PopCornLocalization?.errorLine(item);
        return {
          row: Math.max(0, Number(line ?? 1) - 1),
          column: 0,
          text: localizedItems[index],
          type: kinds[index],
        };
      }));
    }
  }

  function localizeError(error) {
    // 英語版では、実行環境の英語のメッセージをそのまま出す。
    if (EN) return String(error ?? "An unknown error occurred.");
    return window.PopCornLocalization?.localizeError(error)
      ?? String(error ?? "不明なエラーが発生しました。");
  }

  function renderAst(ast) {
    elements.astPanel.textContent = ast
      ? JSON.stringify(ast, null, 2)
      : L("有効な構文木はありません。", "No valid syntax tree.");
  }

  function selectResultTab(name) {
    currentResultTab = name;
    document.querySelectorAll(".result-tab").forEach((button) => {
      const selected = button.dataset.resultTab === name;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    elements.outputPanel.hidden = name !== "output";
    elements.diagnosticsPanel.hidden = name !== "diagnostics";
    elements.astPanel.hidden = name !== "ast";
    if (name === "output") scrollTerminal();
  }

  function parseSpecification(markdown) {
    const lines = markdown.split(/\r?\n/);
    const foundExamples = [];
    const foundReferences = [];
    let heading = "基本";
    let inStandardFunctionSection = false;
    let inCode = false;
    let codeLines = [];

    for (const line of lines) {
      const headingMatch = line.match(/^(#{2,4})\s+(.+)$/);
      if (!inCode && headingMatch) {
        heading = headingMatch[2].trim();
        if (headingMatch[1].length <= 3) {
          inStandardFunctionSection =
            heading.replace(/^\d+\.\s*/, "") === "標準関数一覧";
        }
      }
      if (line.trim() === "```popcorn") {
        inCode = true;
        codeLines = [];
        continue;
      }
      if (inCode && line.trim() === "```") {
        const code = codeLines.join("\n").trim();
        if (code) foundExamples.push({ title: heading, code });
        inCode = false;
        continue;
      }
      if (inCode) codeLines.push(line);

      const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
      if (
        inStandardFunctionSection &&
        cells.length === 4 &&
        /^`[^`]+`$/.test(cells[1])
      ) {
        foundReferences.push({
          category: cells[0],
          name: cells[1].slice(1, -1),
          input: cells[2],
          description: cells[3],
        });
      }
    }
    return { examples: foundExamples, references: foundReferences };
  }

  let specText = "";

  async function loadSpecification() {
    try {
      const url = new URL("popcorn_specification.md", APP_ROOT);
      url.searchParams.set("spec", String(Date.now()));
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      specText = await response.text();
      const parsed = parseSpecification(specText);
      if (!galleryLoaded) {
        examples = friendlySpecificationExamples(parsed.examples);
        seedSamples();
        renderExamples();
      }
    } catch (error) {
      if (!galleryLoaded) {
        examples = [{
          id: "fallback",
          category: L("はじめの一歩", "First steps"),
          title: L("はじめの一歩｜リストを2倍にしよう", "First steps｜Double a list"),
          description: L("Mapを使う短い例です。", "A short example with Map."),
          interactive: false,
          code: FALLBACK_SOURCE,
        }];
        seedSamples();
        renderExamples();
      }
    }
  }

  function friendlySpecificationExamples(items) {
    const counts = new Map();
    return items.map((item, index) => {
      const base = item.title.replace(/^\d+\.\s*/, "").trim() || "基本";
      const count = (counts.get(base) ?? 0) + 1;
      counts.set(base, count);
      const suffix = count > 1 ? ` ${count}` : "";
      return {
        id: `spec-${index}`,
        category: L("仕様の例", "From the spec"),
        title: L(`仕様の例｜${base}${suffix}`, `From the spec｜${base}${suffix}`),
        description: L("仕様書に掲載されている実行例です。", "An example from the specification."),
        interactive: false,
        code: item.code,
      };
    });
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function renderExamples() {
    const query = elements.exampleSearch.value.trim().toLowerCase();
    const visible = examples.filter((item) =>
      `${item.category} ${item.title} ${item.description} ${item.code}`
        .toLowerCase().includes(query));
    elements.exampleList.innerHTML = visible.length ? visible.map((item, index) => `
      <button class="example-card" type="button" data-example-index="${examples.indexOf(item)}">
        <span class="example-meta">
          <span class="example-category">${escapeHtml(item.category ?? L("例", "Example"))}</span>
          ${item.interactive ? `<span class="example-interactive">⌨ ${L("入力あり", "Input")}</span>` : ""}
        </span>
        <strong>${escapeHtml(sampleTitle(item.title))}</strong>
        <p>${escapeHtml(item.description ?? L("すぐに実行できる例です。", "Ready to run."))}</p>
      </button>
    `).join("") : `<p class="muted">${L("一致するコード例がありません。", "No matching examples.")}</p>`;
    elements.exampleList.querySelectorAll("[data-example-index]").forEach((button) => {
      button.addEventListener("click", () => {
        const item = examples[Number(button.dataset.exampleIndex)];
        setMobilePane("code");
        openSample(item);
        showToast(item.interactive
          ? L(`「${item.title}」を読み込みました。実行すると入力欄が開きます`, `Loaded "${sampleTitle(item.title)}". It asks for input when you run it`)
          : L(`「${item.title}」を読み込みました`, `Loaded "${sampleTitle(item.title)}"`));
      });
    });
  }

  function switchSidePanel(panel) {
    currentSidePanel = panel;
    const panels = {
      explorer: [elements.explorerTab, elements.explorerPanel],
      examples: [elements.examplesTab, elements.examplesPanel],
      lesson: [elements.lessonTab, elements.lessonPanel],
    };
    Object.entries(panels).forEach(([name, [tab, content]]) => {
      const selected = name === panel;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      content.hidden = !selected;
    });
    document.body.classList.toggle("lesson-open", panel === "lesson");
    elements.checkLessonButton.disabled =
      !runtimeReady || !activeLessonId || panel !== "lesson";
    if (panel === "lesson") {
      renderTutorShell();
      if (tutorWelcomed && lessons.length && !activeLessonId) {
        openCurrentLesson({ introduction: true });
      }
    }
  }

  function currentLesson() {
    const baseLesson = lessons[lessonIndex] ?? null;
    return aiLesson ?? (baseLesson ? tunedLessons.get(baseLesson.id) : null) ?? baseLesson;
  }

  function renderLessonProgress() {
    const complete = completedLessons.size;
    const total = lessons.length;
    const percent = total ? (complete / total) * 100 : 0;
    const aiComplete = tutorLearning.aiCompleted || 0;
    const suffix = aiComplete ? ` + AI ${aiComplete}` : "";
    elements.lessonProgressText.textContent = `${complete} / ${total}${suffix}`;
    elements.lessonTabProgress.textContent =
      complete >= total && aiComplete ? `AI ${aiComplete}` : `${complete}/${total}`;
    elements.lessonProgressBar.style.width = `${percent}%`;
    const progress = elements.lessonProgressBar.parentElement;
    progress?.setAttribute("aria-valuemax", String(total || 0));
    progress?.setAttribute("aria-valuenow", String(complete));
  }

  function renderTutorShell() {
    elements.lessonPanel.classList.toggle("welcome-mode", !tutorWelcomed);
    if (tutorWelcomed) elements.lessonPanel.classList.remove("profile-mode");
    elements.tutorWelcome.hidden = tutorWelcomed;
    elements.tutorSession.hidden = !tutorWelcomed;
  }

  function renderLesson() {
    const lesson = currentLesson();
    renderTutorShell();
    renderLessonProgress();
    if (!lesson) {
      elements.lessonTitle.textContent = "準備中…";
      elements.lessonGoal.textContent = "実行環境からレッスンを読み込んでいます。";
      return;
    }
    elements.lessonBadge.textContent =
      completedLessons.has(lesson.id) || lesson.passed ? "✓" : lesson.badge;
    elements.lessonTitle.textContent = lesson.title;
    elements.lessonGoal.textContent = lesson.goal;
    elements.previousLessonButton.disabled = aiLesson ? false : lessonIndex === 0;
    elements.nextLessonButton.disabled = Boolean(aiLesson) || lessonIndex === lessons.length - 1;
    elements.hintButton.disabled = activeLessonId !== lesson.id;
    elements.showAnswerButton.disabled = activeLessonId !== lesson.id;
    const canAdvance = completedLessons.has(lesson.id) || lesson.passed;
    elements.checkLessonButton.disabled =
      !canAdvance &&
      (!runtimeReady || activeLessonId !== lesson.id || currentSidePanel !== "lesson");
    elements.checkLessonButton.dataset.action = canAdvance ? "advance" : "check";
    elements.checkLessonButton.textContent =
      canAdvance ? "次へ進む →" : "✓ 答え合わせ";
    elements.advanceLessonButton.hidden = true;
  }

  function clearLessonChat() {
    elements.lessonChat.textContent = "";
    currentChatSection = null;
  }

  function recentTutorConversation() {
    return (tutorLearning.conversation || [])
      .slice(-10)
      .map((entry) => {
        const role = entry.sender === "user" ? "学習者" : "ロボット君";
        const lesson = entry.lessonTitle ? `（${entry.lessonTitle}）` : "";
        return `${role}${lesson}: ${entry.text}`;
      })
      .join("\n");
  }

  function drawChatMessage(entry, target = elements.lessonChat) {
    const message = document.createElement("div");
    message.className = `chat-message ${entry.sender} ${entry.style || ""}`.trim();
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";
    const current = currentLesson();
    if (
      entry.lessonTitle &&
      entry.lessonId &&
      current?.id &&
      entry.lessonId !== current.id
    ) {
      const context = document.createElement("span");
      context.className = "chat-context";
      context.textContent = `前の問題 · ${entry.lessonTitle}`;
      bubble.appendChild(context);
    }
    bubble.append(document.createTextNode(entry.text));
    message.appendChild(bubble);
    target.appendChild(message);
    return message;
  }

  function scrollChatToCurrent(behavior = "smooth") {
    if (!currentChatSection) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        elements.lessonChat.scrollTo({
          top: currentChatSection.offsetTop,
          behavior,
        });
      });
    });
  }

  function renderTutorConversation() {
    clearLessonChat();
    const entries = (tutorLearning.conversation || []).slice(-40);
    const lesson = currentLesson();
    let currentStart = entries.length;
    while (
      currentStart > 0 &&
      entries[currentStart - 1].lessonId === lesson?.id
    ) {
      currentStart -= 1;
    }

    entries.slice(0, currentStart).forEach((entry) => drawChatMessage(entry));

    currentChatSection = document.createElement("section");
    currentChatSection.className = "chat-current-section";
    if (currentStart > 0) {
      const marker = document.createElement("div");
      marker.className = "chat-current-marker";
      marker.textContent = `ここから「${lesson?.title || "この問題"}」`;
      currentChatSection.appendChild(marker);
    }
    entries
      .slice(currentStart)
      .forEach((entry) => drawChatMessage(entry, currentChatSection));
    elements.lessonChat.appendChild(currentChatSection);
    scrollChatToCurrent();
  }

  function addChatMessage(text, sender = "robot", style = "", persist = true) {
    const lesson = currentLesson();
    const entry = {
      sender,
      style,
      text: String(text),
      lessonId: lesson?.id || "",
      lessonTitle: lesson?.title || "",
      at: Date.now(),
    };
    if (persist) {
      tutorLearning.conversation = [
        ...(tutorLearning.conversation || []),
        entry,
      ].slice(-40);
      saveTutorLearning();
    }
    if (!currentChatSection) {
      renderTutorConversation();
      return;
    }
    const message = drawChatMessage(entry, currentChatSection);
    requestAnimationFrame(() => {
      message.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  function beginStreamingRobotMessage() {
    if (!currentChatSection) renderTutorConversation();
    const lesson = currentLesson();
    const entry = {
      sender: "robot",
      style: "streaming",
      text: "…",
      lessonId: lesson?.id || "",
      lessonTitle: lesson?.title || "",
      at: Date.now(),
    };
    const element = drawChatMessage(entry, currentChatSection);
    const bubble = element.querySelector(".chat-bubble");
    element.scrollIntoView({ behavior: "smooth", block: "nearest" });
    return { element, bubble, entry };
  }

  function updateStreamingRobotMessage(streamMessage, text) {
    const value = String(text || "").trimStart();
    if (!value || !streamMessage?.bubble) return;
    streamMessage.bubble.textContent = value;
    streamMessage.element.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function finishStreamingRobotMessage(
    streamMessage,
    text,
    success = false,
    persist = true,
  ) {
    if (!streamMessage?.element) return;
    const value = String(text || "").trim();
    streamMessage.bubble.textContent = value;
    streamMessage.element.classList.remove("streaming");
    streamMessage.element.classList.toggle("success", success);
    if (!persist) return;
    streamMessage.entry.text = value;
    streamMessage.entry.style = success ? "success" : "";
    tutorLearning.conversation = [
      ...(tutorLearning.conversation || []),
      streamMessage.entry,
    ].slice(-40);
    saveTutorLearning();
  }

  function discardStreamingRobotMessage(streamMessage) {
    streamMessage?.element?.remove();
  }

  function robotSpeak(text, success = false) {
    addChatMessage(text, "robot", success ? "success" : "");
  }

  function setRobotMood(mood = "neutral", duration = 0) {
    clearTimeout(robotMoodTimer);
    elements.robotAvatar.classList.remove(
      "happy", "thinking", "encourage", "sad", "surprised",
    );
    if (mood !== "neutral") elements.robotAvatar.classList.add(mood);
    if (duration) {
      robotMoodTimer = setTimeout(() => {
        elements.robotAvatar.classList.remove(
          "happy", "thinking", "encourage", "sad", "surprised",
        );
      }, duration);
    }
  }

  function setTutorBusy(busy) {
    elements.tutorStatus.classList.toggle("busy", busy);
    elements.tutorStatus.lastChild.textContent = busy ? " 考えています…" : " Gemini先生";
    elements.tutorThinking.hidden = !busy;
  }

  function setLessonTuning(busy) {
    elements.lessonTuning.hidden = !busy;
    elements.tutorSession.setAttribute("aria-busy", String(busy));
  }

  function learnerProfileSummary() {
    const optional = [
      ["年齢", tutorProfile.age],
      ["性別", tutorProfile.gender],
      ["場所", tutorProfile.location],
      ["職業", tutorProfile.occupation],
    ]
      .filter(([, value]) => value)
      .map(([label, value]) => `${label}: ${value}`)
      .join("、");
    return [
      `学習者の経験: ${tutorProfile.level}`,
      `学習者が作りたいもの: ${tutorProfile.goal || "まだ決めていない"}`,
      optional ? `学習者が任意で共有したプロフィール: ${optional}` : "",
      optional
        ? "任意プロフィールは題材・語彙・説明量の調整にだけ使い、決めつけや固定観念に使わないでください。"
        : "",
    ].filter(Boolean).join("\n");
  }

  function selectLesson(nextIndex) {
    if (!lessons.length) return;
    aiLesson = null;
    lessonIndex = Math.min(Math.max(0, nextIndex), lessons.length - 1);
    activeLessonId = null;
    hintIndex = 0;
    localStorage.setItem(STORAGE.lessonIndex, String(lessonIndex));
    renderLesson();
    openCurrentLesson({ introduction: true });
  }

  function showTutorProfile() {
    elements.welcomeIntro.hidden = true;
    elements.tutorProfileForm.hidden = false;
    elements.lessonPanel.classList.add("profile-mode");
    elements.tutorGoal.value = tutorProfile.goal;
    elements.tutorAge.value = tutorProfile.age || "";
    elements.tutorGender.value = tutorProfile.gender || "";
    elements.tutorLocation.value = tutorProfile.location || "";
    elements.tutorOccupation.value = tutorProfile.occupation || "";
    const optionalProfile = elements.tutorProfileForm.querySelector(".profile-optional");
    if (optionalProfile) {
      optionalProfile.open = Boolean(
        tutorProfile.age ||
        tutorProfile.gender ||
        tutorProfile.location ||
        tutorProfile.occupation
      );
    }
    document.querySelectorAll('input[name="tutorLevel"]').forEach((input) => {
      input.checked = input.value === tutorProfile.level;
    });
    elements.tutorGoal.focus();
  }

  function welcomeTutor(event) {
    event.preventDefault();
    const selectedLevel = document.querySelector('input[name="tutorLevel"]:checked');
    tutorProfile = {
      level: selectedLevel?.value || "はじめて",
      goal: elements.tutorGoal.value.trim(),
      age: elements.tutorAge.value,
      gender: elements.tutorGender.value,
      location: elements.tutorLocation.value,
      occupation: elements.tutorOccupation.value,
    };
    localStorage.setItem(STORAGE.tutorProfile, JSON.stringify(tutorProfile));
    tutorProfileRevision += 1;
    tunedLessons.clear();
    tuningRequests.clear();
    tutorLearning = { lessons: {}, recent: [], conversation: [], aiCompleted: 0 };
    saveTutorLearning();
    tutorWelcomed = true;
    localStorage.setItem(STORAGE.tutorWelcomed, "yes");
    lessonIndex = 0;
    localStorage.setItem(STORAGE.lessonIndex, "0");
    renderTutorShell();
    openCurrentLesson({ introduction: true, firstMeeting: true });
  }

  function resetLessons() {
    if (!confirm("レッスン進捗と、経験レベル・作りたいものなどのAI設定をすべて消しますか？")) return;
    completedLessons.clear();
    tunedLessons.clear();
    tuningRequests.clear();
    aiLesson = null;
    activeLessonId = null;
    hintIndex = 0;
    lessonIndex = 0;
    tutorProfile = {
      level: "はじめて",
      goal: "",
      age: "",
      gender: "",
      location: "",
      occupation: "",
    };
    tutorLearning = { lessons: {}, recent: [], conversation: [], aiCompleted: 0 };
    tutorProfileRevision += 1;
    tutorWelcomed = false;
    tutorRequestSequence += 1;
    localStorage.removeItem(STORAGE.lessonProgress);
    localStorage.removeItem(STORAGE.lessonIndex);
    localStorage.removeItem(STORAGE.tutorProfile);
    localStorage.removeItem(STORAGE.tutorWelcomed);
    localStorage.removeItem(STORAGE.tutorLearning);
    elements.tutorProfileForm.reset();
    elements.tutorProfileForm.hidden = true;
    elements.welcomeIntro.hidden = false;
    elements.lessonPanel.classList.remove("profile-mode");
    clearLessonChat();
    setTutorBusy(false);
    setRobotMood("neutral");
    if (lessons[0]) setSource(lessons[0].starter, { focus: false });
    renderLesson();
    showToast("進捗とAI設定をリセットしました");
  }

  function openCurrentLesson({ introduction = false, firstMeeting = false } = {}) {
    const lesson = currentLesson();
    if (!lesson) return;
    activeLessonId = lesson.id;
    hintIndex = 0;
    setRobotMood("neutral");
    setSource(lesson.starter, { focus: false });
    renderLesson();
    renderTutorConversation();
    if (introduction) {
      const baseLesson = lessons[lessonIndex];
      const cachedTuning = baseLesson ? tunedLessons.get(baseLesson.id) : null;
      if (!aiLesson && lessonIndex > 0 && !cachedTuning) {
        void tuneLessonForProfile(baseLesson).then(prefetchFollowingLesson);
      } else if (cachedTuning) {
        setRobotMood(cachedTuning.mood || "neutral", 2800);
        robotSpeak(cachedTuning.intro);
      } else {
        void askRobot(firstMeeting ? "first_meeting" : "lesson_start", {
          fallback: firstMeeting
            ? `はじめまして！ ロボット君です。\n最初の目標は「${lesson.goal}」。一緒にやってみよう！`
            : `${lesson.intro}\n目標は「${lesson.goal}」。できたら答え合わせしてね。`,
        }).finally(() => {
          if (lessonIndex === 0) prefetchFollowingLesson();
        });
      }
    }
  }

  function prefetchFollowingLesson() {
    if (!tutorWelcomed || aiLesson) return;
    const nextLesson = lessons[lessonIndex + 1];
    if (!nextLesson || tunedLessons.has(nextLesson.id)) return;
    void tuneLessonForProfile(nextLesson, { background: true });
  }

  async function tuneLessonForProfile(baseLesson, { background = false } = {}) {
    if (!baseLesson || baseLesson.id === lessons[0]?.id) return null;
    const cached = tunedLessons.get(baseLesson.id);
    if (cached) return cached;
    const profileRevision = tutorProfileRevision;
    let request = tuningRequests.get(baseLesson.id);
    if (!request) {
      request = generateTunedLesson(baseLesson)
        .then((tuned) => {
          if (profileRevision !== tutorProfileRevision) return null;
          tunedLessons.set(baseLesson.id, tuned);
          return tuned;
        })
        .finally(() => {
          if (tuningRequests.get(baseLesson.id) === request) {
            tuningRequests.delete(baseLesson.id);
          }
        });
      tuningRequests.set(baseLesson.id, request);
    }
    if (background) {
      try {
        return await request;
      } catch {
        return null;
      }
    }

    setRobotMood("thinking");
    setTutorBusy(true);
    setLessonTuning(true);
    try {
      const tuned = await request;
      if (tuned && activeLessonId === baseLesson.id && !aiLesson) {
        setSource(tuned.starter, { focus: false });
        renderLesson();
        setRobotMood(tuned.mood, 2800);
        robotSpeak(tuned.intro);
      }
      return tuned;
    } catch {
      if (activeLessonId === baseLesson.id && !aiLesson) {
        setRobotMood("encourage", 2200);
        robotSpeak(baseLesson.intro);
      }
      return null;
    } finally {
      setLessonTuning(false);
      setTutorBusy(false);
    }
  }

  async function generateTunedLesson(baseLesson) {
    const requiredFeature = LESSON_FEATURES[baseLesson.id];
    const text = await callGemini(
      [
          "あなたはPopCorn言語の教材編集者です。",
          "次の既存レッスンを参考に、学習者一人のための新しい問題を一問だけ作ってください。",
          `今回必ず学ぶ機能は ${requiredFeature} です。starterとsolutionの両方で使ってください。`,
          "元のコードのパイプ、文末、ブロック構造は一切増減させないでください。",
          "変更してよいのは、文字列・数値・小文字の変数名と、既存ブロック内の短い式だけです。",
          "存在しない単独の関数呼び出し形式を作ってはいけません。Range(1, 6)、Sum()、Check(x) のように >> なしでは書けません。",
          "標準関数は `(1, 6) >> Range >> values.`、`values >> Sum >> total.`、またはパイプ追加引数 `items >> Get(0)` のように `>>` の右側に書きます。",
          "Mapなどのブロックは、元の例と同じ `Map as name:` と字下げの形を保ちます。",
          "starterは実行可能だが目標をまだ満たさず、solutionは目標を満たす完成コードにします。",
          "starterとsolutionの最後の文は、必ず `値または変数 >> Display.` にしてください。",
          "通常の文は `.` で終えます。ブロックは `:` で開き、本体を4つの空白で字下げします。波括弧 `{ }` でブロックは書けません（`{ }` は辞書だけ）。",
          "小学高学年でも一度で読める、自然で優しい日本語にしてください。",
          "題名は「何を作るか」が分かる18文字以内の表現にし、できれば「〜しよう」で終えてください。",
          "「全員を変換」「非破壊更新」「道を選ぶ」のような直訳調・仕様書調の題名は禁止です。",
          "List、Dict、Boolean、accumulatorなどの専門語は避け、リスト、辞書、true、これまでの結果と書いてください。",
          "introとgoalは、生成したstarterとsolutionで実際に使う値や処理だけを正確に説明してください。",
          "コードで使っていないデータ構造や機能を、intro・goal・hintsに書いてはいけません。",
          "一文には一つの行動だけを書き、introは80文字以内、goalは60文字以内、hintsは2個にしてください。",
          "JSONだけを返してください。",
          '形式: {"title":"題名","intro":"導入","goal":"目標","starter":"未完成コード","solution":"完成コード","hints":["ヒント1","ヒント2"],"mood":"neutral"}',
          "moodは neutral, happy, thinking, encourage, surprised のいずれかです。",
          learnerProfileSummary(),
          `これまでの学習記録: ${learningSummary()}`,
          `これまでの会話:\n${recentTutorConversation() || "なし"}`,
          `今回の難易度方針: ${nextDifficultyGuidance()}`,
          `元の題名: ${baseLesson.title}`,
          `元の導入: ${baseLesson.intro}`,
          `元の目標: ${baseLesson.goal}`,
          `元のヒント: ${(baseLesson.hints || []).join(" / ")}`,
          `安全な未完成コード例:\n${baseLesson.starter}`,
          `安全な完成コード例:\n${baseLesson.solution}`,
      ].join("\n\n"),
      true,
      "lesson",
    );
    const data = parseJsonText(text);
    if (
      !data?.title || !data?.intro || !data?.goal ||
      !data?.starter || !data?.solution || !Array.isArray(data?.hints)
    ) {
      throw new Error("生成した問題を読み取れませんでした");
    }
    if (
      data.hints.length < 2 ||
      !hasFinalDisplay(data.starter) || !hasFinalDisplay(data.solution) ||
      !String(data.starter).includes(requiredFeature) ||
      !String(data.solution).includes(requiredFeature) ||
      String(data.starter).trim() === String(data.solution).trim()
    ) {
      throw new Error("生成した問題がレッスン条件を満たしませんでした");
    }
    const [starterValidation, solutionValidation] = await Promise.all([
      validateGeneratedSource(data.starter),
      validateGeneratedSource(data.solution),
    ]);
    if (!starterValidation.ok || !solutionValidation.ok) {
      throw new Error(
        `生成コードに未定義の文法があります: ${
          starterValidation.error || solutionValidation.error || "構文エラー"
        }`,
      );
    }
    const moods = ["neutral", "happy", "thinking", "encourage", "surprised"];
    return {
      ...baseLesson,
      dynamic: true,
      title: String(data.title).slice(0, 40),
      intro: String(data.intro).slice(0, 160),
      goal: String(data.goal).slice(0, 120),
      starter: String(data.starter).trim(),
      solution: String(data.solution).trim(),
      hints: data.hints.slice(0, 2).map((hint) => String(hint).slice(0, 180)),
      mood: moods.includes(data.mood) ? data.mood : "neutral",
    };
  }

  function validateGeneratedSource(source) {
    if (!runtimeReady || !worker) {
      return Promise.resolve({ ok: false, error: "実行環境の準備ができていません" });
    }
    const requestId = ++sourceValidationSequence;
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        sourceValidationRequests.delete(requestId);
        resolve({ ok: false, error: "構文検査が時間切れになりました" });
      }, 10000);
      sourceValidationRequests.set(requestId, { resolve, timeout });
      worker.postMessage({
        type: "validate-source",
        requestId,
        source: String(source || ""),
      });
    });
  }

  function preflightGeneratedSource(source) {
    if (!runtimeReady || !worker) {
      return Promise.resolve({ ok: false, error: "実行環境の準備ができていません" });
    }
    const requestId = ++programPreflightSequence;
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        programPreflightRequests.delete(requestId);
        resolve({ ok: false, error: "事前実行が時間切れになりました", output: "" });
      }, 12000);
      programPreflightRequests.set(requestId, { resolve, timeout });
      worker.postMessage({
        type: "preflight-program",
        requestId,
        source: String(source || ""),
      });
    });
  }

  async function showLessonHint() {
    track("pc_hint", currentLesson()?.dynamic ? "ai" : activeLessonId);
    const lesson = currentLesson();
    if (!lesson || activeLessonId !== lesson.id) return;
    const hints = lesson.hints ?? [];
    if (!hints.length) return;
    const hint = hints[hintIndex];
    hintIndex = Math.min(hintIndex + 1, hints.length - 1);
    recordLearning("hint", lesson.id, hint);
    await askRobot("hint", {
      extra: `教材のヒント: ${hint}`,
      fallback: `ここに注目してみよう：${hint}`,
    });
  }

  async function showLessonAnswer() {
    track("pc_answer", currentLesson()?.dynamic ? "ai" : activeLessonId);
    const lesson = currentLesson();
    if (!lesson || activeLessonId !== lesson.id) return;
    recordLearning("answer", lesson.id, "完成例を表示");
    setMobilePane("code");
    setSource(lesson.solution);
    await askRobot("answer_revealed", {
      fallback: "答えを表示したよ。実行して、値の流れを一緒に確かめよう。",
    });
  }

  async function handleLessonResult(validation) {
    const lesson = currentLesson();
    if (!lesson || activeLessonId !== lesson.id) return;
    setMobilePane("learn");
    if (validation.passed) {
      recordLearning("success", lesson.id, validation.message);
      completedLessons.add(lesson.id);
      localStorage.setItem(
        STORAGE.lessonProgress,
        JSON.stringify([...completedLessons]),
      );
      renderLesson();
      prefetchFollowingLesson();
      await askRobot(
        lessonIndex < lessons.length - 1 ? "correct" : "course_complete",
        {
          extra: `実行環境の判定: ${validation.message}`,
          fallback: lessonIndex < lessons.length - 1
            ? `正解！ ${validation.message} 次もきっとできるよ。`
            : `全レッスン完走！ ${validation.message} 本当におめでとう！`,
          success: true,
        },
      );
    } else {
      recordLearning("failure", lesson.id, validation.message);
      await askRobot("incorrect", {
        extra: `実行環境の判定: ${validation.message}`,
        fallback: `${validation.message}\nあと少し。コードの流れを一緒に見直そう。`,
      });
    }
  }

  function wait(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  async function callGeminiOnce(promptText, jsonMode = false, task = "chat") {
    track("pc_ai_call", task);
    const proxyResponse = await fetch(new URL("api/gemini", APP_ROOT), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: promptText, json: jsonMode, task }),
    }).catch(() => null);
    if (proxyResponse?.ok) {
      const payload = await proxyResponse.json();
      return payload.text?.trim() || null;
    }
    const detail = await proxyResponse?.json().catch(() => ({}));
    const error = new Error(detail?.error || "Gemini先生に接続できませんでした");
    error.status = proxyResponse?.status || 0;
    error.retryAfter = Number(proxyResponse?.headers.get("retry-after")) || 0;
    throw error;
  }

  async function callGeminiStreamOnce(
    promptText,
    jsonMode = false,
    task = "chat",
    onText = () => {},
  ) {
    const proxyResponse = await fetch(new URL("api/gemini", APP_ROOT), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: promptText,
        json: jsonMode,
        task,
        stream: true,
      }),
    }).catch(() => null);
    if (!proxyResponse?.ok) {
      const detail = await proxyResponse?.json().catch(() => ({}));
      const error = new Error(detail?.error || "Gemini先生に接続できませんでした");
      error.status = proxyResponse?.status || 0;
      error.retryAfter = Number(proxyResponse?.headers.get("retry-after")) || 0;
      throw error;
    }

    const reader = proxyResponse.body?.getReader();
    if (!reader) throw new Error("ストリーミング応答を受信できませんでした");
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";

    const consumeEvent = (eventText) => {
      const data = eventText
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("");
      if (!data || data === "[DONE]") return;
      const payload = JSON.parse(data);
      const delta = (payload.candidates?.[0]?.content?.parts || [])
        .map((part) => part.text || "")
        .join("");
      if (!delta) return;
      fullText += delta;
      onText(fullText);
    };

    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || "";
      events.forEach(consumeEvent);
      if (done) break;
    }
    if (buffer.trim()) consumeEvent(buffer);
    return fullText.trim();
  }

  function queueGeminiRequest(runOnce) {
    const run = async () => {
      const minimumInterval = 6500;
      const remaining = minimumInterval - (Date.now() - lastGeminiRequestAt);
      if (remaining > 0) await wait(remaining);
      lastGeminiRequestAt = Date.now();
      try {
        return await runOnce();
      } catch (error) {
        if (error.status !== 429) throw error;
        const retryDelay = Math.max(12000, error.retryAfter * 1000);
        await wait(retryDelay);
        lastGeminiRequestAt = Date.now();
        return runOnce();
      }
    };
    const request = geminiRequestQueue.then(run, run);
    geminiRequestQueue = request.catch(() => null);
    return request;
  }

  function callGemini(promptText, jsonMode = false, task = "chat") {
    return queueGeminiRequest(
      () => callGeminiOnce(promptText, jsonMode, task),
    );
  }

  function callGeminiStream(
    promptText,
    jsonMode = false,
    task = "chat",
    onText = () => {},
  ) {
    return queueGeminiRequest(
      () => callGeminiStreamOnce(promptText, jsonMode, task, onText),
    );
  }

  function extractPartialJsonString(text, key) {
    const source = String(text || "");
    const keyIndex = source.indexOf(`"${key}"`);
    if (keyIndex < 0) return "";
    const colonIndex = source.indexOf(":", keyIndex + key.length + 2);
    const quoteIndex = source.indexOf('"', colonIndex + 1);
    if (colonIndex < 0 || quoteIndex < 0) return "";
    let result = "";
    for (let index = quoteIndex + 1; index < source.length; index += 1) {
      const character = source[index];
      if (character === '"') break;
      if (character !== "\\") {
        result += character;
        continue;
      }
      index += 1;
      if (index >= source.length) break;
      const escaped = source[index];
      const escapes = {
        '"': '"',
        "\\": "\\",
        "/": "/",
        b: "\b",
        f: "\f",
        n: "\n",
        r: "\r",
        t: "\t",
      };
      if (escaped === "u") {
        const hex = source.slice(index + 1, index + 5);
        if (!/^[0-9a-f]{4}$/i.test(hex)) break;
        result += String.fromCharCode(Number.parseInt(hex, 16));
        index += 4;
      } else {
        result += escapes[escaped] ?? escaped;
      }
    }
    return result;
  }

  function parseJsonText(text) {
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      const match = text.match(/\{[\s\S]*\}/);
      return match ? JSON.parse(match[0]) : null;
    }
  }

  function hasFinalDisplay(source) {
    return />>\s*Display\.\s*$/.test(String(source || ""));
  }

  async function askRobot(event, {
    extra = "",
    fallback = "いっしょに考えてみよう。",
    success = false,
  } = {}) {
    const lesson = currentLesson();
    const requestId = ++tutorRequestSequence;
    setRobotMood("thinking");
    setTutorBusy(true);
    const streamMessage = beginStreamingRobotMessage();
    try {
      const text = await callGeminiStream(
        [
          "あなたはPopCorn Playgroundに住む、親しみやすいロボット先生です。",
          "幼すぎない、短く自然な日本語で話します。1回の発言は原則80文字以内です。",
          "ユーザーの答えを奪わず、次の一歩が分かる言葉を選びます。",
          "正誤は与えられた実行環境の判定に必ず従い、自分で覆しません。",
          "与えられていない原因を推測して断定してはいけません。混雑や障害は、追加情報に明記された場合だけ説明します。",
          "状況に合う表情をあなた自身で選んでください。",
          "moodは neutral, happy, thinking, encourage, sad, surprised のいずれかです。",
          "JSONだけを返してください。",
          '形式: {"message":"画面に表示する発言","mood":"表情"}',
          `出来事: ${event}`,
          learnerProfileSummary(),
          `これまでの学習記録: ${learningSummary()}`,
          `レッスン: ${lesson?.title || "なし"}`,
          `目標: ${lesson?.goal || "なし"}`,
          `現在のコード:\n${getSource()}`,
          `直前の会話:\n${recentTutorConversation() || "なし"}`,
          extra,
        ].filter(Boolean).join("\n\n"),
        true,
        "chat",
        (partialText) => {
          if (requestId !== tutorRequestSequence) return;
          updateStreamingRobotMessage(
            streamMessage,
            extractPartialJsonString(partialText, "message").slice(0, 240),
          );
        },
      );
      if (requestId !== tutorRequestSequence) {
        discardStreamingRobotMessage(streamMessage);
        return;
      }
      const data = parseJsonText(text);
      const moods = new Set(["neutral", "happy", "thinking", "encourage", "sad", "surprised"]);
      const mood = moods.has(data?.mood) ? data.mood : success ? "happy" : "neutral";
      const message = String(data?.message || fallback).trim().slice(0, 240);
      setRobotMood(mood, mood === "thinking" ? 1800 : 3200);
      finishStreamingRobotMessage(
        streamMessage,
        message,
        success || mood === "happy",
      );
    } catch {
      if (requestId !== tutorRequestSequence) {
        discardStreamingRobotMessage(streamMessage);
        return;
      }
      setRobotMood(success ? "happy" : "encourage", 2400);
      finishStreamingRobotMessage(streamMessage, fallback, success);
    } finally {
      if (requestId === tutorRequestSequence) setTutorBusy(false);
    }
  }

  async function evaluateAiLesson(result) {
    const lesson = currentLesson();
    if (!lesson?.dynamic) return;
    setMobilePane("learn");
    const requestId = ++tutorRequestSequence;
    setRobotMood("thinking");
    setTutorBusy(true);
    const streamMessage = beginStreamingRobotMessage();
    try {
      const text = await callGeminiStream(
        [
          "あなたはPopCorn言語の練習問題を採点する先生です。",
          "完成例との文字列一致ではなく、目標を達成しているかで判定してください。",
          "JSONだけを返してください。",
          '形式: {"passed":true,"message":"80文字以内の講評","mood":"happy"}',
          "moodは happy, encourage, thinking, surprised のいずれかです。",
          `目標: ${lesson.goal}`,
          `完成例:\n${lesson.solution}`,
          `ユーザーのコード:\n${getSource()}`,
          `実行結果: ${JSON.stringify(result)}`,
        ].join("\n\n"),
        true,
        "chat",
        (partialText) => {
          if (requestId !== tutorRequestSequence) return;
          updateStreamingRobotMessage(
            streamMessage,
            extractPartialJsonString(partialText, "message").slice(0, 320),
          );
        },
      );
      if (requestId !== tutorRequestSequence) {
        discardStreamingRobotMessage(streamMessage);
        return;
      }
      const data = parseJsonText(text);
      const passed = data?.passed === true;
      if (passed) {
        recordLearning("success", lesson.id, data?.message || "目標達成");
        if (lessons.some((baseLesson) => baseLesson.id === lesson.id)) {
          completedLessons.add(lesson.id);
          localStorage.setItem(
            STORAGE.lessonProgress,
            JSON.stringify([...completedLessons]),
          );
          prefetchFollowingLesson();
        } else if (!lesson.passed) {
          lesson.passed = true;
          tutorLearning.aiCompleted = (tutorLearning.aiCompleted || 0) + 1;
          saveTutorLearning();
        }
        renderLesson();
      } else if (!passed) {
        recordLearning("failure", lesson.id, data?.message || "目標未達成");
      }
      const mood = ["happy", "encourage", "thinking", "surprised"].includes(data?.mood)
        ? data.mood
        : passed ? "happy" : "encourage";
      setRobotMood(mood, 3200);
      finishStreamingRobotMessage(
        streamMessage,
        String(data?.message || (passed ? "目標達成！ よくできました。" : "あと少し。出力を見直してみよう。")).slice(0, 240),
        passed,
      );
    } catch {
      if (requestId !== tutorRequestSequence) {
        discardStreamingRobotMessage(streamMessage);
        return;
      }
      setRobotMood("encourage", 2400);
      finishStreamingRobotMessage(
        streamMessage,
        "実行できたね。出力と目標が同じになっているか、見比べてみよう。",
      );
    } finally {
      if (requestId === tutorRequestSequence) setTutorBusy(false);
    }
  }

  async function generateOpenEndedLesson(repairNote = "", onCode = () => {}) {
    const text = await callGeminiStream(
        [
          "あなたはPopCorn言語のやさしい先生です。",
          "基礎8問を終えた学習者向けの、少し発展的な練習問題を1つ作ってください。",
          "PopCornは `>>` で値を流し、通常の文は `.`、ブロックは `:` で開き、本体を字下げします（`{ }` のブロックはありません）。関数定義は `pop` を使います。数値型は `Num` のみです。",
          "使えるもの: Display, Map as name:, Filter as name:, Reduce(0) as (acc, item):, SortDesc as name:, Check as name: と字下げした when 条件: / else:, Update as name:, Fork as name:, Try: と Catch as err:, 式渡し Map (@ * 2), 処理名渡し Map Length, 後置 `when 条件.`, Range, Sum, Length, Random, Get。",
          "標準関数を `>>` なしで `Range(1, 6)` や `Sum()` のように単独呼び出ししてはいけません。",
          "標準関数は `(1, 6) >> Range >> values.`、`values >> Sum >> total.`、`items >> Get(0)` のように、必ず `>>` の右側に書いてください。",
          "ブロックは提示した `Map as name:` と字下げの形を崩さないでください。",
          "最終結果は必ず `>> Display.` で表示してください。",
          "starterには、学習者が必ず修正しなければ目標を達成できない誤りを一つだけ残してください。",
          "starterとsolutionは、変数名や空白だけでなく、演算子・条件・値・処理段階のいずれかが意味的に異なる必要があります。",
          "starterをそのまま実行して正解になる問題は絶対に作らないでください。",
          "solutionは必ず、その誤りを直した実行可能な完成形にしてください。",
          "InputとRandomは使わず、同じ入力なら常に同じ結果になる問題にしてください。",
          "学習者が作りたいものを単に題名へ入れるのではなく、その用途で本当に使うデータと計算に反映してください。",
          "買い物の集計、ゲームの得点判定、予定や記録の整理など、結果の使い道が分かる実利的な題材にしてください。",
          "可能なら Filter の後に Sum を使うなど、既習機能を2段階以上組み合わせてください。",
          "次の検査済みの形を参考に、値・名前・式を題材に合わせて変更してください。",
          "Mapの形:\n[1, 2, 3] >> Map as value:\n    value * 2.\n>> result.\nresult >> Display.",
          "Filterの形:\n[1, 2, 3, 4] >> Filter as value:\n    value % 2 == 0.\n>> result.\nresult >> Display.",
          "Reduceの形:\n[1, 2, 3] >> Reduce(0) as (acc, item):\n    acc + item.\n>> result.\nresult >> Display.",
          "二段階集計の形:\n[120, 80, 250] >> Filter as price:\n    price >= 100.\n>> selected.\nselected >> Sum >> total.\ntotal >> Display.",
          learnerProfileSummary(),
          `これまでの学習記録: ${learningSummary()}`,
          `これまでの会話:\n${recentTutorConversation() || "なし"}`,
          `今回の難易度方針: ${nextDifficultyGuidance()}`,
          `基礎8問の後に解いたAI問題数: ${tutorLearning.aiCompleted || 0}`,
          repairNote
            ? `前回の案は検査に失敗しました: ${repairNote}\n同じ誤りを直し、完全なJSONを返してください。`
            : "",
          "JSONだけを返してください。",
          '形式: {"title":"短いタイトル","goal":"目標","starter":"未完成コード","solution":"完成コード","hints":["ヒント1","ヒント2"]}',
        ].filter(Boolean).join("\n"),
        true,
        "lesson",
        (partialText) => {
          const starter = extractPartialJsonString(partialText, "starter");
          if (starter) onCode(starter);
        },
      );
    const data = parseJsonText(text);
    if (!data?.starter || !data?.solution || !data?.goal) {
      throw new Error("AIの問題形式を読み取れませんでした");
    }
    if (!hasFinalDisplay(data.starter) || !hasFinalDisplay(data.solution)) {
      throw new Error("最後に Display を使う問題を作れませんでした");
    }
    if (
      String(data.starter).replace(/\s+/g, "") ===
      String(data.solution).replace(/\s+/g, "")
    ) {
      throw new Error("開始コードが完成コードと同じです");
    }
    if (/\b(?:Input|Random)\b/.test(`${data.starter}\n${data.solution}`)) {
      throw new Error("事前実行できない Input または Random が含まれています");
    }
    const [starterValidation, solutionValidation] = await Promise.all([
      validateGeneratedSource(data.starter),
      validateGeneratedSource(data.solution),
    ]);
    if (!solutionValidation.ok) {
      throw new Error(
        `完成コードに未定義の文法があります: ${
          solutionValidation.error || "構文エラー"
        }`,
      );
    }
    const solutionRun = await preflightGeneratedSource(data.solution);
    if (!solutionRun.ok) {
      throw new Error(`完成コードを実行できません: ${solutionRun.error || "実行エラー"}`);
    }
    if (starterValidation.ok) {
      const starterRun = await preflightGeneratedSource(data.starter);
      if (
        starterRun.ok &&
        JSON.stringify([starterRun.result, starterRun.output]) ===
          JSON.stringify([solutionRun.result, solutionRun.output])
      ) {
        throw new Error("開始コードがすでに正解と同じ結果を出します");
      }
    }
    return {
      data,
      starterIssue: starterValidation.ok
        ? ""
        : String(starterValidation.error || "開始コードの実行エラー"),
    };
  }

  function aiLessonFailureMessage(error) {
    const message = String(error?.message || "");
    if (error?.status === 429) {
      return "Geminiの利用上限に達したようです。少し待ってから、もう一度試してね。";
    }
    if (/文法|構文|Display|形式|読み取れ/.test(message)) {
      return "問題案は届いたけれど、PopCornの検査を通過できなかったよ。もう一度押すと別の案で試せるよ。";
    }
    return "Geminiとの通信に失敗したよ。接続を確認して、もう一度試してね。";
  }

  async function createAiLesson() {
    track("pc_ai_lesson");
    const sourceBeforeGeneration = getSource();
    const editorWasReadOnly = editor?.getReadOnly?.() || false;
    elements.advanceLessonButton.hidden = true;
    elements.runButton.disabled = true;
    if (editor) editor.setReadOnly(true);
    else elements.editorFallback.readOnly = true;
    setRobotMood("thinking");
    setTutorBusy(true);
    try {
      let data = null;
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const generated = await generateOpenEndedLesson(
            attempt > 0 ? String(lastError?.message || "") : "",
            (partialStarter) => {
              setSource(partialStarter, { markChanged: false, focus: false });
            },
          );
          data = generated.data;
          data.starterIssue = generated.starterIssue;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (!data) throw lastError || new Error("問題を生成できませんでした");
      aiLesson = {
        id: `ai-${Date.now()}`,
        dynamic: true,
        badge: `AI ${Number(tutorLearning.aiCompleted || 0) + 1}`,
        passed: false,
        title: data.title || "AI問題",
        goal: data.goal,
        intro: "Geminiが作ったその場限りの問題です。",
        starter: data.starter,
        solution: data.solution,
        hints: Array.isArray(data.hints) ? data.hints : [],
        starterIssue: data.starterIssue || "",
      };
      activeLessonId = aiLesson.id;
      hintIndex = 0;
      setSource(aiLesson.starter, { focus: false });
      renderLesson();
      renderTutorConversation();
      await askRobot("ai_lesson_created", {
        extra: [
          `あなたが作った新しい問題の目標: ${aiLesson.goal}`,
          aiLesson.starterIssue
            ? `開始コードの事前検査で見つかった問題: ${aiLesson.starterIssue}\nこれは学習者が直す課題です。答えを直接言わず、最初に見る場所を伝えてください。`
            : "開始コードは事前検査を通過しました。",
        ].join("\n"),
        fallback: `${aiLesson.title}\n${aiLesson.goal}\nできたら答え合わせしてね。`,
      });
    } catch (error) {
      console.warn("AI lesson generation failed", error);
      setSource(sourceBeforeGeneration, { markChanged: false, focus: false });
      setRobotMood("encourage", 1800);
      robotSpeak(aiLessonFailureMessage(error));
      renderLesson();
    } finally {
      if (editor) editor.setReadOnly(editorWasReadOnly);
      else elements.editorFallback.readOnly = false;
      elements.runButton.disabled = !runtimeReady || running;
      setTutorBusy(false);
    }
  }

  function explainLessonError(error) {
    const text = String(error ?? "");
    const localized = localizeError(error);
    if (text.includes("SyntaxError")) {
      setRobotMood("encourage", 1800);
      return `文法を読み取れなかったよ。\n${localized}\n\`. \` や \`{\` / \`}\`、括弧の閉じ忘れを確認してみよう。`;
    }
    if (text.includes("Undefined") || text.includes("not defined")) {
      return `まだ名前が作られていないようです。\n${localized}\n名前を付けるパイプが先に実行されているか見てみよう。`;
    }
    return `実行中に問題を見つけました。\n${localized}\n慌てなくて大丈夫。ヒントも使えます。`;
  }

  function saveTutorLearning() {
    localStorage.setItem(STORAGE.tutorLearning, JSON.stringify(tutorLearning));
  }

  function recordLearning(kind, lessonId, detail = "") {
    if (!lessonId) return;
    const stats = tutorLearning.lessons[lessonId] || {
      attempts: 0,
      failures: 0,
      hints: 0,
      answers: 0,
      successes: 0,
      lastIssue: "",
    };
    if (kind === "success") {
      stats.attempts += 1;
      stats.successes += 1;
    } else if (kind === "failure") {
      stats.attempts += 1;
      stats.failures += 1;
      stats.lastIssue = String(detail).slice(0, 180);
    } else if (kind === "hint") {
      stats.hints += 1;
    } else if (kind === "answer") {
      stats.answers = (stats.answers || 0) + 1;
    }
    tutorLearning.lessons[lessonId] = stats;
    tutorLearning.recent = [
      ...(tutorLearning.recent || []),
      {
        kind,
        lessonId,
        detail: String(detail).slice(0, 180),
      },
    ].slice(-8);
    saveTutorLearning();
  }

  function learningSummary() {
    const entries = Object.entries(tutorLearning.lessons || {});
    if (!entries.length) return "まだ記録はありません";
    return entries.map(([id, stats]) =>
      `${id}: 挑戦${stats.attempts || 0}回、失敗${stats.failures || 0}回、` +
      `ヒント${stats.hints || 0}回、答え表示${stats.answers || 0}回、正解${stats.successes || 0}回` +
      (stats.lastIssue ? `、直近の課題「${stats.lastIssue}」` : "")
    ).join(" / ");
  }

  function nextDifficultyGuidance() {
    const stats = Object.values(tutorLearning.lessons || {});
    const failures = stats.reduce((sum, item) => sum + (item.failures || 0), 0);
    const hints = stats.reduce((sum, item) => sum + (item.hints || 0), 0);
    const answers = stats.reduce((sum, item) => sum + (item.answers || 0), 0);
    const successes = stats.reduce((sum, item) => sum + (item.successes || 0), 0);
    if (failures >= successes + 2 || hints + answers >= successes + 2) {
      return "一度に直す場所を一つにし、具体例を含むやさしい説明にする";
    }
    if (successes >= 3 && failures === 0 && hints === 0) {
      return "構文の骨格は変えず、値や題材を少し考えさせる内容にする";
    }
    return "一度に一つの概念を扱い、現在の標準的な難しさを保つ";
  }

  async function answerLessonQuestion(question) {
    const lesson = currentLesson();
    if (!lesson) {
      robotSpeak("レッスンを準備しています。少し待ってね。");
      return;
    }
    const requestId = ++tutorRequestSequence;
    setRobotMood("thinking");
    setTutorBusy(true);
    const streamMessage = beginStreamingRobotMessage();
    try {
      const text = await callGeminiStream(
        [
          "あなたはPopCorn Playgroundに住むロボット先生です。",
          "短く自然な日本語で、質問に直接答えてください。",
          "完成コードを丸ごと渡さず、理解できる次の一手を示してください。",
          "PopCornでは、通常の文は `.` で終え、ブロックは `:` で開いて本体を字下げします（`{ }` のブロックはありません。ブロックで終わる文とブロック内の最後の文は `.` を省略できます）。",
          ">> は左の値を右へ流します。すべての標準関数は元の値を破壊しません。",
          "不確かな仕様を作らず、分からない場合は仕様書を確認するよう伝えてください。",
          "JSONだけを返してください。",
          '形式: {"message":"回答","mood":"neutral"}',
          "moodは neutral, happy, thinking, encourage, sad, surprised のいずれかです。",
          learnerProfileSummary(),
          `現在の目標: ${lesson.goal}`,
          `現在のコード:\n${getSource()}`,
          `診断:\n${elements.diagnosticsPanel.textContent}`,
          `直前の会話:\n${recentTutorConversation() || "なし"}`,
          `質問: ${question}`,
        ].join("\n\n"),
        true,
        "chat",
        (partialText) => {
          if (requestId !== tutorRequestSequence) return;
          updateStreamingRobotMessage(
            streamMessage,
            extractPartialJsonString(partialText, "message").slice(0, 320),
          );
        },
      );
      if (requestId !== tutorRequestSequence) {
        discardStreamingRobotMessage(streamMessage);
        return;
      }
      const data = parseJsonText(text);
      const moods = ["neutral", "happy", "thinking", "encourage", "sad", "surprised"];
      const mood = moods.includes(data?.mood) ? data.mood : "neutral";
      setRobotMood(mood, 3000);
      finishStreamingRobotMessage(
        streamMessage,
        String(data?.message || "もう少し詳しく教えてくれる？").slice(0, 320),
      );
    } catch {
      if (requestId !== tutorRequestSequence) {
        discardStreamingRobotMessage(streamMessage);
        return;
      }
      setRobotMood("sad", 2400);
      finishStreamingRobotMessage(
        streamMessage,
        "うまく考えを届けられなかったよ。少し待って、もう一度聞いてみてね。",
      );
    } finally {
      if (requestId === tutorRequestSequence) setTutorBusy(false);
    }
  }

  function showLessonOverview() {
    if (!lessons.length) return;
    const overview = lessons.map((lesson, index) => {
      const mark = completedLessons.has(lesson.id) ? "✓" : index === lessonIndex ? "→" : "・";
      return `${mark} ${lesson.badge} ${lesson.title}`;
    }).join("\n");
    askRobot("course_overview", {
      extra: `コース一覧:\n${overview}`,
      fallback: `基礎コース一覧\n${overview}`,
    });
  }

  function advanceLesson() {
    if (aiLesson || lessonIndex >= lessons.length - 1) {
      void createAiLesson();
      return;
    }
    selectLesson(lessonIndex + 1);
  }

  function checkOrAdvanceLesson() {
    track("pc_lesson_check", currentLesson()?.dynamic ? "ai" : activeLessonId);
    const lesson = currentLesson();
    const canAdvance = lesson &&
      (completedLessons.has(lesson.id) || lesson.passed);
    if (canAdvance) {
      elements.checkLessonButton.disabled = true;
      advanceLesson();
      return;
    }
    startRun();
  }

  function previousLesson() {
    if (aiLesson) {
      aiLesson = null;
      activeLessonId = null;
      renderLesson();
      openCurrentLesson({ introduction: true });
      return;
    }
    selectLesson(lessonIndex - 1);
  }

  function formatSource() {
    track("pc_format");
    if (viewerActive) { showToast(activeFile === SPEC_FILE ? L("仕様書は、整形できません", "The specification can't be formatted") : L("画像やバイナリのファイルは、整形できません", "Images and binary files can't be formatted")); return; }
    const formatter = window.PopCornFormatter;
    if (!formatter) {
      showToast(L("整形機能を読み込めませんでした", "Could not load the formatter"));
      return;
    }
    const formatted = formatter.formatDocument(getSource(), 4);
    setSource(formatted);
    showToast(L("VS Codeと同じ規則でコードを整えました ✦", "Formatted with the same rules as VS Code ✦"));
  }

  async function copyText(text, message) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(message);
    } catch {
      showToast(L("クリップボードへコピーできませんでした", "Could not copy to the clipboard"));
    }
  }

  // 英語版は、サンプルのファイル名も中身も英語なので、ファイルを別に持つ。
  const FS_KEY = `popcorn.playground.fs.v2${EN ? ".en" : ""}`;
  const BLOCK_BACKUP_KEY = "popcorn.playground.fs.backup.colon-blocks";
  const SPEC_FILE = "specification.md";
  let files = {};
  let folders = [];
  let openTabs = [];
  let expanded = [];
  let selected = "main.pop";
  let activeFile = "main.pop";

  const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
  const baseOf = (path) => path.slice(path.lastIndexOf("/") + 1);
  const joinPath = (folder, name) => (folder ? `${folder}/${name}` : name);

  function allFolders() {
    const set = new Set(folders);
    Object.keys(files).forEach((path) => {
      let parent = parentOf(path);
      while (parent) { set.add(parent); parent = parentOf(parent); }
    });
    return [...set];
  }

  function isFolder(path) {
    return allFolders().includes(path) && files[path] === undefined;
  }

  const SAMPLES_DIR = "samples";
  const SAMPLES_SEEDED_KEY = `popcorn.playground.samples.seeded.v3${EN ? ".en" : ""}`;
  const SAMPLES_HASH_KEY = `popcorn.playground.samples.hash.v4${EN ? ".en" : ""}`;

  function hashText(text) {
    let h = 5381;
    for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return `${h.toString(36)}-${text.length.toString(36)}`;
  }

  // 「分類｜題名」の題名。
  function sampleTitle(title) {
    return String(title).split("｜").at(-1).trim();
  }

  function sampleFileName(title) {
    const name = sampleTitle(title).replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
    return name || "sample";
  }

  function assignSamplePaths() {
    const used = new Set();
    examples.forEach((item) => {
      const name = sampleFileName(item.title);
      let path = joinPath(SAMPLES_DIR, item.file || `${name}.pop`);
      for (let n = 2; used.has(path); n += 1) path = joinPath(SAMPLES_DIR, `${name}-${n}.pop`);
      used.add(path);
      item.samplePath = path;
    });
  }

  function seedSamples() {
    assignSamplePaths();
    let hashes = {};
    let legacy = [];
    try { hashes = JSON.parse(localStorage.getItem(SAMPLES_HASH_KEY) || "{}") || {}; } catch {}
    try { legacy = JSON.parse(localStorage.getItem(SAMPLES_SEEDED_KEY) || "[]") || []; } catch {}
    let changed = false;
    // ファイル名の決まったサンプルは、前の名前（題名.pop）で置いたものを、書きかえていなければ改名する
    examples.filter((item) => item.file).forEach((item) => {
      const path = item.samplePath;
      const old = joinPath(SAMPLES_DIR, `${sampleFileName(item.title)}.pop`);
      if (files[old] === undefined || files[path] !== undefined || hashText(files[old]) !== hashes[old]) return;
      files[path] = files[old];
      hashes[path] = hashes[old];
      delete files[old];
      openTabs = openTabs.map((tab) => (tab === old ? path : tab));
      if (activeFile === old) activeFile = path;
      if (selected === old) selected = path;
      changed = true;
    });
    examples.forEach((item) => {
      const path = item.samplePath;
      const want = hashText(item.code);
      const have = files[path];
      if (have === undefined) {
        if (path in hashes || legacy.includes(path)) return;
        files[path] = item.code;
        hashes[path] = want;
        changed = true;
        return;
      }
      if (have === item.code) {
        if (hashes[path] !== want) { hashes[path] = want; changed = true; }
        return;
      }
      if (path in hashes && hashText(have) === hashes[path]) {
        files[path] = item.code;
        hashes[path] = want;
        changed = true;
        if (activeFile === path) setSource(item.code, { markChanged: false, focus: false });
      }
    });
    if (!changed) return;
    try { localStorage.setItem(SAMPLES_HASH_KEY, JSON.stringify(hashes)); } catch {}
    persistFiles();
    renderExplorer();
  }

  function openSample(item) {
    if (!item.samplePath) assignSamplePaths();
    const path = item.samplePath;
    if (files[path] === undefined) files[path] = item.code;
    if (!expanded.includes(SAMPLES_DIR)) expanded.push(SAMPLES_DIR);
    openFile(path);
  }

  function persistFiles() {
    if (editorOwnsFile() && (editor || elements.editorFallback)) files[activeFile] = getSource();
    try {
      const stored = { ...files };
      unsaved.forEach((saved, path) => { if (stored[path] !== undefined) stored[path] = saved; });
      localStorage.setItem(FS_KEY, JSON.stringify({ files: stored, folders, openTabs, expanded, selected, active: activeFile }));
      return true;
    } catch {
      showToast(L("ブラウザーの保存容量がいっぱいで、保存できませんでした", "Could not save: the browser storage is full"));
      return false;
    }
  }

  function loadFileStore() {
    try {
      const saved = JSON.parse(localStorage.getItem(FS_KEY) || "null");
      if (saved && saved.files && Object.keys(saved.files).length) {
        files = saved.files;
        folders = saved.folders || [];
        openTabs = (saved.openTabs || []).filter((path) => files[path] !== undefined);
        expanded = saved.expanded || [];
        activeFile = files[saved.active] !== undefined ? saved.active : Object.keys(files)[0];
        selected = saved.selected || activeFile;
        if (!openTabs.includes(activeFile)) openTabs.push(activeFile);
        if (fileMode(activeFile) === "text") setSource(files[activeFile], { markChanged: false, focus: false });
        else showFile(activeFile);
        return;
      }
    } catch {}
    files = { "main.pop": getSource() };
    activeFile = "main.pop";
    selected = activeFile;
    openTabs = [activeFile];
    persistFiles();
  }

  // 画像やバイナリのファイルは、localStorage に data URL（base64）の文字列で持つ。
  const IMAGE_TYPES = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    svg: "image/svg+xml", bmp: "image/bmp", ico: "image/x-icon", avif: "image/avif",
  };
  const DATA_URL = /^data:([\w.+-]+\/[\w.+-]+);base64,/;
  const MAX_BINARY_BYTES = 1.5 * 1024 * 1024;
  const extOf = (path) => (/\.([^./]+)$/.exec(path)?.[1] || "").toLowerCase();
  const imageType = (path) => IMAGE_TYPES[extOf(path)] || null;

  function looksBinary(text) {
    const sample = text.slice(0, 8192);
    if (sample.includes("\u0000")) return true;
    const broken = (sample.match(/�/g) || []).length;
    return broken >= 8 && broken / sample.length > 0.02;
  }

  // text: エディターで開く / image: 画像ビューアー / broken: 画像のはずが中身が画像ではない
  // binary: 文字ではないファイル / spec: 仕様書
  function fileMode(path) {
    if (path === SPEC_FILE) return "spec";
    const content = files[path];
    if (typeof content !== "string") return "text";
    const data = DATA_URL.exec(content);
    if (data) return data[1].startsWith("image/") ? "image" : "binary";
    if (extOf(path) === "svg" && /<svg[\s>]/i.test(content)) return "image";
    if (imageType(path)) return "broken";
    if (looksBinary(content)) return "binary";
    return "text";
  }

  function editorOwnsFile() {
    return !viewerActive && files[activeFile] !== undefined;
  }

  function textFilesOnly() {
    return Object.fromEntries(Object.entries(files).filter(([path]) => fileMode(path) === "text"));
  }

  function leaveViewer() {
    let target = openTabs.find((path) => files[path] !== undefined && fileMode(path) === "text")
      ?? Object.keys(files).find((path) => fileMode(path) === "text");
    if (!target) {
      target = uniquePath("main.pop");
      files[target] = "";
    }
    if (!openTabs.includes(target)) openTabs.push(target);
    activeFile = target;
    selected = target;
    showFile(target);
    renderExplorer();
  }

  function bytesToDataUrl(bytes, type) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(binary)}`;
  }

  function dataUrlBytes(content) {
    const binary = atob(content.slice(content.indexOf(",") + 1));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }

  function formatBytes(size) {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / 1024 / 1024).toFixed(2)} MB`;
  }

  function fileByteSize(content) {
    return DATA_URL.test(content) ? dataUrlBytes(content).length : new Blob([content]).size;
  }

  function fileBlob(path, content) {
    const data = DATA_URL.exec(content);
    if (data) return new Blob([dataUrlBytes(content)], { type: data[1] });
    const type = extOf(path) === "svg" ? "image/svg+xml" : "text/plain";
    return new Blob([content], { type: `${type};charset=utf-8` });
  }

  // 取り込むファイルが文字なら文字のまま、画像やバイナリなら data URL にして持つ。
  async function readUpload(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = imageType(file.name);
    if (type !== "image/svg+xml") {
      let text = null;
      if (!type) {
        try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch {}
      }
      if (text === null || text.includes("\u0000")) {
        if (bytes.length > MAX_BINARY_BYTES) {
          showToast(L(`「${file.name}」は大きすぎて取り込めません（${formatBytes(MAX_BINARY_BYTES)} まで）`, `"${file.name}" is too large to upload (up to ${formatBytes(MAX_BINARY_BYTES)})`));
          return null;
        }
        return bytesToDataUrl(bytes, type || file.type || "application/octet-stream");
      }
      return text;
    }
    return new TextDecoder().decode(bytes);
  }

  function replaceWithUpload(path) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = imageType(path) ? "image/*" : "";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      const content = await readUpload(file);
      if (content === null) return;
      const before = files[path];
      files[path] = content;
      if (!persistFiles()) { files[path] = before; return; }
      if (activeFile === path) showFile(path);
      renderExplorer();
      showToast(L(`${baseOf(path)} を差し替えました`, `Replaced ${baseOf(path)}`));
    });
    input.click();
  }

  function setViewerStatus(position, size) {
    elements.cursorStatus.textContent = position;
    elements.characterStatus.textContent = size;
  }

  let mediaObserver = null;

  function renderMedia(path, mode) {
    mediaObserver?.disconnect();
    const view = elements.mediaView;
    const content = files[path] ?? "";
    const name = baseOf(path);
    const size = formatBytes(fileByteSize(content));
    view.dataset.mode = mode;
    if (mode === "image") {
      const src = DATA_URL.test(content) ? content : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`;
      view.innerHTML = `<div class="media-stage fit"><img class="media-image" alt="${escapeHtml(name)}" draggable="false"></div><p class="media-caption" aria-live="polite"></p>`;
      const stage = view.querySelector(".media-stage");
      const image = view.querySelector(".media-image");
      const caption = view.querySelector(".media-caption");
      const describe = () => {
        const fit = stage.classList.contains("fit");
        const shrunk = fit && (image.naturalWidth > image.clientWidth + 1 || image.naturalHeight > image.clientHeight + 1);
        const zoom = shrunk ? `${Math.round((image.clientWidth / image.naturalWidth) * 100)}%` : "100%";
        caption.textContent = `${image.naturalWidth} × ${image.naturalHeight} · ${size} · ${zoom}`;
        stage.dataset.tip = fit ? (shrunk ? L("クリックで実際の大きさ", "Click for actual size") : "") : L("クリックで画面に合わせる", "Click to fit");
        stage.classList.toggle("zoomable", shrunk || !fit);
      };
      image.addEventListener("load", () => {
        setViewerStatus(`${image.naturalWidth} × ${image.naturalHeight}`, size);
        describe();
      }, { once: true });
      image.addEventListener("error", () => renderMedia(path, "broken"), { once: true });
      stage.addEventListener("click", () => {
        if (!stage.classList.contains("zoomable")) return;
        stage.classList.toggle("fit");
        describe();
      });
      mediaObserver?.disconnect();
      mediaObserver = new ResizeObserver(() => { if (image.naturalWidth) describe(); });
      mediaObserver.observe(stage);
      image.src = src;
      setViewerStatus(L("画像", "Image"), size);
      return;
    }
    const broken = mode === "broken";
    const title = broken ? L("この画像は表示できません", "This image can't be shown") : L("このファイルは文字ではないため、エディターでは表示できません", "This file isn't text, so the editor can't show it");
    const detail = broken
      ? L("中身が画像として読めません。前のバージョンで取り込んだ画像は、取り込むときに壊れていることがあります。元の画像を選び直すと、ここで見られるようになります。", "Its contents can't be read as an image. Images uploaded by an older version may have broken on upload. Choose the original image again to see it here.")
      : L("画像やバイナリのファイルは、編集すると壊れてしまうため、ここでは開きません。ダウンロードすると、ほかのアプリで開けます。", "Images and binary files break when edited, so they don't open here. Download the file to open it in another app.");
    const action = broken
      ? `<button type="button" class="dialog-btn primary" data-media-action="replace">${PopIcons.icon("cloud-upload")}<span>${L("画像を選び直す", "Choose the image again")}</span></button>`
      : "";
    view.innerHTML = `<div class="media-notice" role="status"><span class="media-notice-icon" aria-hidden="true">${PopIcons.icon(broken ? "file-media" : "file-binary")}</span><p class="media-notice-title">${title}</p><p class="media-notice-detail">${detail}</p><div class="media-notice-actions">${action}<button type="button" class="dialog-btn" data-media-action="download">${PopIcons.icon("cloud-download")}<span>${L("ダウンロード", "Download")}</span></button></div></div>`;
    view.querySelector("[data-media-action=\"replace\"]")?.addEventListener("click", () => replaceWithUpload(path));
    view.querySelector("[data-media-action=\"download\"]").addEventListener("click", () => downloadFile(path));
    setViewerStatus(broken ? L("画像", "Image") : L("バイナリ", "Binary"), size);
  }

  let editing = null;
  let dragPath = null;

  function fileIconName(path) {
    if (path === SPEC_FILE || /\.md$/i.test(path)) return "markdown";
    if (imageType(path) || /^data:image\//.test(files[path] ?? "")) return "file-media";
    if (DATA_URL.test(files[path] ?? "")) return "file-binary";
    return "file";
  }

  function fileKind(path) {
    if (path === SPEC_FILE || /\.md$/i.test(path)) return "md";
    if (/\.(pop|popcorn)$/i.test(path)) return "pop";
    if (fileIconName(path) === "file-media") return "img";
    if (fileIconName(path) === "file-binary") return "bin";
    return "txt";
  }

  function renderBreadcrumbs() {
    const parts = activeFile.split("/");
    elements.activeName.innerHTML = parts.map((part, index) => {
      const last = index === parts.length - 1;
      const icon = last ? `<span class="crumb-icon" data-kind="${fileKind(activeFile)}" aria-hidden="true"></span>` : "";
      return `<span class="crumb${last ? " current" : ""}">${icon}${escapeHtml(part)}</span>`;
    }).join(`<span class="crumb-sep" aria-hidden="true">${PopIcons.icon("chevron-right")}</span>`);
  }

  function renderTabs() {
    const counts = {};
    openTabs.forEach((path) => { counts[baseOf(path)] = (counts[baseOf(path)] || 0) + 1; });
    elements.editorTabs.innerHTML = openTabs.map((path) => {
      const on = path === activeFile;
      const hint = counts[baseOf(path)] > 1 && parentOf(path) ? `<small>${escapeHtml(parentOf(path))}</small>` : "";
      return `<div class="etab${on ? " active" : ""}${unsaved.has(path) ? " dirty" : ""}" role="tab" aria-selected="${on}" draggable="true" title="${escapeHtml(path)}" data-tab="${escapeHtml(path)}"><span class="etab-name">${escapeHtml(baseOf(path))}</span>${hint}<button type="button" class="etab-close" data-close="${escapeHtml(path)}" aria-label="${escapeHtml(L(`${baseOf(path)} を閉じる`, `Close ${baseOf(path)}`))}">${PopIcons.icon("close")}</button></div>`;
    }).join("");
    renderBreadcrumbs();
    elements.editorTabs.querySelector(".etab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    document.dispatchEvent(new CustomEvent("pop:files"));
  }

  function editRow(depth, kind, value) {
    const icon = kind === "folder" ? "folder" : fileIconName(value || "a.pop");
    return `<li class="file-row editing" role="none"><div class="file-item editing" style="--depth:${depth}">${"<span class=\"indent\"></span>".repeat(depth)}<span class="twistie" aria-hidden="true">${kind === "folder" ? PopIcons.icon("chevron-right") : ""}</span><span class="ci" aria-hidden="true">${PopIcons.icon(icon)}</span><input class="file-name-input" type="text" spellcheck="false" autocomplete="off" aria-label="${L("名前", "Name")}" value="${escapeHtml(value)}"></div><p class="file-name-error" hidden></p></li>`;
  }

  function renderExplorer() {
    const all = allFolders();
    const html = [];
    const walk = (folder, depth) => {
      if (editing && editing.mode !== "rename" && editing.parent === folder) {
        html.push(editRow(depth, editing.mode === "newfolder" ? "folder" : "file", ""));
      }
      const subFolders = all.filter((f) => parentOf(f) === folder).sort((a, b) => a.localeCompare(b));
      const subFiles = Object.keys(files).filter((f) => parentOf(f) === folder).sort((a, b) => a.localeCompare(b));
      const row = (path, kind, open) => {
        if (editing && editing.mode === "rename" && editing.path === path) {
          html.push(editRow(depth, kind, baseOf(path)));
          return;
        }
        const sel = path === selected ? " selected" : "";
        const act = kind === "file" && path === activeFile ? " active" : "";
        const icon = PopIcons.icon(kind === "folder" ? (open ? "folder-opened" : "folder") : fileIconName(path));
        const twistie = kind === "folder" ? PopIcons.icon(open ? "chevron-down" : "chevron-right") : "";
        html.push(`<li class="file-row" role="none"><button type="button" role="treeitem" class="file-item${sel}${act}" draggable="true" style="--depth:${depth}" data-path="${escapeHtml(path)}" data-kind="${kind}"${kind === "folder" ? ` aria-expanded="${open}"` : ""} aria-selected="${Boolean(sel)}" tabindex="${sel ? 0 : -1}">${"<span class=\"indent\"></span>".repeat(depth)}<span class="twistie" aria-hidden="true">${twistie}</span><span class="ci" aria-hidden="true">${icon}</span><span class="file-name">${escapeHtml(baseOf(path))}</span></button></li>`);
      };
      subFolders.forEach((f) => {
        const open = expanded.includes(f) || Boolean(editing && editing.mode !== "rename" && (editing.parent === f || editing.parent.startsWith(`${f}/`)));
        row(f, "folder", open);
        if (open) walk(f, depth + 1);
      });
      subFiles.forEach((f) => row(f, "file", false));
    };
    walk("", 0);
    html.push(`<li class="file-sep" role="none" aria-hidden="true"></li>`);
    html.push(`<li class="file-row" role="none"><button type="button" role="treeitem" class="file-item virtual${activeFile === SPEC_FILE ? " active" : ""}${selected === SPEC_FILE ? " selected" : ""}" style="--depth:0" data-spec="1" tabindex="${selected === SPEC_FILE ? 0 : -1}"><span class="twistie" aria-hidden="true"></span><span class="ci" aria-hidden="true">${PopIcons.icon("markdown")}</span><span class="file-name">${SPEC_FILE}</span><span class="file-badge">${L("読み取り専用", "Read-only (JA)")}</span></button></li>`);
    elements.fileList.innerHTML = html.join("");
    if (!elements.fileList.querySelector("[tabindex=\"0\"]")) elements.fileList.querySelector(".file-item")?.setAttribute("tabindex", "0");
    renderTabs();
    if (editing) bindEditInput();
  }

  function bindEditInput() {
    const input = elements.fileList.querySelector(".file-name-input");
    if (!input) return;
    const error = elements.fileList.querySelector(".file-name-error");
    input.focus();
    const dot = input.value.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 && editing.mode === "rename" && !isFolder(editing.path) ? dot : input.value.length);
    input.scrollIntoView({ block: "nearest" });
    const validate = () => {
      const message = nameProblem(input.value.trim());
      error.textContent = message || "";
      error.hidden = !message;
      input.classList.toggle("invalid", Boolean(message));
      return message;
    };
    input.addEventListener("input", validate);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        if (!validate()) commitEdit(input.value.trim());
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelEdit();
      }
    });
    input.addEventListener("blur", () => {
      if (!editing) return;
      if (validate() || !input.value.trim()) cancelEdit();
      else commitEdit(input.value.trim());
    });
  }

  function nameProblem(name) {
    if (!name) return editing && editing.mode === "rename" ? L("名前を入れてください", "Enter a name") : "";
    if (/[\\/:*?"<>|]/.test(name)) return L("使えない文字があります", "The name has a character that can't be used");
    if (name === "." || name === "..") return L("この名前は使えません", "This name can't be used");
    const parent = editing.mode === "rename" ? parentOf(editing.path) : editing.parent;
    const path = joinPath(parent, editing.mode === "newfile" && !name.includes(".") ? `${name}.pop` : name);
    if (editing.mode === "rename" && path === editing.path) return "";
    if (files[path] !== undefined || allFolders().includes(path)) return L(`「${baseOf(path)}」はもうあります`, `"${baseOf(path)}" already exists`);
    return "";
  }

  function cancelEdit() {
    if (!editing) return;
    editing = null;
    renderExplorer();
    focusSelectedItem();
  }

  function commitEdit(name) {
    const current = editing;
    editing = null;
    if (!current || !name) { renderExplorer(); return; }
    if (current.mode === "rename") {
      relocate(current.path, joinPath(parentOf(current.path), name));
    } else if (current.mode === "newfolder") {
      const path = joinPath(current.parent, name);
      folders.push(path);
      if (current.parent && !expanded.includes(current.parent)) expanded.push(current.parent);
      selected = path;
      persistFiles();
      renderExplorer();
      focusSelectedItem();
    } else {
      const path = joinPath(current.parent, name.includes(".") ? name : `${name}.pop`);
      files[path] = "";
      if (current.parent && !expanded.includes(current.parent)) expanded.push(current.parent);
      track("pc_new_file");
      openFile(path);
    }
  }

  function focusSelectedItem() {
    const focus = () => {
      const item = [...elements.fileList.querySelectorAll(".file-item[data-path], .file-item[data-spec]")]
        .find((el) => (el.dataset.path ?? SPEC_FILE) === selected);
      item?.focus({ preventScroll: false });
    };
    focus();
    requestAnimationFrame(focus);
  }

  function targetFolder() {
    if (selected && isFolder(selected)) return selected;
    if (selected === SPEC_FILE) return "";
    return parentOf(selected || "");
  }

  function uniquePath(path) {
    if (files[path] === undefined && !allFolders().includes(path)) return path;
    const folder = parentOf(path);
    const name = baseOf(path);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    let n = 2;
    while (files[joinPath(folder, `${stem}-${n}${ext}`)] !== undefined || allFolders().includes(joinPath(folder, `${stem}-${n}${ext}`))) n += 1;
    return joinPath(folder, `${stem}-${n}${ext}`);
  }

  function renderMarkdown(md) {
    const inline = (t) => escapeHtml(t)
      .replace(/``\s+(.+?)\s+``|`([^`]+)`/g, (_, double, single) => `<code>${double ?? single}</code>`)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    const lines = md.replace(/\r\n/g, "\n").split("\n");
    const html = [];
    let i = 0;
    const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l);
    const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
    const isBullet = (l) => /^([-*] |\d+\. )/.test(l);
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i += 1; continue; }
      if (line.startsWith("```")) {
        const buf = [];
        i += 1;
        while (i < lines.length && !lines[i].startsWith("```")) { buf.push(lines[i]); i += 1; }
        i += 1;
        html.push(`<pre><code>${escapeHtml(buf.join("\n"))}</code></pre>`);
        continue;
      }
      const h = /^(#{1,3}) (.+)$/.exec(line);
      if (h) { html.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i += 1; continue; }
      if (isTableRow(line) && i + 1 < lines.length && /^\s*\|[\s|:-]+\|\s*$/.test(lines[i + 1])) {
        const head = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && isTableRow(lines[i])) { rows.push(cells(lines[i])); i += 1; }
        html.push(`<div class="md-table"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${
          rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")
        }</tbody></table></div>`);
        continue;
      }
      const list = /^([-*] |\d+\. )/.exec(line);
      if (list) {
        const ordered = /^\d+\. /.test(list[1]);
        const items = [];
        while (i < lines.length && (ordered ? /^\d+\. /.test(lines[i]) : /^[-*] /.test(lines[i]))) {
          items.push(lines[i].replace(/^([-*] |\d+\. )/, ""));
          i += 1;
        }
        const tag = ordered ? "ol" : "ul";
        html.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`);
        continue;
      }
      const para = [];
      while (i < lines.length && lines[i].trim() && !lines[i].startsWith("```") && !/^#{1,3} /.test(lines[i])
        && !isTableRow(lines[i]) && !isBullet(lines[i])) { para.push(lines[i]); i += 1; }
      html.push(`<p>${inline(para.join(" "))}</p>`);
    }
    return html.join("\n");
  }

  function showFile(path) {
    const mode = fileMode(path);
    viewerActive = mode !== "text";
    elements.mdView.hidden = mode !== "spec";
    elements.mediaView.hidden = !viewerActive || mode === "spec";
    if (editor) elements.editor.hidden = viewerActive;
    else elements.editorFallback.style.display = viewerActive ? "none" : "block";
    if (!viewerActive) { mediaObserver?.disconnect(); elements.mediaView.replaceChildren(); }
    if (mode === "spec") {
      elements.mdView.innerHTML = renderMarkdown(specText);
      elements.mdView.scrollTop = 0;
      return;
    }
    if (viewerActive) {
      renderMedia(path, mode);
      return;
    }
    setSource(files[path] ?? "", { markChanged: false });
    resizeEditor();
  }

  async function openSpec() {
    track("pc_spec");
    if (!specText) await loadSpecification();
    if (!specText) { showToast(L("仕様書を読み込めませんでした", "Could not load the specification")); return; }
    openFile(SPEC_FILE);
  }

  function openFile(path) {
    if (path !== SPEC_FILE && files[path] === undefined) return;
    if (path !== activeFile) {
      if (editorOwnsFile()) files[activeFile] = getSource();
      activeFile = path;
      showFile(path);
    }
    if (!openTabs.includes(path)) openTabs.push(path);
    selected = path;
    persistFiles();
    renderExplorer();
  }

  async function closeTab(path) {
    const index = openTabs.indexOf(path);
    if (index < 0) return;
    if (!(await confirmUnsaved([path]))) return;
    if (path === activeFile && editorOwnsFile()) files[activeFile] = getSource();
    openTabs.splice(index, 1);
    if (path === activeFile) {
      const next = openTabs[index] ?? openTabs[index - 1] ?? Object.keys(files)[0];
      if (!next) return;
      if (!openTabs.includes(next)) openTabs.push(next);
      activeFile = next;
      showFile(next);
      selected = next;
    }
    persistFiles();
    renderExplorer();
  }

  async function closeTabs(keep) {
    if (!(await confirmUnsaved(openTabs.filter((path) => !keep(path))))) return;
    const keepList = openTabs.filter(keep);
    if (!keepList.length) {
      closeTab(activeFile);
      openTabs = openTabs.filter((path) => path === activeFile);
      persistFiles();
      renderExplorer();
      return;
    }
    if (editorOwnsFile()) files[activeFile] = getSource();
    openTabs = keepList;
    if (!openTabs.includes(activeFile)) {
      activeFile = openTabs[0];
      selected = activeFile;
      showFile(activeFile);
    }
    persistFiles();
    renderExplorer();
  }

  function moveTab(path, before) {
    const from = openTabs.indexOf(path);
    if (from < 0 || path === before) return;
    openTabs.splice(from, 1);
    const to = before ? openTabs.indexOf(before) : -1;
    if (to < 0) openTabs.push(path); else openTabs.splice(to, 0, path);
    persistFiles();
    renderTabs();
  }

  function newFile(parent = targetFolder()) {
    if (sidebarCollapsed) setSidebarCollapsed(false);
    switchSidePanel("explorer");
    if (compactViewport.matches) setMobilePane("learn");
    editing = { mode: "newfile", parent };
    renderExplorer();
  }

  function newFolder(parent = targetFolder()) {
    if (sidebarCollapsed) setSidebarCollapsed(false);
    switchSidePanel("explorer");
    if (compactViewport.matches) setMobilePane("learn");
    editing = { mode: "newfolder", parent };
    renderExplorer();
  }

  function renameSelected(path = selected) {
    if (!path || path === SPEC_FILE) return;
    if (sidebarCollapsed) setSidebarCollapsed(false);
    switchSidePanel("explorer");
    selected = path;
    let parent = parentOf(path);
    while (parent) { if (!expanded.includes(parent)) expanded.push(parent); parent = parentOf(parent); }
    editing = { mode: "rename", path };
    renderExplorer();
  }

  function relocate(from, next) {
    if (from === next) { renderExplorer(); return false; }
    if (next.startsWith(`${from}/`)) { showToast(L("フォルダーを、その中へは移せません", "A folder can't be moved into itself")); renderExplorer(); return false; }
    if (files[next] !== undefined || allFolders().includes(next)) { showToast(L(`「${baseOf(next)}」はもうあります`, `"${baseOf(next)}" already exists`)); renderExplorer(); return false; }
    if (editorOwnsFile()) files[activeFile] = getSource();
    const remap = (path) => (path === from ? next : path.startsWith(`${from}/`) ? next + path.slice(from.length) : path);
    if (isFolder(from)) {
      Object.keys(files).forEach((path) => {
        if (path.startsWith(`${from}/`)) { files[remap(path)] = files[path]; delete files[path]; }
      });
      folders = folders.map(remap);
      if (!folders.includes(next)) folders.push(next);
      expanded = expanded.map(remap);
    } else {
      files[next] = files[from];
      delete files[from];
    }
    openTabs = openTabs.map(remap);
    [...unsaved.keys()].forEach((path) => { const to = remap(path); if (to !== path) { unsaved.set(to, unsaved.get(path)); unsaved.delete(path); } });
    activeFile = remap(activeFile);
    if (activeFile !== SPEC_FILE && (fileMode(activeFile) !== "text") !== viewerActive) showFile(activeFile);
    selected = next;
    const parent = parentOf(next);
    if (parent && !expanded.includes(parent)) expanded.push(parent);
    persistFiles();
    renderExplorer();
    focusSelectedItem();
    return true;
  }

  function movePath(from, folder) {
    if (!from || from === SPEC_FILE || parentOf(from) === folder) return false;
    return relocate(from, joinPath(folder, baseOf(from)));
  }

  function duplicatePath(path = selected) {
    if (!path || path === SPEC_FILE || isFolder(path)) return;
    if (path === activeFile && editorOwnsFile()) files[path] = getSource();
    const copy = uniquePath(joinPath(parentOf(path), baseOf(path).replace(/(\.[^.]+)?$/, L(" のコピー$1", " copy$1"))));
    files[copy] = files[path];
    selected = copy;
    persistFiles();
    renderExplorer();
    focusSelectedItem();
  }

  async function askConfirm(message, detail, okLabel) {
    if (window.PopShell?.confirm) return window.PopShell.confirm({ message, detail, okLabel });
    return window.confirm(message);
  }

  async function deleteSelected(path = selected) {
    if (!path || path === SPEC_FILE) return;
    const folder = isFolder(path);
    const ok = await askConfirm(
      folder ? L(`フォルダー「${baseOf(path)}」と、その中身を削除しますか？`, `Delete the folder "${baseOf(path)}" and everything in it?`) : L(`「${baseOf(path)}」を削除しますか？`, `Delete "${baseOf(path)}"?`),
      L("このブラウザーの中だけのファイルです。削除すると元に戻せません", "This file lives only in this browser. Deleting it can't be undone"),
      L("削除", "Delete"),
    );
    if (!ok) return;
    if (editorOwnsFile()) files[activeFile] = getSource();
    const doomed = (p) => p === path || p.startsWith(`${path}/`);
    Object.keys(files).filter(doomed).forEach((p) => { delete files[p]; unsaved.delete(p); });
    folders = folders.filter((p) => !doomed(p));
    expanded = expanded.filter((p) => !doomed(p));
    openTabs = openTabs.filter((p) => !doomed(p));
    if (!Object.keys(files).length) files["main.pop"] = "";
    if (!openTabs.length) openTabs.push(Object.keys(files)[0]);
    const lost = doomed(activeFile) || (activeFile !== SPEC_FILE && files[activeFile] === undefined);
    if (lost) {
      activeFile = openTabs[0];
      showFile(activeFile);
    }
    selected = activeFile;
    persistFiles();
    renderExplorer();
    focusSelectedItem();
    showToast(folder ? L("フォルダーを削除しました", "Folder deleted") : L("ファイルを削除しました", "File deleted"));
  }

  async function uploadFiles(fileList, folder = targetFolder()) {
    track("pc_upload");
    let last = null;
    for (const file of Array.from(fileList || [])) {
      const content = await readUpload(file);
      if (content === null) continue;
      const path = uniquePath(joinPath(folder, file.name));
      files[path] = content;
      if (!persistFiles()) { delete files[path]; continue; }
      last = path;
    }
    if (folder && !expanded.includes(folder)) expanded.push(folder);
    if (last) openFile(last);
  }

  function downloadFile(path = activeFile) {
    if (isFolder(path)) { showToast(L("フォルダーはダウンロードできません", "Folders can't be downloaded")); return; }
    const content = path === SPEC_FILE ? specText : path === activeFile && editorOwnsFile() ? getSource() : files[path];
    const blob = fileBlob(path, content ?? "");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = baseOf(path);
    link.click();
    URL.revokeObjectURL(link.href);
    showToast(L(`${baseOf(path)} をダウンロードしました`, `Downloaded ${baseOf(path)}`));
  }

  function toggleFolder(path, open) {
    const isOpen = expanded.includes(path);
    const want = open ?? !isOpen;
    if (want === isOpen) return false;
    expanded = want ? [...expanded, path] : expanded.filter((p) => p !== path);
    persistFiles();
    renderExplorer();
    return true;
  }

  function collapseAllFolders() {
    expanded = [];
    persistFiles();
    renderExplorer();
  }

  function selectPath(path) {
    selected = path;
    elements.fileList.querySelectorAll(".file-item").forEach((el) => {
      const on = (el.dataset.path ?? (el.dataset.spec ? SPEC_FILE : null)) === path;
      el.classList.toggle("selected", on);
      el.setAttribute("aria-selected", String(on));
      el.tabIndex = on ? 0 : -1;
    });
  }

  function itemPath(el) {
    return el?.dataset.path ?? (el?.dataset.spec ? SPEC_FILE : null);
  }

  function bindExplorer() {
    elements.newFileButton.addEventListener("click", () => newFile());
    elements.newFolderButton.addEventListener("click", () => newFolder());
    elements.renameButton.addEventListener("click", () => renameSelected());
    elements.deleteButton.addEventListener("click", () => deleteSelected());
    elements.fileList.addEventListener("click", (event) => {
      if (event.target.closest(".editing")) return;
      if (event.target.closest("[data-spec]")) { selected = SPEC_FILE; openSpec(); return; }
      const button = event.target.closest("[data-path]");
      if (!button) return;
      const path = button.dataset.path;
      if (button.dataset.kind === "folder") {
        selected = path;
        toggleFolder(path);
        focusSelectedItem();
        return;
      }
      openFile(path);
      if (compactViewport.matches) setMobilePane("code");
      else focusSelectedItem();
    });
    elements.fileList.addEventListener("keydown", (event) => {
      if (event.target.closest(".editing")) return;
      const item = event.target.closest(".file-item");
      if (!item) return;
      const path = itemPath(item);
      const list = [...elements.fileList.querySelectorAll(".file-item[data-path], .file-item[data-spec]")];
      const index = list.indexOf(item);
      const go = (el) => { if (!el) return; selectPath(itemPath(el)); el.focus(); };
      if (event.key === "ArrowDown") { event.preventDefault(); go(list[index + 1]); }
      else if (event.key === "ArrowUp") { event.preventDefault(); go(list[index - 1]); }
      else if (event.key === "Home") { event.preventDefault(); go(list[0]); }
      else if (event.key === "End") { event.preventDefault(); go(list.at(-1)); }
      else if (event.key === "ArrowRight" && item.dataset.kind === "folder") {
        event.preventDefault();
        if (!toggleFolder(path, true)) go(list[index + 1]); else focusSelectedItem();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (item.dataset.kind === "folder" && expanded.includes(path)) { toggleFolder(path, false); focusSelectedItem(); }
        else if (path !== SPEC_FILE && parentOf(path)) { selected = parentOf(path); renderExplorer(); focusSelectedItem(); }
      } else if (event.key === "F2") { event.preventDefault(); renameSelected(path); }
      else if (event.key === "Delete" || (event.key === "Backspace" && event.metaKey)) { event.preventDefault(); deleteSelected(path); }
      else if (event.key === "Enter" && item.dataset.kind === "file" && !event.isComposing) {
        event.preventDefault();
        openFile(path);
      }
    });
    elements.fileList.addEventListener("dragstart", (event) => {
      const item = event.target.closest(".file-item[data-path]");
      if (!item) return;
      dragPath = item.dataset.path;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", dragPath);
      item.classList.add("dragging");
    });
    elements.fileList.addEventListener("dragend", () => {
      dragPath = null;
      elements.fileList.querySelectorAll(".dragging, .drop-target").forEach((el) => el.classList.remove("dragging", "drop-target"));
      elements.explorerPanel.classList.remove("drop-root");
    });
    const dropFolder = (event) => {
      const item = event.target.closest(".file-item[data-path]");
      if (!item) return "";
      return item.dataset.kind === "folder" ? item.dataset.path : parentOf(item.dataset.path);
    };
    const markDrop = (folder) => {
      elements.fileList.querySelectorAll(".drop-target").forEach((el) => el.classList.remove("drop-target"));
      elements.explorerPanel.classList.toggle("drop-root", folder === "");
      if (!folder) return;
      elements.fileList.querySelectorAll(".file-item[data-path]").forEach((el) => {
        if (el.dataset.path === folder || el.dataset.path.startsWith(`${folder}/`)) el.classList.add("drop-target");
      });
    };
    elements.explorerPanel.addEventListener("dragover", (event) => {
      const external = event.dataTransfer.types.includes("Files");
      if (!dragPath && !external) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = external ? "copy" : "move";
      markDrop(dropFolder(event));
    });
    elements.explorerPanel.addEventListener("dragleave", (event) => {
      if (!elements.explorerPanel.contains(event.relatedTarget)) markDrop(null);
    });
    elements.explorerPanel.addEventListener("drop", (event) => {
      event.preventDefault();
      const folder = dropFolder(event);
      markDrop(null);
      if (event.dataTransfer.files?.length && !dragPath) { uploadFiles(event.dataTransfer.files, folder); return; }
      if (dragPath) movePath(dragPath, folder);
      dragPath = null;
    });
    elements.editorTabs.addEventListener("click", (event) => {
      const close = event.target.closest("[data-close]");
      if (close) { event.stopPropagation(); closeTab(close.dataset.close); return; }
      const tab = event.target.closest("[data-tab]");
      if (tab) openFile(tab.dataset.tab);
    });
    elements.editorTabs.addEventListener("auxclick", (event) => {
      const tab = event.target.closest("[data-tab]");
      if (event.button === 1 && tab) { event.preventDefault(); closeTab(tab.dataset.tab); }
    });
    elements.editorTabs.addEventListener("mousedown", (event) => {
      if (event.button === 1) event.preventDefault();
    });
    elements.editorTabs.addEventListener("dblclick", (event) => {
      if (!event.target.closest("[data-tab]")) newFile("");
    });
    let tabDrag = null;
    elements.editorTabs.addEventListener("dragstart", (event) => {
      const tab = event.target.closest("[data-tab]");
      if (!tab) return;
      tabDrag = tab.dataset.tab;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", tabDrag);
      tab.classList.add("dragging");
    });
    elements.editorTabs.addEventListener("dragover", (event) => {
      if (!tabDrag) return;
      event.preventDefault();
      elements.editorTabs.querySelectorAll(".drop-before").forEach((el) => el.classList.remove("drop-before"));
      event.target.closest("[data-tab]")?.classList.add("drop-before");
    });
    elements.editorTabs.addEventListener("drop", (event) => {
      if (!tabDrag) return;
      event.preventDefault();
      moveTab(tabDrag, event.target.closest("[data-tab]")?.dataset.tab ?? null);
    });
    elements.editorTabs.addEventListener("dragend", () => {
      tabDrag = null;
      elements.editorTabs.querySelectorAll(".dragging, .drop-before").forEach((el) => el.classList.remove("dragging", "drop-before"));
    });
  }

  function downloadSource() {
    if (viewerActive && activeFile !== SPEC_FILE) { downloadFile(activeFile); return; }
    track("pc_download");
    const blob = new Blob([getSource()], { type: "text/plain;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = activeFile;
    link.click();
    URL.revokeObjectURL(link.href);
    showToast(L(`${activeFile} を保存しました`, `Saved ${activeFile}`));
  }

  async function loadFile(file) {
    if (!file) return;
    if (viewerActive && activeFile !== SPEC_FILE) { await uploadFiles([file], parentOf(activeFile)); return; }
    setSource(await file.text());
    showToast(L(`${file.name} を読み込みました`, `Opened ${file.name}`));
  }

  async function shareSource() {
    track("pc_share");
    const url = new URL(location.href);
    url.hash = `code=${encodeSource(getSource())}`;
    history.replaceState(null, "", url);
    await copyText(url.href, L("共有 URL をコピーしました", "Share link copied"));
  }

  function changeFont(delta) {
    const current = editor
      ? Number(editor.getOption("fontSize"))
      : Number.parseFloat(getComputedStyle(elements.editorFallback).fontSize);
    const next = Math.min(24, Math.max(11, current + delta));
    if (editor) editor.setOption("fontSize", next);
    else elements.editorFallback.style.fontSize = `${next}px`;
    localStorage.setItem(STORAGE.fontSize, String(next));
    showToast(L(`文字サイズ: ${next}px`, `Font size: ${next}px`));
  }

  const THEMES = {
    popcorn: { label: "PopCorn", dark: false, color: "#ffd23f", pixel: true },
    "popcorn-night": { label: L("PopCorn ナイト", "PopCorn Night"), dark: true, color: "#172654", pixel: true },
    "popcorn-xinxin": { label: L("芯芯", "Xinxin"), dark: false, color: "#f5a21f", pixel: true },
    kao: { label: L("かお", "Kao"), dark: false, color: "#ffffff" },
    dark: { label: L("ダーク", "Dark"), dark: true, color: "#181818" },
    light: { label: L("ライト", "Light"), dark: false, color: "#f8f8f8" },
  };

  function updateAceTheme() {
    if (!editor) return;
    const theme = THEMES[document.documentElement.dataset.theme] ?? THEMES.popcorn;
    editor.setTheme(theme.dark ? "ace/theme/tomorrow_night" : "ace/theme/tomorrow");
    editor.setOption("fontFamily", theme.pixel ? "\"DotGothic16\", ui-monospace, monospace" : "ui-monospace, SFMono-Regular, Consolas, monospace");
    document.fonts?.ready.then(() => editor.renderer.updateFontSize());
  }

  function applyTheme(next, persist = true) {
    const name = THEMES[next] ? next : "popcorn";
    document.documentElement.dataset.theme = name;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEMES[name].color);
    if (persist) localStorage.setItem(STORAGE.theme, name);
    updateAceTheme();
    document.dispatchEvent(new CustomEvent("pop:theme", { detail: name }));
  }

  function toggleTheme() {
    closeToolMenu();
    if (window.PopShell?.pickTheme) { window.PopShell.pickTheme(); return; }
    const names = Object.keys(THEMES);
    applyTheme(names[(names.indexOf(document.documentElement.dataset.theme) + 1) % names.length]);
  }

  // ブラウザ標準の title の吹き出しは使わず、独自のキャプションに統一する。
  // title は、ホバーかフォーカスの時に data-tip へ移して、標準の吹き出しが出ないようにする。
  function setupCaptions() {
    const caption = document.createElement("div");
    caption.id = "captionTip";
    caption.className = "caption-tip";
    caption.setAttribute("role", "tooltip");
    document.body.appendChild(caption);
    let showTimer = 0;
    let current = null;

    function takeTitle(el) {
      if (el.hasAttribute("title")) {
        const text = el.getAttribute("title");
        el.removeAttribute("title");
        if (text) el.dataset.tip = text;
      }
    }

    function hide() {
      clearTimeout(showTimer);
      caption.classList.remove("visible");
      if (current) current.removeAttribute("aria-describedby");
      current = null;
    }

    function place(el) {
      const rect = el.getBoundingClientRect();
      const tip = caption.getBoundingClientRect();
      const margin = 8;
      let left = rect.left + rect.width / 2 - tip.width / 2;
      left = Math.max(margin, Math.min(left, window.innerWidth - tip.width - margin));
      let top = rect.bottom + 8;
      if (top + tip.height > window.innerHeight - margin) top = Math.max(margin, rect.top - tip.height - 8);
      caption.style.left = `${Math.round(left)}px`;
      caption.style.top = `${Math.round(top)}px`;
    }

    function show(el, delay) {
      takeTitle(el);
      const text = el.dataset.tip;
      if (!text) return;
      if (current === el) return;
      hide();
      current = el;
      showTimer = setTimeout(() => {
        caption.textContent = text;
        caption.style.left = "0px";
        caption.style.top = "0px";
        place(el);
        caption.classList.add("visible");
        el.setAttribute("aria-describedby", "captionTip");
      }, delay);
    }

    document.querySelectorAll("[title]").forEach(takeTitle);
    document.addEventListener("pointerover", (event) => {
      if (event.pointerType === "touch") return;
      const el = event.target.closest?.("[title], [data-tip]");
      if (el) show(el, 350);
      else hide();
    });
    document.addEventListener("pointerout", (event) => {
      if (current && !current.contains(event.relatedTarget)) hide();
    });
    document.addEventListener("focusin", (event) => {
      const el = event.target.closest?.("[title], [data-tip]");
      if (el && event.target.matches(":focus-visible")) show(el, 0);
    });
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", (event) => { if (event.key === "Escape") hide(); });
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
  }

  function showToast(message) {
    clearTimeout(toastTimer);
    elements.toast.textContent = message;
    elements.toast.classList.add("visible");
    toastTimer = setTimeout(() => elements.toast.classList.remove("visible"), 2300);
  }

  function bindTabKeyboard(tablist, selector, activate) {
    if (!tablist) return;
    tablist.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const tabs = [...tablist.querySelectorAll(selector)];
      if (!tabs.length) return;
      const current = Math.max(0, tabs.indexOf(document.activeElement));
      const nextIndex = event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      event.preventDefault();
      tabs[nextIndex].focus();
      activate(tabs[nextIndex]);
    });
  }

  function bindEvents() {
    elements.runButton.addEventListener("click", startRun);
    elements.stopButton.addEventListener("click", stopRun);
    elements.closeAllTabsButton?.addEventListener("click", () => closeTabs(() => false));
    elements.saveFileButton?.addEventListener("click", () => window.PopPlayground.save());
    window.addEventListener("beforeunload", (event) => {
      if (editorOwnsFile() && files[activeFile] !== undefined) trackUnsaved();
      if (unsaved.size) { event.preventDefault(); event.returnValue = ""; }
    });
    elements.formatButton.addEventListener("click", formatSource);
    elements.copyCodeButton.addEventListener("click", () =>
      copyText(getSource(), L("コードをコピーしました", "Code copied")));
    elements.downloadButton.addEventListener("click", downloadSource);
    bindExplorer();
    elements.explorerTab.addEventListener("click", () => switchSidePanel("explorer"));
    elements.uploadFileButton.addEventListener("click", () => elements.uploadInput.click());
    elements.uploadInput.addEventListener("change", () => {
      uploadFiles(elements.uploadInput.files);
      elements.uploadInput.value = "";
    });
    elements.downloadFileButton.addEventListener("click", () => downloadFile(activeFile));
    elements.loadFileButton.addEventListener("click", () => elements.fileInput.click());
    elements.fileInput.addEventListener("change", () => loadFile(elements.fileInput.files[0]));
    elements.shareButton.addEventListener("click", shareSource);
    elements.decreaseFontButton.addEventListener("click", () => changeFont(-1));
    elements.increaseFontButton.addEventListener("click", () => changeFont(1));
    elements.themeButton.addEventListener("click", toggleTheme);
    elements.toggleSidebarButton?.addEventListener("click", () =>
      setSidebarCollapsed(!sidebarCollapsed));
    elements.toggleResultButton?.addEventListener("click", () =>
      setResultCollapsed(!resultCollapsed));
    document.querySelectorAll("[data-layout-preset]").forEach((button) => {
      button.addEventListener("click", () =>
        applyLayoutPreset(button.dataset.layoutPreset));
    });
    document.querySelectorAll(".mobile-pane-button").forEach((button) => {
      button.addEventListener("click", () => {
        const pane = button.dataset.mobilePane;
        if (pane === "result") {
          if (mobileResultOpen) closeMobileResultDrawer({ focusCode: true });
          else revealResult();
          return;
        }
        setMobilePane(pane, { focus: pane === "code" });
      });
    });
    compactViewport.addEventListener("change", () => {
      if (compactViewport.matches && mobilePane === "result") {
        mobilePane = "code";
        openMobileResultDrawer();
      } else if (!compactViewport.matches) {
        closeMobileResultDrawer();
      }
      updateMobileResultHeight(mobileResultHeight);
      applyWorkspaceSizes();
      applyMobilePaneState();
    });
    window.addEventListener("resize", () => {
      applyWorkspaceSizes();
      updateMobileResultHeight(mobileResultHeight);
    });
    bindWorkspaceResizer(elements.sidebarResizer, "sidebar");
    bindWorkspaceResizer(elements.resultResizer, "result");
    bindMobileResultDrawer();
    elements.moreTools.querySelectorAll("button").forEach((button) => {
      if (button === elements.loadFileButton) return;
      button.addEventListener("click", closeToolMenu);
    });
    document.addEventListener("pointerdown", (event) => {
      if (
        elements.moreTools.open &&
        !elements.moreTools.contains(event.target)
      ) {
        closeToolMenu();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.shiftKey && event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        formatSource();
      }
    });
    elements.examplesTab.addEventListener("click", () => switchSidePanel("examples"));
    elements.lessonTab.addEventListener("click", () => switchSidePanel("lesson"));
    elements.previousLessonButton.addEventListener("click", previousLesson);
    elements.nextLessonButton.addEventListener("click", () =>
      selectLesson(lessonIndex + 1));
    elements.lessonTitleButton.addEventListener("click", showLessonOverview);
    elements.welcomeTutorButton.addEventListener("click", showTutorProfile);
    elements.tutorProfileForm.addEventListener("submit", welcomeTutor);
    elements.resetLessonButton.addEventListener("click", resetLessons);
    elements.checkLessonButton.addEventListener("click", checkOrAdvanceLesson);
    elements.hintButton.addEventListener("click", showLessonHint);
    elements.showAnswerButton.addEventListener("click", showLessonAnswer);
    elements.aiLessonButton.addEventListener("click", createAiLesson);
    elements.advanceLessonButton.addEventListener("click", advanceLesson);
    elements.lessonQuestionForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const question = elements.lessonQuestion.value.trim();
      if (!question) return;
      addChatMessage(question, "user");
      elements.lessonQuestion.value = "";
      answerLessonQuestion(question);
    });
    elements.exampleSearch.addEventListener("input", renderExamples);
    document.querySelectorAll(".result-tab").forEach((button) => {
      button.addEventListener("click", () => selectResultTab(button.dataset.resultTab));
    });
    elements.copyResultButton.addEventListener("click", () => {
      const panels = {
        diagnostics: elements.diagnosticsPanel,
        ast: elements.astPanel,
      };
      copyText(currentResultTab === "output"
        ? [...elements.terminalLog.children].map((line) => line.textContent).join("\n")
        : panels[currentResultTab].textContent, L("表示内容をコピーしました", "Output copied"));
    });
    bindTerminal();
    bindTabKeyboard(
      document.querySelector(".side-tabs"),
      ".side-tab",
      (tab) => {
        if (tab === elements.examplesTab) switchSidePanel("examples");
        if (tab === elements.lessonTab) switchSidePanel("lesson");
      },
    );
    bindTabKeyboard(
      document.querySelector(".result-tab-list"),
      ".result-tab",
      (tab) => selectResultTab(tab.dataset.resultTab),
    );
    document.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        startRun();
      }
      if (event.key === "Escape" && running) stopRun();
      else if (event.key === "Escape" && mobileResultOpen) {
        closeMobileResultDrawer({ focusCode: true });
      }
      else if (event.key === "Escape" && elements.moreTools.open) {
        elements.moreTools.open = false;
        elements.moreTools.querySelector("summary")?.focus();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        window.PopPlayground.save();
      }
    });
  }

  window.PopPlayground = {
    themes: THEMES,
    get theme() { return document.documentElement.dataset.theme; },
    setTheme: applyTheme,
    get files() { return Object.keys(files); },
    get folders() { return allFolders(); },
    get openTabs() { return [...openTabs]; },
    get activeFile() { return activeFile; },
    get selected() { return selected; },
    get sidePanel() { return currentSidePanel; },
    get sidebarCollapsed() { return sidebarCollapsed; },
    get panelCollapsed() { return resultCollapsed; },
    get running() { return running; },
    get compact() { return compactViewport.matches; },
    specFile: SPEC_FILE,
    isFolder,
    parentOf,
    baseOf,
    openFile: (path) => (path === SPEC_FILE ? openSpec() : openFile(path)),
    selectPath: (path) => { selected = path; renderExplorer(); },
    newFile,
    newFolder,
    rename: renameSelected,
    remove: deleteSelected,
    duplicate: duplicatePath,
    move: movePath,
    collapseAll: collapseAllFolders,
    closeTab,
    closeOthers: (path) => closeTabs((p) => p === path),
    closeRight: (path) => { const i = openTabs.indexOf(path); closeTabs((p) => openTabs.indexOf(p) <= i); },
    closeAll: () => closeTabs(() => false),
    download: downloadFile,
    upload: () => elements.uploadInput.click(),
    openLocal: () => elements.fileInput.click(),
    copyPath: (path) => copyText(path, L("パスをコピーしました", "Path copied")),
    copyCode: () => copyText(getSource(), L("コードをコピーしました", "Code copied")),
    share: shareSource,
    run: startRun,
    stop: stopRun,
    openTerminal,
    format: formatSource,
    fontSize: changeFont,
    showPanel: (name) => { setResultCollapsed(false); selectResultTab(name); if (compactViewport.matches) openMobileResultDrawer({ expanded: true }); },
    setPanelCollapsed: setResultCollapsed,
    setSidebarCollapsed,
    switchSidePanel: (name) => { switchSidePanel(name); if (sidebarCollapsed) setSidebarCollapsed(false); if (compactViewport.matches) setMobilePane("learn"); },
    layout: applyLayoutPreset,
    editor: () => editor,
    focusEditor: () => (editor ? editor.focus() : elements.editorFallback.focus()),
    editorCommand: (name) => { if (!editor) return; editor.focus(); editor.execCommand(name); },
    goToLine: goToSourceLine,
    examples: () => examples,
    openSample,
    save: () => { clearTimeout(saveTimer); if (saveFiles([activeFile])) showToast(L(`${baseOf(activeFile)} を保存しました`, `Saved ${baseOf(activeFile)}`)); },
    downloadSource,
    toast: showToast,
    secrets: {
      names: () => Object.keys(loadSecrets()).sort(),
      get: (name) => loadSecrets()[name] ?? null,
      set: setSecret,
      remove: removeSecret,
    },
  };

  applyTheme(localStorage.getItem(STORAGE.theme) || "popcorn", false);
  setupCaptions();
  setupEditor();
  loadFileStore();
  renderExplorer();
  bindEvents();
  switchSidePanel("explorer");
  applyWorkspaceSizes();
  updateMobileResultHeight(mobileResultHeight);
  setSidebarCollapsed(sidebarCollapsed, false);
  setResultCollapsed(resultCollapsed, false);
  setMobilePane("code");
  updateEditorStatus();
  loadSpecification();
  createWorker();
})();
