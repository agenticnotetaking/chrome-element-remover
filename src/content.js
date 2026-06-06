(function () {
  // Prevent double-injection
  if (window.__elementRemoverActive) return;
  window.__elementRemoverActive = true;

  const STORAGE_KEY = "rules:" + location.hostname;

  const undoStack = []; // { element, parent, nextSibling, selector }
  let sessionSelectors = []; // recorded this session, not yet saved
  let savedSets = {}; // name -> selectors[]
  const activeSetNames = new Set(); // sets applied this session (observer re-applies these)
  let hoveredEl = null;
  let observer = null;
  let applyTimer = null;

  // --- Banner ---
  const banner = document.createElement("div");
  banner.className = "element-remover-banner";
  banner.innerHTML =
    '<div class="element-remover-row">' +
    "🧹 <b>Element Remover</b> &nbsp;—&nbsp; " +
    "<kbd>Click</kbd> remove &nbsp; " +
    "<kbd>Ctrl+Z</kbd> undo &nbsp; " +
    "<kbd>Ctrl+S</kbd> save &nbsp; " +
    "<kbd>Esc</kbd> exit &nbsp;" +
    '<span class="element-remover-status"></span>' +
    '<button class="element-remover-btn element-remover-save">💾 Save as…</button>' +
    "</div>" +
    '<div class="element-remover-row element-remover-sets"></div>';
  document.body.appendChild(banner);

  const statusEl = banner.querySelector(".element-remover-status");
  const saveBtn = banner.querySelector(".element-remover-save");
  const setsEl = banner.querySelector(".element-remover-sets");
  saveBtn.addEventListener("click", saveRules);

  function updateBanner(flash) {
    statusEl.textContent =
      flash || (sessionSelectors.length ? "· " + sessionSelectors.length + " new" : "");
    saveBtn.style.display = sessionSelectors.length ? "" : "none";
  }
  updateBanner();

  function renderSets() {
    setsEl.textContent = "";
    const names = Object.keys(savedSets);
    setsEl.style.display = names.length ? "" : "none";
    for (const name of names) {
      const chip = document.createElement("span");
      chip.className =
        "element-remover-chip" + (activeSetNames.has(name) ? " element-remover-chip-active" : "");

      const applyBtn = document.createElement("button");
      applyBtn.className = "element-remover-btn element-remover-chip-apply";
      applyBtn.textContent = "🧨 " + name + " (" + savedSets[name].length + ")";
      applyBtn.title = "Apply this removal set";
      applyBtn.addEventListener("click", () => applySet(name));

      const deleteBtn = document.createElement("button");
      deleteBtn.className = "element-remover-btn element-remover-chip-delete";
      deleteBtn.textContent = "×";
      deleteBtn.title = "Delete this removal set";
      deleteBtn.addEventListener("click", () => deleteSet(name));

      chip.appendChild(applyBtn);
      chip.appendChild(deleteBtn);
      setsEl.appendChild(chip);
    }
  }

  // --- Activate crosshair ---
  document.documentElement.classList.add("element-remover-active");

  // --- Helpers ---
  function isOwnUI(el) {
    return el === banner || banner.contains(el) || el.classList.contains("element-remover-banner");
  }

  function clearHighlight() {
    if (hoveredEl) {
      hoveredEl.classList.remove("element-remover-target");
      hoveredEl = null;
    }
  }

  // Build a CSS selector path for an element (id-anchored if possible,
  // otherwise tag.classes:nth-of-type segments up to body)
  function selectorFor(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement) {
      if (node.id) {
        parts.unshift("#" + CSS.escape(node.id));
        return parts.join(" > ");
      }
      let part = node.localName;
      const classes = [...node.classList]
        .filter((c) => !c.startsWith("element-remover"))
        .slice(0, 3);
      if (classes.length) {
        part += classes.map((c) => "." + CSS.escape(c)).join("");
      }
      const parent = node.parentElement;
      if (parent) {
        const sameTag = [...parent.children].filter((s) => s.localName === node.localName);
        if (sameTag.length > 1) {
          part += ":nth-of-type(" + (sameTag.indexOf(node) + 1) + ")";
        }
      }
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(" > ");
  }

  // --- Saved sets: load / apply / save / delete ---
  function applySelectors(selectors) {
    let count = 0;
    for (const sel of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(sel);
      } catch (e) {
        continue;
      }
      nodes.forEach((el) => {
        if (isOwnUI(el) || el === document.body || el === document.documentElement) return;
        undoStack.push({
          element: el,
          parent: el.parentNode,
          nextSibling: el.nextSibling,
          selector: null, // came from a saved set, not this session
        });
        el.remove();
        count++;
      });
    }
    return count;
  }

  function applySet(name) {
    const n = applySelectors(savedSets[name] || []);
    activeSetNames.add(name);
    renderSets();
    updateBanner("🧨 " + name + ": removed " + n + " element" + (n === 1 ? "" : "s"));
    setTimeout(updateBanner, 2000);
  }

  function persistSets() {
    if (Object.keys(savedSets).length) {
      chrome.storage.local.set({ [STORAGE_KEY]: savedSets });
    } else {
      chrome.storage.local.remove(STORAGE_KEY);
    }
  }

  function saveRules() {
    if (!sessionSelectors.length) return;
    const name = window.prompt(
      "Name for this removal set (existing name = add to that set):",
      Object.keys(savedSets)[0] || ""
    );
    if (!name) return;
    savedSets[name] = [...new Set([...(savedSets[name] || []), ...sessionSelectors])];
    sessionSelectors = [];
    activeSetNames.add(name); // its elements are already removed in this session
    persistSets();
    renderSets();
    updateBanner('✅ saved "' + name + '" for ' + location.hostname);
    setTimeout(updateBanner, 1500);
  }

  function deleteSet(name) {
    if (!window.confirm('Delete removal set "' + name + '"?')) return;
    delete savedSets[name];
    activeSetNames.delete(name);
    persistSets();
    renderSets();
  }

  // Re-apply the sets the user activated this session when the page
  // renders new content (SPAs)
  function startObserver() {
    observer = new MutationObserver(() => {
      if (applyTimer || !activeSetNames.size) return;
      applyTimer = setTimeout(() => {
        applyTimer = null;
        let n = 0;
        for (const name of activeSetNames) {
          n += applySelectors(savedSets[name] || []);
        }
        if (n) updateBanner();
      }, 300);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  chrome.storage.local.get(STORAGE_KEY, (res) => {
    const stored = res[STORAGE_KEY];
    // Migrate v1.1 format (plain selector array) to named sets
    savedSets = Array.isArray(stored) ? { default: stored } : stored || {};
    renderSets();
    startObserver();
  });

  // --- Event handlers ---
  function onMouseOver(e) {
    const el = e.target;
    if (isOwnUI(el) || el === document.documentElement || el === document.body) return;
    clearHighlight();
    hoveredEl = el;
    hoveredEl.classList.add("element-remover-target");
  }

  function onMouseOut(e) {
    if (e.target === hoveredEl) {
      clearHighlight();
    }
  }

  function onClick(e) {
    const el = e.target;
    if (isOwnUI(el)) return; // let banner buttons work

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    if (el === document.documentElement || el === document.body) return;

    clearHighlight();

    // Record selector before removal, while the element is still in place
    const selector = selectorFor(el);
    sessionSelectors.push(selector);

    // Save undo info
    undoStack.push({
      element: el,
      parent: el.parentNode,
      nextSibling: el.nextSibling,
      selector,
    });

    updateBanner();

    // Animate then remove
    el.classList.add("element-remover-poof");
    el.addEventListener(
      "animationend",
      () => {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      { once: true }
    );
  }

  function onKeyDown(e) {
    // Ctrl+Z / Cmd+Z → undo
    if ((e.ctrlKey || e.metaKey) && e.key === "z") {
      e.preventDefault();
      e.stopPropagation();
      const entry = undoStack.pop();
      if (entry) {
        entry.element.classList.remove("element-remover-poof");
        // Restore to original position
        if (entry.nextSibling && entry.nextSibling.parentNode === entry.parent) {
          entry.parent.insertBefore(entry.element, entry.nextSibling);
        } else {
          entry.parent.appendChild(entry.element);
        }
        // Drop its selector from the session recording
        if (entry.selector) {
          const i = sessionSelectors.lastIndexOf(entry.selector);
          if (i !== -1) sessionSelectors.splice(i, 1);
        }
        updateBanner();
      }
      return;
    }

    // Ctrl+S / Cmd+S → save session removals as a named set
    if ((e.ctrlKey || e.metaKey) && e.key === "s") {
      e.preventDefault();
      e.stopPropagation();
      saveRules();
      return;
    }

    // Escape → deactivate
    if (e.key === "Escape") {
      deactivate();
    }
  }

  // --- Deactivate ---
  function deactivate() {
    clearHighlight();
    if (observer) observer.disconnect();
    if (applyTimer) clearTimeout(applyTimer);
    document.documentElement.classList.remove("element-remover-active");
    document.removeEventListener("mouseover", onMouseOver, true);
    document.removeEventListener("mouseout", onMouseOut, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    if (banner.parentNode) banner.parentNode.removeChild(banner);
    window.__elementRemoverActive = false;
  }

  // --- Bind ---
  document.addEventListener("mouseover", onMouseOver, true);
  document.addEventListener("mouseout", onMouseOut, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
})();
