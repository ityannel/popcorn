(() => {
  "use strict";

  const app = window.PopPlayground;
  if (!app) return;
  const EN = document.documentElement.lang === "en";
  const L = (ja, en) => (EN ? en : ja);
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = isMac ? "⌘" : "Ctrl+";
  const PREFS_KEY = "popcorn.playground.editorPrefs.v1";

  const PIXELS = {
    files: [
      ".#######...",
      ".#.....##..",
      ".#.....#.#.",
      ".#.....####",
      ".#........#",
      ".#.#####..#",
      ".#........#",
      ".#.#####..#",
      ".#........#",
      ".#.####...#",
      ".#........#",
      ".##########",
    ],
    kernel: [
      "...###.....",
      "..#...#.##.",
      ".#.....#..#",
      ".#........#",
      "#..........#",
      "#..........#",
      ".#........#.",
      ".##########.",
      "..#.#..#.#..",
      "..#.#..#.#..",
      "..#.#..#.#..",
      "...######...",
    ],
    robot: [
      ".....##.....",
      ".....##.....",
      ".##########.",
      ".#........#.",
      "##.##..##.##",
      "##.##..##.##",
      ".#........#.",
      ".#..####..#.",
      ".#........#.",
      ".##########.",
    ],
    home: [
      ".....##.....",
      "....####....",
      "...######...",
      "..########..",
      ".##########.",
      "..#......#..",
      "..#..##..#..",
      "..#..##..#..",
      "..#..##..#..",
      "..########..",
    ],
    gear: [
      ".....####.....",
      ".##..####..##.",
      ".############.",
      "..##########..",
      "..####..####..",
      "####......####",
      "####......####",
      "####......####",
      "####......####",
      "..####..####..",
      "..##########..",
      ".############.",
      ".##..####..##.",
      ".....####.....",
    ],
    search: [
      "..####....",
      ".#....#...",
      "#......#..",
      "#......#..",
      "#......#..",
      "#......#..",
      ".#....#...",
      "..####.#..",
      ".......##.",
      "........##",
    ],
    "layout-side": [
      "############",
      "####.......#",
      "####.......#",
      "####.......#",
      "####.......#",
      "####.......#",
      "####.......#",
      "############",
    ],
    "layout-panel": [
      "############",
      "#..........#",
      "#..........#",
      "#..........#",
      "#..........#",
      "############",
      "############",
      "############",
    ],
    err: [
      "..####..",
      ".#....#.",
      "#.#..#.#",
      "#..##..#",
      "#..##..#",
      "#.#..#.#",
      ".#....#.",
      "..####..",
    ],
    warn: [
      "...##...",
      "...##...",
      "..#..#..",
      "..#..#..",
      ".#.##.#.",
      ".#....#.",
      "#..##..#",
      "########",
    ],
    palette: [
      "..####..",
      ".#..###.",
      "#...####",
      "#...####",
      "#...####",
      "#...####",
      ".#..###.",
      "..####..",
    ],
  };

  function pixelSvg(name) {
    const rows = PIXELS[name];
    if (!rows) return "";
    const w = Math.max(...rows.map((r) => r.length));
    const h = rows.length;
    const size = Math.max(w, h);
    const ox = (size - w) / 2;
    const oy = (size - h) / 2;
    let d = "";
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x += 1) {
        if (row[x] !== "#") continue;
        let run = 1;
        while (row[x + run] === "#") run += 1;
        d += `M${x + ox} ${y + oy}h${run}v1h-${run}z`;
        x += run - 1;
      }
    });
    return `<svg viewBox="0 0 ${size} ${size}" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
  }

  function hydratePixels(root = document) {
    root.querySelectorAll("[data-px]").forEach((el) => {
      if (!el.firstChild) el.innerHTML = pixelSvg(el.dataset.px);
    });
  }

  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const $ = (id) => document.getElementById(id);

  function loadPrefs() {
    try { return { wrap: true, gutter: true, ...JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") }; } catch { return { wrap: true, gutter: true }; }
  }
  let prefs = loadPrefs();
  function applyPrefs() {
    const ed = app.editor?.();
    if (!ed) return;
    ed.session.setUseWrapMode(Boolean(prefs.wrap));
    ed.renderer.setShowGutter(Boolean(prefs.gutter));
  }
  function setPref(name, value) {
    prefs = { ...prefs, [name]: value };
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    applyPrefs();
  }

  const sidePanelNames = { explorer: L("エクスプローラー", "Explorer"), examples: L("サンプル", "Samples"), lesson: L("ロボット君", "Robot") };

  const commands = [
    { id: "file.new", label: L("新しいファイル", "New File"), group: L("ファイル", "File"), key: "Alt+N", run: () => app.newFile() },
    { id: "file.newFolder", label: L("新しいフォルダー", "New Folder"), group: L("ファイル", "File"), run: () => app.newFolder() },
    { id: "file.upload", label: L("パソコンのファイルを開く…", "Open File from Computer…"), group: L("ファイル", "File"), run: () => app.upload() },
    { id: "file.save", label: L("保存", "Save"), group: L("ファイル", "File"), key: `${mod}S`, run: () => app.save() },
    { id: "file.download", label: L("ダウンロード", "Download"), group: L("ファイル", "File"), run: () => app.download(app.activeFile) },
    { id: "file.share", label: L("共有リンクをコピー", "Copy Share Link"), group: L("ファイル", "File"), run: () => app.share() },
    { id: "file.rename", label: L("名前の変更", "Rename"), group: L("ファイル", "File"), key: "F2", run: () => app.rename(app.activeFile) },
    { id: "file.duplicate", label: L("複製", "Duplicate"), group: L("ファイル", "File"), run: () => app.duplicate(app.activeFile) },
    { id: "file.delete", label: L("削除", "Delete"), group: L("ファイル", "File"), run: () => app.remove(app.activeFile) },
    { id: "file.close", label: L("エディターを閉じる", "Close Editor"), group: L("ファイル", "File"), key: "Alt+W", run: () => app.closeTab(app.activeFile) },
    { id: "file.closeOthers", label: L("ほかのエディターを閉じる", "Close Other Editors"), group: L("ファイル", "File"), run: () => app.closeOthers(app.activeFile) },
    { id: "file.closeAll", label: L("すべてのエディターを閉じる", "Close All Editors"), group: L("ファイル", "File"), run: () => app.closeAll() },
    { id: "edit.undo", label: L("元に戻す", "Undo"), group: L("編集", "Edit"), key: `${mod}Z`, run: () => app.editorCommand("undo") },
    { id: "edit.redo", label: L("やり直す", "Redo"), group: L("編集", "Edit"), key: isMac ? "⇧⌘Z" : "Ctrl+Y", run: () => app.editorCommand("redo") },
    { id: "edit.find", label: L("検索", "Find"), group: L("編集", "Edit"), key: `${mod}F`, run: () => app.editorCommand("find") },
    { id: "edit.replace", label: L("置換", "Replace"), group: L("編集", "Edit"), key: isMac ? "⌥⌘F" : "Ctrl+H", run: () => app.editorCommand("replace") },
    { id: "edit.comment", label: L("行コメントの切り替え", "Toggle Line Comment"), group: L("編集", "Edit"), key: `${mod}/`, run: () => app.editorCommand("togglecomment") },
    { id: "edit.format", label: L("ドキュメントの整形", "Format Document"), group: L("編集", "Edit"), key: "Shift+Alt+F", run: () => app.format() },
    { id: "edit.copyAll", label: L("コードをすべてコピー", "Copy All Code"), group: L("編集", "Edit"), run: () => app.copyCode() },
    { id: "edit.line", label: L("行へ移動…", "Go to Line…"), group: L("編集", "Edit"), key: `${mod}G`, run: () => openQuick(":") },
    { id: "view.palette", label: L("コマンドパレット", "Command Palette"), group: L("表示", "View"), key: isMac ? "⇧⌘P" : "Ctrl+Shift+P", run: () => openQuick(">") },
    { id: "view.quickOpen", label: L("ファイルに移動…", "Go to File…"), group: L("表示", "View"), key: `${mod}P`, run: () => openQuick("") },
    { id: "view.explorer", label: L("エクスプローラーを表示", "Show Explorer"), group: L("表示", "View"), key: isMac ? "⇧⌘E" : "Ctrl+Shift+E", run: () => app.switchSidePanel("explorer") },
    { id: "view.examples", label: L("サンプルを表示", "Show Samples"), group: L("表示", "View"), run: () => app.switchSidePanel("examples") },
    { id: "view.sidebar", label: L("サイドバーの切り替え", "Toggle Sidebar"), group: L("表示", "View"), key: `${mod}B`, run: () => app.setSidebarCollapsed(!app.sidebarCollapsed) },
    { id: "view.panel", label: L("パネルの切り替え", "Toggle Panel"), group: L("表示", "View"), key: `${mod}J`, run: () => app.setPanelCollapsed(!app.panelCollapsed) },
    { id: "view.focus", label: L("レイアウト：集中", "Layout: Focus"), group: L("表示", "View"), run: () => app.layout("focus") },
    { id: "view.try", label: L("レイアウト：試す", "Layout: Try"), group: L("表示", "View"), run: () => app.layout("try") },
    { id: "view.zoomIn", label: L("文字を大きく", "Zoom In"), group: L("表示", "View"), key: `${mod}=`, run: () => app.fontSize(1) },
    { id: "view.zoomOut", label: L("文字を小さく", "Zoom Out"), group: L("表示", "View"), key: `${mod}-`, run: () => app.fontSize(-1) },
    { id: "view.theme", label: L("テーマを選ぶ", "Color Theme"), group: L("設定", "Settings"), key: isMac ? "⌘K ⌘T" : "Ctrl+K Ctrl+T", run: () => pickTheme() },
    { id: "view.settings", label: L("設定を開く", "Open Settings"), group: L("設定", "Settings"), key: `${mod},`, run: () => openSettings() },
    { id: "view.keys", label: L("キーボードショートカット", "Keyboard Shortcuts"), group: L("設定", "Settings"), run: () => openKeys() },
    { id: "view.secrets", label: L("秘密の値（API キー）を管理", "Manage Secrets (API Keys)"), group: L("設定", "Settings"), run: () => openSettings({ focusSecrets: true }) },
    { id: "run.run", label: L("実行", "Run"), group: L("実行", "Run"), key: `${mod}Enter`, run: () => app.run() },
    { id: "run.stop", label: L("停止", "Stop"), group: L("実行", "Run"), key: "Esc", run: () => app.stop() },
    { id: "run.output", label: L("出力を表示", "Show Output"), group: L("実行", "Run"), run: () => app.showPanel("output") },
    { id: "run.problems", label: L("問題を表示", "Show Problems"), group: L("実行", "Run"), key: isMac ? "⇧⌘M" : "Ctrl+Shift+M", run: () => app.showPanel("diagnostics") },
    { id: "help.spec", label: L("仕様書を開く", "Open Specification (Japanese)"), group: L("ヘルプ", "Help"), run: () => app.openFile(app.specFile) },
    { id: "help.site", label: L("PopCorn のサイトを開く", "Open the PopCorn Site"), group: L("ヘルプ", "Help"), run: () => { location.href = "../"; } },
    { id: "help.lang", label: L("English", "日本語"), group: L("ヘルプ", "Help"), run: () => { location.href = new URL(L("../en/playground/", "../../playground/") + location.hash, location.href).href; } },
    { id: "help.github", label: L("GitHub を開く", "Open GitHub"), group: L("ヘルプ", "Help"), run: () => window.open("https://github.com/ityannel/popcorn", "_blank", "noopener") },
  ];
  const byId = Object.fromEntries(commands.map((c) => [c.id, c]));
  const cmd = (id, extra = {}) => ({ ...byId[id], ...extra });
  const SEP = { separator: true };

  const MENUS = {
    file: () => [cmd("file.new"), cmd("file.newFolder"), SEP, cmd("file.upload"), cmd("file.save"), cmd("file.download"), cmd("file.share"), SEP, cmd("file.close"), cmd("file.closeAll")],
    edit: () => [cmd("edit.undo"), cmd("edit.redo"), SEP, cmd("edit.find"), cmd("edit.replace"), SEP, cmd("edit.comment"), cmd("edit.format"), cmd("edit.line"), SEP, cmd("edit.copyAll")],
    view: () => [cmd("view.palette"), cmd("view.quickOpen"), SEP, cmd("view.explorer"), cmd("view.examples"), SEP, cmd("view.sidebar", { checked: !app.sidebarCollapsed }), cmd("view.panel", { checked: !app.panelCollapsed }), SEP, cmd("view.focus"), cmd("view.try"), SEP, cmd("view.zoomIn"), cmd("view.zoomOut")],
    run: () => [cmd("run.run", { disabled: app.running }), cmd("run.stop", { disabled: !app.running }), SEP, cmd("run.output"), cmd("run.problems")],
    help: () => [cmd("help.spec"), cmd("view.keys"), SEP, cmd("help.site"), cmd("help.github"), SEP, cmd("help.lang")],
    settings: () => [cmd("view.palette"), cmd("view.settings"), cmd("view.secrets"), cmd("view.keys"), SEP, cmd("view.theme"), cmd("view.zoomIn"), cmd("view.zoomOut")],
  };

  let menuEl = null;
  let menuCleanup = null;

  function closeMenu() {
    if (!menuEl) return;
    menuEl.remove();
    menuEl = null;
    menuCleanup?.();
    menuCleanup = null;
  }

  function showMenu(items, at, { onClose, focusFirst = true } = {}) {
    closeMenu();
    const menu = document.createElement("div");
    menu.className = "ctx-menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML = items.map((item, index) => {
      if (item.separator) return `<div class="ctx-sep" role="separator"></div>`;
      return `<button type="button" role="${item.checked === undefined ? "menuitem" : "menuitemcheckbox"}"${item.checked !== undefined ? ` aria-checked="${item.checked}"` : ""} class="ctx-item" data-index="${index}"${item.disabled ? " disabled" : ""}><span class="ctx-check" aria-hidden="true">${item.checked ? "✓" : ""}</span><span class="ctx-label">${esc(item.label)}</span><span class="ctx-key">${esc(item.key || "")}</span></button>`;
    }).join("");
    document.body.append(menu);
    menuEl = menu;
    const rect = menu.getBoundingClientRect();
    let x = at.x;
    let y = at.y;
    if (at.above) y = at.y - rect.height;
    if (x + rect.width > window.innerWidth - 4) x = Math.max(4, window.innerWidth - rect.width - 4);
    if (y + rect.height > window.innerHeight - 4) y = Math.max(4, window.innerHeight - rect.height - 4);
    menu.style.left = `${x}px`;
    menu.style.top = `${Math.max(4, y)}px`;
    const buttons = () => [...menu.querySelectorAll(".ctx-item:not(:disabled)")];
    if (focusFirst) buttons()[0]?.focus();
    menu.addEventListener("click", (event) => {
      const button = event.target.closest(".ctx-item");
      if (!button) return;
      const item = items[Number(button.dataset.index)];
      closeMenu();
      item.run?.();
    });
    menu.addEventListener("keydown", (event) => {
      const list = buttons();
      const index = list.indexOf(document.activeElement);
      if (event.key === "ArrowDown") { event.preventDefault(); list[(index + 1) % list.length]?.focus(); }
      else if (event.key === "ArrowUp") { event.preventDefault(); list[(index - 1 + list.length) % list.length]?.focus(); }
      else if (event.key === "Home") { event.preventDefault(); list[0]?.focus(); }
      else if (event.key === "End") { event.preventDefault(); list.at(-1)?.focus(); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeMenu(); }
      else if (event.key === "Tab") { event.preventDefault(); }
    });
    const outside = (event) => { if (!menu.contains(event.target) && !event.target.closest?.("[data-menu-owner]")) closeMenu(); };
    const blur = () => closeMenu();
    setTimeout(() => {
      document.addEventListener("pointerdown", outside, true);
      window.addEventListener("blur", blur);
      window.addEventListener("resize", blur);
    });
    menuCleanup = () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", blur);
      window.removeEventListener("resize", blur);
      onClose?.();
    };
    return menu;
  }

  function bindMenubar() {
    const bar = $("menubar");
    if (!bar) return;
    let openName = null;
    const open = (button) => {
      const name = button.dataset.menu;
      const rect = button.getBoundingClientRect();
      bar.querySelectorAll(".menubar-item").forEach((b) => b.setAttribute("aria-expanded", "false"));
      button.setAttribute("aria-expanded", "true");
      openName = name;
      showMenu(MENUS[name](), { x: rect.left, y: rect.bottom + 2 }, {
        onClose: () => { button.setAttribute("aria-expanded", "false"); setTimeout(() => { if (openName === name) openName = null; }); },
      });
      menuEl?.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
        const items = [...bar.querySelectorAll(".menubar-item")];
        const next = items[(items.indexOf(button) + (event.key === "ArrowRight" ? 1 : -1) + items.length) % items.length];
        open(next);
      });
    };
    bar.querySelectorAll(".menubar-item").forEach((button) => {
      button.dataset.menuOwner = "1";
      button.addEventListener("click", () => {
        if (openName === button.dataset.menu && menuEl) { closeMenu(); return; }
        open(button);
      });
      button.addEventListener("pointerenter", () => {
        if (menuEl && openName && openName !== button.dataset.menu) open(button);
      });
    });
  }

  function bindSettingsButton() {
    const button = $("settingsButton");
    button.dataset.menuOwner = "1";
    const toggle = (anchor) => {
      if (menuEl && button.getAttribute("aria-expanded") === "true") { closeMenu(); return; }
      const rect = anchor.getBoundingClientRect();
      button.setAttribute("aria-expanded", "true");
      showMenu(MENUS.settings(), { x: rect.right + 4, y: rect.bottom, above: true }, {
        onClose: () => button.setAttribute("aria-expanded", "false"),
      });
    };
    button.addEventListener("click", () => toggle(button));
    const dock = document.querySelector(".mobile-dock");
    if (dock) {
      const mobileGear = document.createElement("button");
      mobileGear.type = "button";
      mobileGear.className = "mobile-pane-button mobile-gear";
      mobileGear.dataset.menuOwner = "1";
      mobileGear.setAttribute("aria-label", L("設定", "Settings"));
      mobileGear.innerHTML = `<span class="px" data-px="gear" aria-hidden="true"></span><span>${L("設定", "Settings")}</span>`;
      dock.prepend(mobileGear);
      mobileGear.addEventListener("click", () => {
        if (menuEl) { closeMenu(); return; }
        const rect = mobileGear.getBoundingClientRect();
        showMenu([cmd("view.settings"), cmd("view.theme"), SEP, cmd("file.new"), cmd("file.upload"), cmd("file.share"), SEP, cmd("help.spec")], { x: rect.left + 6, y: rect.top - 6, above: true });
      });
    }
  }

  function bindActivityBar() {
    document.querySelectorAll(".activitybar .side-tab").forEach((tab) => {
      tab.addEventListener("click", (event) => {
        if (tab.classList.contains("active") && !app.sidebarCollapsed && !app.compact) {
          event.stopImmediatePropagation();
          app.setSidebarCollapsed(true);
          return;
        }
        if (app.sidebarCollapsed) app.setSidebarCollapsed(false);
      }, true);
      tab.addEventListener("click", syncChrome);
    });
  }

  function syncChrome() {
    $("sidebarTitle").textContent = sidePanelNames[app.sidePanel] ?? "";
    // エクスプローラーは見ればわかるので、見出しの帯ごと出さない。
    $("sidebarTitle").parentElement.hidden = app.sidePanel === "explorer";
    const side = $("toggleSidebarButton");
    const panel = $("togglePanelButton");
    side?.setAttribute("aria-pressed", String(!app.sidebarCollapsed));
    panel?.setAttribute("aria-pressed", String(!app.panelCollapsed));
    const theme = app.themes[app.theme];
    $("statusThemeName").textContent = theme?.label ?? "";
    document.querySelectorAll(".activitybar .side-tab").forEach((tab) => {
      tab.classList.toggle("sidebar-hidden", app.sidebarCollapsed);
    });
  }

  function bindChrome() {
    $("toggleSidebarButton").addEventListener("click", () => app.setSidebarCollapsed(!app.sidebarCollapsed));
    $("togglePanelButton").addEventListener("click", () => app.setPanelCollapsed(!app.panelCollapsed));
    $("closePanelButton").addEventListener("click", () => app.setPanelCollapsed(true));
    $("maximizePanelButton").addEventListener("click", () => {
      const on = document.body.classList.toggle("panel-maximized");
      $("maximizePanelButton").setAttribute("aria-label", on ? L("パネルを元の大きさに戻す", "Restore the panel size") : L("パネルを広げる", "Maximize the panel"));
      $("maximizePanelButton").title = on ? L("元の大きさに戻す", "Restore") : L("パネルを広げる", "Maximize the panel");
      app.editor?.()?.resize();
    });
    $("commandCenter").addEventListener("click", () => openQuick(""));
    $("statusTheme").addEventListener("click", () => pickTheme());
    $("statusProblems").addEventListener("click", () => app.showPanel("diagnostics"));
    $("cursorStatus").addEventListener("click", () => openQuick(":"));
    $("collapseAllButton").addEventListener("click", () => app.collapseAll());
    $("explorerSection").addEventListener("click", () => {
      const list = $("fileList");
      list.hidden = !list.hidden;
      $("explorerSection").setAttribute("aria-expanded", String(!list.hidden));
      $("explorerSection").querySelector(".ci").innerHTML = PopIcons.icon(list.hidden ? "chevron-right" : "chevron-down");
    });
    new MutationObserver(syncChrome).observe(document.body, { attributes: true, attributeFilter: ["class"] });
    document.addEventListener("pop:theme", syncChrome);
    document.addEventListener("pop:diagnostics", (event) => {
      $("statusErrors").textContent = String(event.detail.errors);
      $("statusWarnings").textContent = String(event.detail.warnings);
      $("statusProblems").classList.toggle("has-errors", event.detail.errors > 0);
    });
  }

  function explorerMenu(path, at) {
    const isSpec = path === app.specFile;
    const folder = path && !isSpec && app.isFolder(path);
    const parent = folder ? path : path && !isSpec ? app.parentOf(path) : "";
    const items = [];
    if (!isSpec) {
      items.push({ label: L("新しいファイル…", "New File…"), run: () => app.newFile(parent) });
      items.push({ label: L("新しいフォルダー…", "New Folder…"), run: () => app.newFolder(parent) });
      items.push({ label: L("ここにアップロード…", "Upload Here…"), run: () => { app.selectPath(parent || ""); app.upload(); } });
    }
    if (path) {
      items.push(SEP);
      if (!folder) items.push({ label: L("開く", "Open"), run: () => app.openFile(path) });
      if (!folder) items.push({ label: L("ダウンロード", "Download"), run: () => app.download(path) });
      items.push({ label: L("パスをコピー", "Copy Path"), run: () => app.copyPath(path) });
      if (!isSpec) {
        items.push(SEP);
        if (!folder) items.push({ label: L("複製", "Duplicate"), run: () => app.duplicate(path) });
        items.push({ label: L("名前の変更…", "Rename…"), key: "F2", run: () => app.rename(path) });
        items.push({ label: L("削除", "Delete"), key: isMac ? "⌘⌫" : "Delete", run: () => app.remove(path) });
      }
    } else {
      items.push(SEP, { label: L("フォルダーをすべて閉じる", "Collapse All Folders"), run: () => app.collapseAll() });
    }
    showMenu(items, at);
  }

  function bindContextMenus() {
    $("explorerPanel").addEventListener("contextmenu", (event) => {
      if (event.target.closest(".editing")) return;
      event.preventDefault();
      const item = event.target.closest(".file-item");
      const path = item ? (item.dataset.path ?? (item.dataset.spec ? app.specFile : "")) : "";
      if (path) app.selectPath(path);
      explorerMenu(path, { x: event.clientX, y: event.clientY });
    });
    $("editorTabs").addEventListener("contextmenu", (event) => {
      const tab = event.target.closest("[data-tab]");
      if (!tab) return;
      event.preventDefault();
      const path = tab.dataset.tab;
      const tabs = app.openTabs;
      showMenu([
        { label: L("閉じる", "Close"), key: "Alt+W", run: () => app.closeTab(path) },
        { label: L("ほかを閉じる", "Close Others"), run: () => app.closeOthers(path), disabled: tabs.length < 2 },
        { label: L("右側を閉じる", "Close to the Right"), run: () => app.closeRight(path), disabled: tabs.indexOf(path) === tabs.length - 1 },
        { label: L("すべて閉じる", "Close All"), run: () => app.closeAll() },
        SEP,
        { label: L("パスをコピー", "Copy Path"), run: () => app.copyPath(path) },
        { label: L("エクスプローラーで表示", "Reveal in Explorer"), run: () => { app.switchSidePanel("explorer"); app.selectPath(path); } },
      ], { x: event.clientX, y: event.clientY });
    });
  }

  let quick = null;

  function fuzzy(text, query) {
    if (!query) return 1;
    const t = text.toLowerCase();
    const q = query.toLowerCase();
    const at = t.indexOf(q);
    if (at >= 0) return 1000 - at;
    let i = 0;
    for (const ch of t) { if (ch === q[i]) i += 1; if (i === q.length) return 1; }
    return 0;
  }

  function quickItems(value) {
    if (value.startsWith(">")) {
      const q = value.slice(1).trim();
      return commands
        .map((c) => ({ c, score: fuzzy(`${c.group}: ${c.label}`, q) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map(({ c }) => ({ label: c.label, detail: c.group, key: c.key, run: c.run }));
    }
    if (value.startsWith(":")) {
      const line = Number.parseInt(value.slice(1), 10);
      return [{ label: Number.isFinite(line) ? L(`${line} 行目へ移動`, `Go to line ${line}`) : L("行番号を入れてください", "Type a line number"), detail: "", run: Number.isFinite(line) ? () => app.goToLine(line) : null }];
    }
    const q = value.trim();
    const paths = [...app.files, app.specFile];
    const recent = app.openTabs;
    return paths
      .map((path) => ({ path, score: fuzzy(path, q) + (recent.includes(path) ? 5 : 0) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
      .slice(0, 60)
      .map(({ path }) => ({ label: app.baseOf(path), detail: app.parentOf(path), icon: /\.md$/i.test(path) ? "md" : "pop", run: () => app.openFile(path) }));
  }

  function closeQuick(restore = true) {
    if (!quick) return;
    quick.onCancel && restore && quick.onCancel();
    quick.el.remove();
    quick = null;
  }

  function openQuick(prefix = "", options = {}) {
    closeMenu();
    closeQuick();
    const el = document.createElement("div");
    el.className = "quick-backdrop";
    el.innerHTML = `<div class="quick" role="dialog" aria-label="${esc(options.title || L("コマンド", "Command"))}"><input class="quick-input" type="text" role="combobox" aria-expanded="true" aria-controls="quickList" autocomplete="off" spellcheck="false" placeholder="${esc(options.placeholder || L("ファイル名で探す（> でコマンド、: で行へ移動）", "Search files by name (> for commands, : to go to a line)"))}"><ul id="quickList" class="quick-list" role="listbox"></ul></div>`;
    document.body.append(el);
    const input = el.querySelector(".quick-input");
    const list = el.querySelector(".quick-list");
    quick = { el, index: options.initialIndex ?? 0, items: [], onCancel: options.onCancel };
    const render = () => {
      quick.items = options.items ? options.items(input.value) : quickItems(input.value);
      quick.index = Math.min(quick.index, Math.max(0, quick.items.length - 1));
      list.innerHTML = quick.items.length ? quick.items.map((item, i) => `<li role="option" id="qi${i}" class="quick-item${i === quick.index ? " active" : ""}" aria-selected="${i === quick.index}" data-i="${i}">${item.icon ? `<span class="etab-icon" data-kind="${item.icon}" aria-hidden="true"></span>` : ""}${item.swatch ? `<span class="quick-swatch" style="--sw:${item.swatch}" aria-hidden="true"></span>` : ""}<span class="quick-label">${esc(item.label)}</span><span class="quick-detail">${esc(item.detail || "")}</span>${item.key ? `<kbd>${esc(item.key)}</kbd>` : ""}</li>`).join("") : `<li class="quick-empty">${L("見つかりません", "No results")}</li>`;
      input.setAttribute("aria-activedescendant", quick.items.length ? `qi${quick.index}` : "");
      list.querySelector(".active")?.scrollIntoView({ block: "nearest" });
      options.onActive?.(quick.items[quick.index]);
    };
    const accept = (i = quick.index) => {
      const item = quick.items[i];
      if (!item || !item.run) return;
      quick.onCancel = null;
      closeQuick(false);
      item.run();
    };
    input.value = prefix;
    input.addEventListener("input", () => { quick.index = 0; render(); });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") { event.preventDefault(); quick.index = (quick.index + 1) % Math.max(1, quick.items.length); render(); }
      else if (event.key === "ArrowUp") { event.preventDefault(); quick.index = (quick.index - 1 + quick.items.length) % Math.max(1, quick.items.length); render(); }
      else if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); accept(); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeQuick(); app.focusEditor(); }
    });
    list.addEventListener("pointermove", (event) => {
      const li = event.target.closest("[data-i]");
      if (li && Number(li.dataset.i) !== quick.index) { quick.index = Number(li.dataset.i); render(); }
    });
    list.addEventListener("click", (event) => {
      const li = event.target.closest("[data-i]");
      if (li) accept(Number(li.dataset.i));
    });
    el.addEventListener("pointerdown", (event) => { if (event.target === el) { closeQuick(); } });
    render();
    input.focus();
  }

  function pickTheme() {
    const before = app.theme;
    const names = Object.keys(app.themes);
    openQuick("", {
      title: L("テーマを選ぶ", "Color Theme"),
      placeholder: L("テーマを選ぶ（上下キーで試せます）", "Select a color theme (preview with the arrow keys)"),
      items: (value) => names
        .filter((name) => fuzzy(app.themes[name].label, value.trim()) > 0)
        .map((name) => ({ name, label: app.themes[name].label, detail: name === before ? L("いまのテーマ", "current") : app.themes[name].dark ? L("暗い", "dark") : L("明るい", "light"), swatch: app.themes[name].color, run: () => app.setTheme(name) })),
      onActive: (item) => { if (item) app.setTheme(item.name, false); },
      onCancel: () => app.setTheme(before, false),
      initialIndex: Math.max(0, names.indexOf(before)),
    });
  }

  function openDialog(title, body, { wide = false } = {}) {
    closeMenu();
    closeQuick();
    const el = document.createElement("div");
    el.className = "dialog-backdrop";
    el.innerHTML = `<div class="dialog${wide ? " wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="dialog-bar"><span class="dialog-dots" aria-hidden="true"><i></i><i></i><i></i></span><strong>${esc(title)}</strong><button type="button" class="vs-icon dialog-close" aria-label="${L("閉じる", "Close")}">${PopIcons.icon("close")}</button></div><div class="dialog-body">${body}</div></div>`;
    document.body.append(el);
    const close = () => { el.remove(); document.removeEventListener("keydown", onKey, true); app.focusEditor(); };
    const onKey = (event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } };
    document.addEventListener("keydown", onKey, true);
    el.querySelector(".dialog-close").addEventListener("click", close);
    el.addEventListener("pointerdown", (event) => { if (event.target === el) close(); });
    return { el, close };
  }

  function confirmDialog({ message, detail = "", okLabel = "OK" }) {
    return new Promise((resolve) => {
      const { el, close } = openDialog(L("確認", "Confirm"), `<p class="dialog-message">${esc(message)}</p>${detail ? `<p class="dialog-detail">${esc(detail)}</p>` : ""}<div class="dialog-actions"><button type="button" class="dialog-btn" data-v="0">${L("キャンセル", "Cancel")}</button><button type="button" class="dialog-btn primary danger" data-v="1">${esc(okLabel)}</button></div>`);
      let done = false;
      const watch = new MutationObserver(() => { if (!el.isConnected) finish(false); });
      const finish = (value) => { if (done) return; done = true; watch.disconnect(); if (el.isConnected) close(); resolve(value); };
      el.querySelectorAll("[data-v]").forEach((b) => b.addEventListener("click", () => finish(b.dataset.v === "1")));
      watch.observe(document.body, { childList: true });
      el.querySelector("[data-v=\"1\"]").focus();
    });
  }

  // いくつかの答えから 1 つを選ぶ確認（保存していないファイルを閉じるときなど）。Esc・外側のクリックは最初の答え（キャンセル）
  function choiceDialog({ message, detail = "", choices }) {
    return new Promise((resolve) => {
      const buttons = choices.map((choice, i) => `<button type="button" class="dialog-btn${choice.primary ? " primary" : ""}" data-c="${i}">${esc(choice.label)}</button>`).join("");
      const { el, close } = openDialog(L("確認", "Confirm"), `<p class="dialog-message">${esc(message)}</p>${detail ? `<p class="dialog-detail">${esc(detail)}</p>` : ""}<div class="dialog-actions">${buttons}</div>`);
      let done = false;
      const watch = new MutationObserver(() => { if (!el.isConnected) finish(choices[0].value); });
      const finish = (value) => { if (done) return; done = true; watch.disconnect(); if (el.isConnected) close(); resolve(value); };
      el.querySelectorAll("[data-c]").forEach((b) => b.addEventListener("click", () => finish(choices[Number(b.dataset.c)].value)));
      watch.observe(document.body, { childList: true });
      (el.querySelector(".dialog-btn.primary") || el.querySelector("[data-c]")).focus();
    });
  }

  function secretRows() {
    const names = app.secrets.names();
    if (!names.length) return `<p class="secret-empty">${L("まだ何もない", "No secrets yet")}</p>`;
    return names.map((name) => `<div class="set-row secret-row" data-secret="${esc(name)}"><code class="secret-name">${esc(name)}</code><span class="secret-value" aria-label="${L("隠した値", "Hidden value")}">••••••••</span><span class="secret-actions"><button type="button" class="dialog-btn" data-secret-show aria-pressed="false">${L("表示", "Show")}</button><button type="button" class="dialog-btn" data-secret-copy>${L("使い方をコピー", "Copy usage")}</button><button type="button" class="dialog-btn danger-text" data-secret-remove>${L("削除", "Delete")}</button></span></div>`).join("");
  }

  function bindSecrets(el) {
    const list = el.querySelector("#secretList");
    const form = el.querySelector("#secretForm");
    const nameInput = form.querySelector("[name=secretName]");
    const valueInput = form.querySelector("[name=secretValue]");
    const note = form.querySelector(".secret-error");
    const redraw = () => { list.innerHTML = secretRows(); };
    list.addEventListener("click", async (event) => {
      const row = event.target.closest("[data-secret]");
      if (!row) return;
      const name = row.dataset.secret;
      const value = row.querySelector(".secret-value");
      if (event.target.closest("[data-secret-show]")) {
        const button = event.target.closest("[data-secret-show]");
        const shown = button.getAttribute("aria-pressed") === "true";
        value.textContent = shown ? "••••••••" : app.secrets.get(name) ?? "";
        value.classList.toggle("shown", !shown);
        button.setAttribute("aria-pressed", String(!shown));
        button.textContent = shown ? L("表示", "Show") : L("隠す", "Hide");
      } else if (event.target.closest("[data-secret-copy]")) {
        // 値そのものではなく，読み出すコードをコピーする（貼り付けても漏れない）
        try { await navigator.clipboard.writeText(`"${name}" >> Env >> ${name.toLowerCase()}.`); app.toast(L("読み出すコードをコピーしました", "Copied the code that reads it")); } catch { app.toast(L(`"${name}" >> Env で読めます`, `Read it with "${name}" >> Env`)); }
      } else if (event.target.closest("[data-secret-remove]")) {
        if (!(await confirmDialog({ message: L(`秘密の値 ${name} を削除しますか？`, `Delete the secret ${name}?`), detail: L("このブラウザから消えます。元には戻せません。", "It is removed from this browser and cannot be restored."), okLabel: L("削除", "Delete") }))) return;
        app.secrets.remove(name);
        openSettings({ focusSecrets: true });
      }
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const name = nameInput.value.trim();
      const exists = app.secrets.get(name) !== null;
      try {
        app.secrets.set(name, valueInput.value);
      } catch (error) {
        note.textContent = error.message;
        nameInput.focus();
        return;
      }
      note.textContent = "";
      nameInput.value = "";
      valueInput.value = "";
      redraw();
      app.toast(exists ? L(`${name} を上書きしました`, `Updated ${name}`) : L(`${name} をしまいました`, `Saved ${name}`));
      nameInput.focus();
    });
  }

  function openSettings({ focusSecrets = false } = {}) {
    const names = Object.keys(app.themes);
    const ed = app.editor?.();
    const size = ed ? Number(ed.getOption("fontSize")) : 14;
    const body = `
      <section class="set-group">
        <h3>${L("テーマ", "Theme")}</h3>
        <div class="theme-cards" role="radiogroup" aria-label="${L("テーマ", "Theme")}">${names.map((name) => `<button type="button" role="radio" class="theme-card" data-theme-card="${name}" aria-checked="${name === app.theme}"><span class="theme-mini" data-mini="${name}" aria-hidden="true"><i></i><b></b><u></u></span><span>${esc(app.themes[name].label)}</span></button>`).join("")}</div>
      </section>
      <section class="set-group">
        <h3>${L("エディター", "Editor")}</h3>
        <div class="set-row"><span>${L("文字の大きさ", "Font size")}</span><span class="stepper"><button type="button" class="dialog-btn" data-font="-1" aria-label="${L("小さく", "Smaller")}">−</button><output id="setFontSize">${size}</output><button type="button" class="dialog-btn" data-font="1" aria-label="${L("大きく", "Larger")}">＋</button></span></div>
        <label class="set-row"><span>${L("長い行を折り返す", "Wrap long lines")}</span><input type="checkbox" class="set-toggle" data-pref="wrap"${prefs.wrap ? " checked" : ""}></label>
        <label class="set-row"><span>${L("行番号を出す", "Show line numbers")}</span><input type="checkbox" class="set-toggle" data-pref="gutter"${prefs.gutter ? " checked" : ""}></label>
      </section>
      <section class="set-group secret-group" id="secretGroup">
        <h3>${L("秘密の値（API キーなど）", "Secrets (API keys and more)")}</h3>
        <p class="dialog-detail">${L(
          `コードには書かずに，ここにしまう。プログラムからは <code>"名前" &gt;&gt; Env</code> で読む。このブラウザの中だけに置き，共有リンク・ダウンロード・AI 先生には渡さない。出力に値が出たら •••••• に伏せる。<code>Ask</code> は <code>POPCORN_AI_URL</code>・<code>POPCORN_AI_KEY</code>・<code>POPCORN_AI_MODEL</code> を読む。`,
          `Keep secrets here instead of in your code, and read them with <code>"NAME" &gt;&gt; Env</code>. They stay in this browser only and never go into share links, downloads or the AI tutor. If a value shows up in the output, it is hidden as ••••••. <code>Ask</code> reads <code>POPCORN_AI_URL</code>, <code>POPCORN_AI_KEY</code> and <code>POPCORN_AI_MODEL</code>.`,
        )}</p>
        <div id="secretList" class="secret-list">${secretRows()}</div>
        <form id="secretForm" class="secret-form" autocomplete="off">
          <input name="secretName" class="secret-input" placeholder="${L("名前（例：OPENAI_API_KEY）", "Name (e.g. OPENAI_API_KEY)")}" aria-label="${L("名前", "Name")}" spellcheck="false" autocapitalize="characters" required>
          <input name="secretValue" class="secret-input" type="password" placeholder="${L("値", "Value")}" aria-label="${L("値", "Value")}" autocomplete="new-password" required>
          <button type="submit" class="dialog-btn primary">${L("しまう", "Save")}</button>
          <p class="secret-error" role="alert"></p>
        </form>
      </section>`;
    document.querySelector(".dialog-backdrop .dialog-close")?.click();
    const { el } = openDialog(L("設定", "Settings"), body, { wide: true });
    bindSecrets(el);
    el.querySelectorAll("[data-theme-card]").forEach((card) => card.addEventListener("click", () => {
      app.setTheme(card.dataset.themeCard);
      el.querySelectorAll("[data-theme-card]").forEach((c) => c.setAttribute("aria-checked", String(c === card)));
    }));
    el.querySelectorAll("[data-font]").forEach((b) => b.addEventListener("click", () => {
      app.fontSize(Number(b.dataset.font));
      el.querySelector("#setFontSize").textContent = String(app.editor?.()?.getOption("fontSize") ?? "");
    }));
    el.querySelectorAll("[data-pref]").forEach((input) => input.addEventListener("change", () => setPref(input.dataset.pref, input.checked)));
    if (focusSecrets) {
      el.querySelector("#secretGroup").scrollIntoView({ block: "start" });
      el.querySelector("[name=secretName]").focus();
    } else {
      el.querySelector("[aria-checked=\"true\"]")?.focus();
    }
  }

  function openKeys() {
    const rows = commands.filter((c) => c.key).map((c) => `<tr><td>${esc(c.label)}</td><td><kbd>${esc(c.key)}</kbd></td></tr>`).join("");
    openDialog(L("キーボードショートカット", "Keyboard Shortcuts"), `<table class="keys-table"><tbody>${rows}<tr><td>${L("名前の変更（エクスプローラー）", "Rename (Explorer)")}</td><td><kbd>F2</kbd></td></tr><tr><td>${L("削除（エクスプローラー）", "Delete (Explorer)")}</td><td><kbd>Delete</kbd></td></tr></tbody></table>`, { wide: true });
  }

  let chord = false;
  function bindKeys() {
    window.addEventListener("keydown", (event) => {
      const k = event.key.toLowerCase();
      const primary = isMac ? event.metaKey : event.ctrlKey;
      const stop = () => { event.preventDefault(); event.stopPropagation(); };
      if (chord) {
        chord = false;
        if (primary && k === "t") { stop(); pickTheme(); return; }
      }
      if (event.key === "F1" || (primary && event.shiftKey && k === "p")) { stop(); openQuick(">"); return; }
      if (primary && !event.shiftKey && !event.altKey && k === "p") { stop(); openQuick(""); return; }
      if (primary && !event.shiftKey && k === "k") { stop(); chord = true; setTimeout(() => { chord = false; }, 1500); return; }
      if (primary && !event.shiftKey && k === "b") { stop(); app.setSidebarCollapsed(!app.sidebarCollapsed); return; }
      if (primary && event.shiftKey && event.code === "Backquote") { stop(); app.openTerminal(); return; }
      if (primary && !event.shiftKey && (k === "j" || event.code === "Backquote")) { stop(); app.setPanelCollapsed(!app.panelCollapsed); return; }
      if (primary && event.shiftKey && k === "e") { stop(); app.switchSidePanel("explorer"); return; }
      if (primary && event.shiftKey && k === "m") { stop(); app.showPanel("diagnostics"); return; }
      if (primary && !event.shiftKey && k === "g") { stop(); openQuick(":"); return; }
      if (primary && k === ",") { stop(); openSettings(); return; }
      if (event.altKey && !primary && event.code === "KeyN") { stop(); app.newFile(); return; }
      if (event.altKey && !primary && event.code === "KeyW") { stop(); app.closeTab(app.activeFile); return; }
      if (primary && (k === "=" || k === "+") && !event.altKey) { stop(); app.fontSize(1); return; }
      if (primary && k === "-" && !event.altKey) { stop(); app.fontSize(-1); return; }
    }, true);
  }

  window.PopShell = { confirm: confirmDialog, choose: choiceDialog, pickTheme, openQuick, showMenu, openSettings };
  hydratePixels();
  bindMenubar();
  bindSettingsButton();
  bindActivityBar();
  bindChrome();
  bindContextMenus();
  bindKeys();
  applyPrefs();
  syncChrome();
  hydratePixels();
})();
