(() => {
  "use strict";

  const TWEET_MAX_CHARS = 280;
  const X_URL_WEIGHT = 23; // X/Twitter counts any attached URL as 23 characters via t.co
  const HASHTAGS = "#BigQuery #GoogleCloud";

  const state = {
    releases: [],
    categories: [],
    updatesById: new Map(),
    selectedUpdateId: null,
    activeCategory: "ALL",
    searchQuery: "",
    isLoading: false,
    hasUserEditedDraft: false,
  };

  // DOM references
  const els = {
    refreshBtn: document.getElementById("refresh-btn"),
    refreshLabel: document.querySelector("#refresh-btn .btn-label"),
    lastUpdated: document.getElementById("last-updated"),
    searchInput: document.getElementById("search-input"),
    categoryFilters: document.getElementById("category-filters"),
    resultsCount: document.getElementById("results-count"),
    errorBanner: document.getElementById("error-banner"),
    errorMessage: document.getElementById("error-message"),
    retryBtn: document.getElementById("retry-btn"),
    loadingState: document.getElementById("loading-state"),
    emptyState: document.getElementById("empty-state"),
    resetFiltersBtn: document.getElementById("reset-filters-btn"),
    releasesContainer: document.getElementById("releases-container"),
    composerEmpty: document.getElementById("composer-empty"),
    composerBody: document.getElementById("composer-body"),
    clearSelectionBtn: document.getElementById("clear-selection-btn"),
    selectedCategory: document.getElementById("selected-category"),
    selectedDate: document.getElementById("selected-date"),
    tweetText: document.getElementById("tweet-text"),
    includeHashtags: document.getElementById("include-hashtags"),
    tweetLinkSelect: document.getElementById("tweet-link-select"),
    charCount: document.getElementById("char-count"),
    urlCountNote: document.getElementById("url-count-note"),
    resetDraftBtn: document.getElementById("reset-draft-btn"),
    tweetNowBtn: document.getElementById("tweet-now-btn"),
    copyTweetBtn: document.getElementById("copy-tweet-btn"),
  };

  function getBadgeClass(category) {
    const normalized = (category || "").toLowerCase();
    if (normalized.includes("feature")) return "badge-feature";
    if (normalized.includes("security")) return "badge-security";
    if (normalized.includes("fix")) return "badge-fixed";
    if (normalized.includes("change")) return "badge-changed";
    if (normalized.includes("deprecat")) return "badge-deprecated";
    if (normalized.includes("break")) return "badge-breaking";
    if (normalized.includes("announce")) return "badge-announcement";
    if (normalized.includes("librar")) return "badge-libraries";
    return "";
  }

  function setLoading(loading) {
    state.isLoading = loading;
    els.refreshBtn.disabled = loading;
    els.refreshBtn.classList.toggle("is-loading", loading);
    els.refreshLabel.textContent = loading ? "Refreshing…" : "Refresh";

    if (loading && state.releases.length === 0) {
      els.loadingState.classList.remove("hidden");
    } else if (!loading) {
      els.loadingState.classList.add("hidden");
    }
  }

  function showError(message) {
    els.errorMessage.textContent = message || "An unexpected error occurred.";
    els.errorBanner.classList.remove("hidden");
  }

  function hideError() {
    els.errorBanner.classList.add("hidden");
    els.errorMessage.textContent = "";
  }

  function formatLocalTime(isoString) {
    try {
      const date = new Date(isoString);
      return date.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch {
      return "just now";
    }
  }

  function buildTweetDraft(update) {
    const useHashtags = els.includeHashtags.checked;
    const attachedUrl = els.tweetLinkSelect.value;

    const prefix = `BigQuery ${update.category} (${update.date}): `;
    const suffix = useHashtags ? ` ${HASHTAGS}` : "";
    const urlReserve = attachedUrl ? X_URL_WEIGHT + 1 : 0;
    const maxBodyLen = TWEET_MAX_CHARS - prefix.length - suffix.length - urlReserve;

    let body = update.text || "";
    if (maxBodyLen <= 20) {
      return `${prefix.trim()}${suffix}`.trim();
    }

    if (body.length > maxBodyLen) {
      const trimmed = body.slice(0, maxBodyLen - 1);
      const lastSpace = trimmed.lastIndexOf(" ");
      body = (lastSpace > 40 ? trimmed.slice(0, lastSpace) : trimmed).replace(/[,;:\-\s]+$/, "") + "…";
    }

    return `${prefix}${body}${suffix}`;
  }

  function updateCharacterCounter() {
    const textLen = els.tweetText.value.length;
    const hasUrl = Boolean(els.tweetLinkSelect.value);
    const effectiveLen = textLen + (hasUrl ? X_URL_WEIGHT + 1 : 0);

    els.charCount.textContent = `${effectiveLen} / ${TWEET_MAX_CHARS}`;
    els.charCount.classList.remove("is-warning", "is-over");

    if (effectiveLen > TWEET_MAX_CHARS) {
      els.charCount.classList.add("is-over");
      els.tweetNowBtn.disabled = true;
    } else {
      els.tweetNowBtn.disabled = false;
      if (effectiveLen >= TWEET_MAX_CHARS - 25) {
        els.charCount.classList.add("is-warning");
      }
    }

    els.urlCountNote.textContent = hasUrl
      ? `Includes +${X_URL_WEIGHT + 1} chars for attached URL`
      : "No URL attached";
  }

  function populateLinkSelector(update) {
    els.tweetLinkSelect.innerHTML = "";

    const releaseOption = document.createElement("option");
    releaseOption.value = update.entry_url;
    releaseOption.textContent = `Release Notes (${update.date})`;
    els.tweetLinkSelect.appendChild(releaseOption);

    if (Array.isArray(update.links)) {
      update.links.forEach((link) => {
        if (!link.url || link.url === update.entry_url) return;
        const opt = document.createElement("option");
        opt.value = link.url;
        const label = link.text && link.text.length > 48
          ? `${link.text.slice(0, 47)}…`
          : link.text || link.url;
        opt.textContent = `Docs: ${label}`;
        els.tweetLinkSelect.appendChild(opt);
      });
    }

    const noneOption = document.createElement("option");
    noneOption.value = "";
    noneOption.textContent = "No link";
    els.tweetLinkSelect.appendChild(noneOption);
  }

  function selectUpdate(updateId, focusComposer = false) {
    const update = state.updatesById.get(updateId);
    if (!update) return;

    state.selectedUpdateId = updateId;
    state.hasUserEditedDraft = false;

    // Update card selection highlight in DOM
    document.querySelectorAll(".update-card.is-selected").forEach((card) => {
      card.classList.remove("is-selected");
      card.setAttribute("aria-selected", "false");
    });

    const activeCard = document.querySelector(`.update-card[data-update-id="${CSS.escape(updateId)}"]`);
    if (activeCard) {
      activeCard.classList.add("is-selected");
      activeCard.setAttribute("aria-selected", "true");
    }

    // Populate composer
    els.composerEmpty.classList.add("hidden");
    els.composerBody.classList.remove("hidden");
    els.clearSelectionBtn.classList.remove("hidden");

    els.selectedCategory.textContent = update.category;
    els.selectedCategory.className = `badge ${getBadgeClass(update.category)}`;
    els.selectedDate.textContent = update.date;

    populateLinkSelector(update);
    els.tweetText.value = buildTweetDraft(update);
    updateCharacterCounter();

    if (focusComposer) {
      els.tweetText.focus();
      if (window.innerWidth <= 960) {
        els.composerBody.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }

  function clearSelection() {
    state.selectedUpdateId = null;
    state.hasUserEditedDraft = false;

    document.querySelectorAll(".update-card.is-selected").forEach((card) => {
      card.classList.remove("is-selected");
      card.setAttribute("aria-selected", "false");
    });

    els.composerBody.classList.add("hidden");
    els.clearSelectionBtn.classList.add("hidden");
    els.composerEmpty.classList.remove("hidden");
  }

  function renderCategoryFilters() {
    els.categoryFilters.innerHTML = "";
    const totalCount = state.updatesById.size;

    const allChip = document.createElement("button");
    allChip.type = "button";
    allChip.className = `filter-chip${state.activeCategory === "ALL" ? " active" : ""}`;
    allChip.innerHTML = `All <span class="chip-count">${totalCount}</span>`;
    allChip.addEventListener("click", () => {
      state.activeCategory = "ALL";
      renderCategoryFilters();
      renderReleases();
    });
    els.categoryFilters.appendChild(allChip);

    state.categories.forEach((cat) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `filter-chip${state.activeCategory === cat.name ? " active" : ""}`;

      const nameSpan = document.createElement("span");
      nameSpan.textContent = cat.name;
      const countSpan = document.createElement("span");
      countSpan.className = "chip-count";
      countSpan.textContent = String(cat.count);

      chip.appendChild(nameSpan);
      chip.appendChild(countSpan);

      chip.addEventListener("click", () => {
        state.activeCategory = cat.name;
        renderCategoryFilters();
        renderReleases();
      });
      els.categoryFilters.appendChild(chip);
    });
  }

  function matchesFilters(update) {
    if (state.activeCategory !== "ALL" && update.category !== state.activeCategory) {
      return false;
    }
    if (!state.searchQuery) {
      return true;
    }
    const q = state.searchQuery.toLowerCase();
    return (
      (update.text || "").toLowerCase().includes(q) ||
      (update.category || "").toLowerCase().includes(q) ||
      (update.date || "").toLowerCase().includes(q)
    );
  }

  function createUpdateCard(update) {
    const isSelected = state.selectedUpdateId === update.id;

    const card = document.createElement("article");
    card.className = `update-card${isSelected ? " is-selected" : ""}`;
    card.dataset.updateId = update.id;
    card.tabIndex = 0;
    card.setAttribute("role", "option");
    card.setAttribute("aria-selected", isSelected ? "true" : "false");

    const header = document.createElement("div");
    header.className = "update-card-header";

    const left = document.createElement("div");
    left.className = "update-card-left";

    const indicator = document.createElement("span");
    indicator.className = "select-indicator";
    indicator.setAttribute("aria-hidden", "true");

    const badge = document.createElement("span");
    badge.className = `badge ${getBadgeClass(update.category)}`;
    badge.textContent = update.category;

    left.appendChild(indicator);
    left.appendChild(badge);

    const tweetBtn = document.createElement("button");
    tweetBtn.type = "button";
    tweetBtn.className = "card-tweet-btn";
    tweetBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true">' +
      '<path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>' +
      "</svg><span>Tweet</span>";
    tweetBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      selectUpdate(update.id, true);
    });

    header.appendChild(left);
    header.appendChild(tweetBtn);

    const body = document.createElement("div");
    body.className = "update-body";
    body.innerHTML = update.html;

    card.appendChild(header);
    card.appendChild(body);

    card.addEventListener("click", (event) => {
      // Allow clicking links inside the note without hijacking navigation
      if (event.target.closest("a")) return;
      // Avoid selecting when user is highlighting text to copy
      const selection = window.getSelection();
      if (selection && selection.toString().length > 0) return;
      selectUpdate(update.id, false);
    });

    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        if (event.target.closest("a") || event.target.closest("button")) return;
        event.preventDefault();
        selectUpdate(update.id, true);
      }
    });

    return card;
  }

  function renderReleases() {
    els.releasesContainer.innerHTML = "";
    const fragment = document.createDocumentFragment();

    let visibleUpdates = 0;
    let visibleDays = 0;

    state.releases.forEach((release) => {
      const filteredUpdates = release.updates.filter(matchesFilters);
      if (filteredUpdates.length === 0) return;

      visibleDays += 1;
      visibleUpdates += filteredUpdates.length;

      const daySection = document.createElement("section");
      daySection.className = "release-day";

      const dayHeader = document.createElement("div");
      dayHeader.className = "release-day-header";

      const title = document.createElement("h2");
      title.className = "release-day-title";
      title.textContent = release.date;

      const externalLink = document.createElement("a");
      externalLink.className = "release-day-link";
      externalLink.href = release.url;
      externalLink.target = "_blank";
      externalLink.rel = "noopener noreferrer";
      externalLink.textContent = "Official release note ↗";

      dayHeader.appendChild(title);
      dayHeader.appendChild(externalLink);
      daySection.appendChild(dayHeader);

      filteredUpdates.forEach((update) => {
        daySection.appendChild(createUpdateCard(update));
      });

      fragment.appendChild(daySection);
    });

    els.releasesContainer.appendChild(fragment);

    if (state.releases.length > 0 && visibleUpdates === 0) {
      els.emptyState.classList.remove("hidden");
    } else {
      els.emptyState.classList.add("hidden");
    }

    const totalUpdates = state.updatesById.size;
    if (visibleUpdates === totalUpdates) {
      els.resultsCount.textContent = `Showing ${visibleUpdates} updates across ${visibleDays} release dates`;
    } else {
      els.resultsCount.textContent = `Showing ${visibleUpdates} of ${totalUpdates} updates across ${visibleDays} dates`;
    }
  }

  async function fetchReleaseNotes() {
    if (state.isLoading) return;
    setLoading(true);
    hideError();

    try {
      const response = await fetch(`/api/release-notes?t=${Date.now()}`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || `Server returned status ${response.status}`);
      }

      state.releases = Array.isArray(data.releases) ? data.releases : [];
      state.categories = Array.isArray(data.categories) ? data.categories : [];
      state.updatesById.clear();

      state.releases.forEach((release) => {
        release.updates.forEach((update) => {
          state.updatesById.set(update.id, update);
        });
      });

      if (
        state.activeCategory !== "ALL" &&
        !state.categories.some((c) => c.name === state.activeCategory)
      ) {
        state.activeCategory = "ALL";
      }

      els.lastUpdated.textContent = `Last refreshed ${formatLocalTime(data.fetched_at)}`;
      renderCategoryFilters();
      renderReleases();

      // Re-sync selection if it still exists after refresh
      if (state.selectedUpdateId) {
        if (state.updatesById.has(state.selectedUpdateId)) {
          const activeCard = document.querySelector(
            `.update-card[data-update-id="${CSS.escape(state.selectedUpdateId)}"]`
          );
          if (activeCard) {
            activeCard.classList.add("is-selected");
            activeCard.setAttribute("aria-selected", "true");
          }
        } else {
          clearSelection();
        }
      }
    } catch (error) {
      showError(error.message || "Failed to fetch BigQuery release notes.");
      if (state.releases.length === 0) {
        els.resultsCount.textContent = "Unable to load release notes";
      }
    } finally {
      setLoading(false);
    }
  }

  function openTweetIntent() {
    const text = els.tweetText.value.trim();
    const url = els.tweetLinkSelect.value.trim();
    if (!text && !url) return;

    const params = new URLSearchParams();
    if (text) params.set("text", text);
    if (url) params.set("url", url);

    const intentUrl = `https://x.com/intent/tweet?${params.toString()}`;
    window.open(intentUrl, "_blank", "noopener,noreferrer");
  }

  async function copyTweetToClipboard() {
    const text = els.tweetText.value.trim();
    const url = els.tweetLinkSelect.value.trim();
    const fullText = url ? `${text}\n${url}` : text;
    if (!fullText) return;

    try {
      await navigator.clipboard.writeText(fullText);
      const original = els.copyTweetBtn.textContent;
      els.copyTweetBtn.textContent = "Copied!";
      setTimeout(() => {
        els.copyTweetBtn.textContent = original;
      }, 1600);
    } catch {
      els.tweetText.select();
      document.execCommand("copy");
    }
  }

  // Event listeners
  els.refreshBtn.addEventListener("click", fetchReleaseNotes);
  els.retryBtn.addEventListener("click", fetchReleaseNotes);

  els.searchInput.addEventListener("input", (event) => {
    state.searchQuery = event.target.value.trim();
    renderReleases();
  });

  els.resetFiltersBtn.addEventListener("click", () => {
    state.searchQuery = "";
    state.activeCategory = "ALL";
    els.searchInput.value = "";
    renderCategoryFilters();
    renderReleases();
  });

  els.clearSelectionBtn.addEventListener("click", clearSelection);

  els.tweetText.addEventListener("input", () => {
    state.hasUserEditedDraft = true;
    updateCharacterCounter();
  });

  els.includeHashtags.addEventListener("change", () => {
    const update = state.updatesById.get(state.selectedUpdateId);
    if (!update) return;
    if (!state.hasUserEditedDraft) {
      els.tweetText.value = buildTweetDraft(update);
    } else if (els.includeHashtags.checked && !els.tweetText.value.includes("#BigQuery")) {
      els.tweetText.value = `${els.tweetText.value.trim()} ${HASHTAGS}`;
    } else if (!els.includeHashtags.checked) {
      els.tweetText.value = els.tweetText.value
        .replace(/\s*#BigQuery\s*#GoogleCloud\s*/g, " ")
        .trim();
    }
    updateCharacterCounter();
  });

  els.tweetLinkSelect.addEventListener("change", () => {
    const update = state.updatesById.get(state.selectedUpdateId);
    if (update && !state.hasUserEditedDraft) {
      els.tweetText.value = buildTweetDraft(update);
    }
    updateCharacterCounter();
  });

  els.resetDraftBtn.addEventListener("click", () => {
    const update = state.updatesById.get(state.selectedUpdateId);
    if (!update) return;
    state.hasUserEditedDraft = false;
    els.tweetText.value = buildTweetDraft(update);
    updateCharacterCounter();
  });

  els.tweetNowBtn.addEventListener("click", openTweetIntent);
  els.copyTweetBtn.addEventListener("click", copyTweetToClipboard);

  // Initial load
  fetchReleaseNotes();
})();
