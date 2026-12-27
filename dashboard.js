/* TriageIQ — multi-company support dashboard controller. */
(() => {
  "use strict";

  const THEME_KEY = "triageiq-theme";

  const STATUSES = ["open", "in_progress", "pending", "resolved", "closed"];
  const STATUS_LABELS = {
    open: "Open",
    in_progress: "In Progress",
    pending: "Pending",
    resolved: "Resolved",
    closed: "Closed",
  };
  const PRIORITIES = ["low", "medium", "high", "critical"];
  const PRIORITY_LABELS = {
    low: "Low",
    medium: "Medium",
    high: "High",
    critical: "Critical",
  };
  const CATEGORIES = [
    "Billing",
    "Account Access",
    "Assessment",
    "API",
    "Card Services",
    "Fraud",
    "Technical Issue",
    "Feature Request",
    "Data & Privacy",
    "General",
  ];
  const ROLE_NAMES = ["super_admin", "company_admin", "support_agent", "customer"];
  const ROLE_LABELS = {
    super_admin: "Super Admin",
    company_admin: "Company Admin",
    support_agent: "Support Agent",
    customer: "Customer",
  };
  const REQUEST_TYPE_LABELS = {
    product_issue: "Product issue",
    bug: "Bug report",
    feature_request: "Feature request",
    invalid: "Invalid / needs review",
  };
  const ACTIVITY_LABELS = {
    ticket_created: "Ticket created",
    assigned: "Ticket assigned",
    unassigned: "Ticket unassigned",
    status_changed: "Status changed",
    priority_changed: "Priority changed",
    category_changed: "Category changed",
    updated: "Ticket details updated",
    customer_replied: "Customer replied",
    agent_replied: "Agent replied",
    internal_note_added: "Internal note added",
  };
  const PAGE_META = {
    overview: {
      eyebrow: "Workspace",
      title: "Overview",
      subtitle: "Live support metrics from your ticket database",
    },
    tickets: {
      eyebrow: "Support",
      title: "Tickets",
      subtitle: "Search, filter, assign, and resolve requests",
    },
    companies: {
      eyebrow: "Workspace",
      title: "Companies",
      subtitle: "Profiles, settings, and onboarding",
    },
    team: {
      eyebrow: "People",
      title: "Team",
      subtitle: "Members, roles, and assignments",
    },
    activity: {
      eyebrow: "History",
      title: "Activity",
      subtitle: "Ticket updates, agent activity, and audit history",
    },
  };

  const state = {
    me: null,
    permissions: new Set(),
    can: {},
    companies: { items: [], loaded: false, search: "" },
    scopeCompanyId: "",
    section: "overview",
    overview: null,
    overviewRequest: 0,
    tickets: {
      items: [],
      pagination: null,
      requestId: 0,
      filters: {
        q: "",
        status: "",
        priority: "",
        category: "",
        assignedAgentId: "",
        sort: "updated_desc",
        page: 1,
        limit: 10,
      },
    },
    team: {
      items: [],
      pagination: null,
      requestId: 0,
      filters: { q: "", role: "", page: 1, limit: 25 },
    },
    activity: { tab: "activity", requestId: 0 },
    assignableCache: new Map(),
    companyDialogId: null,
    userDialogId: null,
    activeTicketId: null,
    creatingTicket: false,
    createAssigneeToken: 0,
    debounceTimers: {},
  };

  const $ = (id) => document.getElementById(id);

  /* ------------------------------------------------------------------------
     Theme
     ------------------------------------------------------------------------ */

  function applyTheme(theme) {
    const value = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", value);
    const icon = $("theme-toggle-icon");
    const label = $("theme-toggle-label");
    const button = $("theme-toggle");
    if (icon) icon.textContent = value === "dark" ? "☀" : "☾";
    if (label) label.textContent = value === "dark" ? "Light mode" : "Dark mode";
    if (button) button.setAttribute("aria-pressed", value === "dark" ? "true" : "false");
    try {
      localStorage.setItem(THEME_KEY, value);
    } catch {
      // Ignore storage errors.
    }
  }

  function initialTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // Ignore storage errors.
    }
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }

  /* ------------------------------------------------------------------------
     DOM & formatting helpers
     ------------------------------------------------------------------------ */

  function appendChildren(node, children) {
    const list = Array.isArray(children) ? children : [children];
    for (const child of list.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function el(tag, options = {}, children = []) {
    const node = document.createElement(tag);
    if (options.className) node.className = options.className;
    if (options.id) node.id = options.id;
    if (options.text !== undefined) node.textContent = String(options.text);
    if (options.type) node.type = options.type;
    if (options.title) node.title = options.title;
    if (options.htmlFor) node.htmlFor = options.htmlFor;
    if (options.name) node.name = options.name;
    if (options.value !== undefined) node.value = options.value;
    if (options.attrs) {
      for (const [key, value] of Object.entries(options.attrs)) {
        if (value === undefined || value === null || value === false) continue;
        node.setAttribute(key, value === true ? "" : String(value));
      }
    }
    if (options.dataset) {
      for (const [key, value] of Object.entries(options.dataset)) node.dataset[key] = String(value);
    }
    if (options.on) {
      for (const [event, handler] of Object.entries(options.on)) {
        node.addEventListener(event, handler);
      }
    }
    appendChildren(node, children);
    return node;
  }

  function option(value, label, selected = false) {
    const node = document.createElement("option");
    node.value = value;
    node.textContent = label;
    if (selected) node.selected = true;
    return node;
  }

  function replaceOptions(select, options) {
    select.replaceChildren(...options);
  }

  function humanize(value) {
    if (value === null || value === undefined || value === "") return "";
    return String(value)
      .replace(/[._]/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase());
  }

  function statusLabel(value) {
    return STATUS_LABELS[value] || humanize(value);
  }

  function priorityLabel(value) {
    return PRIORITY_LABELS[value] || humanize(value);
  }

  function roleLabel(value) {
    return ROLE_LABELS[value] || humanize(value);
  }

  function initials(name) {
    const parts = String(name || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return "?";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }

  const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  function formatDateTime(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return dateTimeFormatter.format(date);
  }

  function relativeTime(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    const diffSeconds = Math.round((date.getTime() - Date.now()) / 1000);
    const abs = Math.abs(diffSeconds);
    if (abs < 60) return "just now";
    const units = [
      ["year", 31536000],
      ["month", 2592000],
      ["week", 604800],
      ["day", 86400],
      ["hour", 3600],
      ["minute", 60],
    ];
    for (const [unit, seconds] of units) {
      if (abs >= seconds) {
        const valueNumber = Math.round(diffSeconds / seconds);
        try {
          return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(valueNumber, unit);
        } catch {
          return formatDateTime(value);
        }
      }
    }
    return formatDateTime(value);
  }

  function timeNode(value) {
    if (!value) return el("span", { className: "muted small", text: "—" });
    return el("time", {
      className: "muted small",
      text: relativeTime(value),
      title: formatDateTime(value),
      attrs: { datetime: value },
    });
  }

  function badge(text, variant) {
    return el("span", { className: `badge badge-${variant}`, text });
  }

  function statusBadge(status) {
    return badge(statusLabel(status), status);
  }

  function priorityBadge(priority) {
    return badge(priorityLabel(priority), priority);
  }

  function roleBadge(role) {
    return badge(roleLabel(role), `role-${role}`);
  }

  function avatarEl(name, small = false) {
    return el("span", {
      className: small ? "avatar avatar-sm" : "avatar",
      text: initials(name),
      attrs: { "aria-hidden": "true" },
    });
  }

  function loadingState(text) {
    return el("div", { className: "loading-state", attrs: { role: "status" } }, [
      el("span", { className: "spinner", attrs: { "aria-hidden": "true" } }),
      el("span", { text }),
    ]);
  }

  function emptyState({ icon = "○", title, message, action = null }) {
    const children = [
      el("span", { className: "state-icon", text: icon, attrs: { "aria-hidden": "true" } }),
      el("h3", { text: title }),
      el("p", { className: "muted", text: message }),
    ];
    if (action) {
      children.push(
        el("button", {
          type: "button",
          className: "btn btn-secondary",
          text: action.label,
          on: { click: action.onClick },
        }),
      );
    }
    return el("div", { className: "empty-state" }, children);
  }

  function errorState(message, retry) {
    const children = [
      el("span", { className: "state-icon", text: "!", attrs: { "aria-hidden": "true" } }),
      el("h3", { text: "Could not load this data" }),
      el("p", { className: "muted", text: message || "Something went wrong." }),
    ];
    if (retry) {
      children.push(
        el("button", {
          type: "button",
          className: "btn btn-secondary",
          text: "Try again",
          on: { click: retry },
        }),
      );
    }
    return el("div", { className: "error-state" }, children);
  }

  function toast(message, kind = "success") {
    const region = $("toast-region");
    if (!region) return;
    const node = el("div", {
      className: `toast toast-${kind}`,
      text: message,
      attrs: { role: kind === "error" ? "alert" : "status" },
    });
    region.appendChild(node);
    window.setTimeout(() => node.remove(), 4200);
  }

  function clearFormErrors(form) {
    form.querySelectorAll(".field-error").forEach((node) => {
      node.textContent = "";
    });
    form.querySelectorAll("[aria-invalid]").forEach((node) => {
      node.removeAttribute("aria-invalid");
    });
    const alertBox = form.querySelector(".form-alert");
    if (alertBox) {
      alertBox.hidden = true;
      alertBox.textContent = "";
    }
  }

  function applyFormError(form, error) {
    clearFormErrors(form);
    const alertBox = form.querySelector(".form-alert");
    if (alertBox) {
      alertBox.textContent = error.message || "Please check the form and try again.";
      alertBox.hidden = false;
    }
    const details = error.details || {};
    for (const [field, message] of Object.entries(details)) {
      const errorNodes = [...form.querySelectorAll("[data-error-for]")];
      const errorNode = errorNodes.find((node) => node.getAttribute("data-error-for") === field);
      if (!errorNode) continue;
      errorNode.textContent = message;
      const fieldWrapper = errorNode.closest(".form-field");
      const input = fieldWrapper
        ? fieldWrapper.querySelector("input, select, textarea")
        : null;
      if (input) input.setAttribute("aria-invalid", "true");
    }
  }

  /* ------------------------------------------------------------------------
     API & permissions
     ------------------------------------------------------------------------ */

  class ApiError extends Error {
    constructor(message, { status = 0, code = "", details = {} } = {}) {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.code = code;
      this.details = details;
    }
  }

  function queryString(params) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === "") continue;
      search.set(key, String(value));
    }
    const text = search.toString();
    return text ? `?${text}` : "";
  }

  async function api(path, { method = "GET", body, headers = {} } = {}) {
    const requestHeaders = { Accept: "application/json", ...headers };
    const options = { method, headers: requestHeaders, credentials: "same-origin" };
    if (body !== undefined) {
      requestHeaders["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    let response;
    try {
      response = await fetch(path, options);
    } catch {
      throw new ApiError("Could not reach the server. Check that TriageIQ is running.", {
        status: 0,
        code: "NETWORK_ERROR",
      });
    }
    let payload = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (response.status === 401) {
      if (!state.initialised || path === "/api/auth/me") {
        window.location.assign("/login");
      } else {
        window.location.assign("/login");
      }
      throw new ApiError(payload?.error?.message || "Your session expired. Sign in again.", {
        status: 401,
        code: "UNAUTHENTICATED",
      });
    }
    if (!response.ok) {
      throw new ApiError(payload?.error?.message || `Request failed (${response.status}).`, {
        status: response.status,
        code: payload?.error?.code || "REQUEST_FAILED",
        details: payload?.error?.details || {},
      });
    }
    return payload || {};
  }

  function hasPerm(permission) {
    return state.permissions.has(permission);
  }

  function isSuper() {
    return state.me?.role === "super_admin";
  }

  function isStaff() {
    return ["super_admin", "company_admin", "support_agent"].includes(state.me?.role);
  }

  function scopeParams(extra = {}) {
    const params = { ...extra };
    if (isSuper() && state.scopeCompanyId) params.companyId = state.scopeCompanyId;
    return params;
  }

  function companyNameById(id) {
    const found = state.companies.items.find((company) => company.id === id);
    return found ? found.name : "";
  }

  function sectionAccess() {
    return {
      overview: hasPerm("analytics:read"),
      tickets: hasPerm("tickets:read"),
      companies: hasPerm("companies:read"),
      team: hasPerm("users:read"),
      activity: hasPerm("activity:read"),
    };
  }

  function defaultSection() {
    return hasPerm("analytics:read") ? "overview" : "tickets";
  }

  function sectionFromHash() {
    const requested = window.location.hash.replace(/^#/, "");
    const access = sectionAccess();
    if (requested && access[requested]) return requested;
    return defaultSection();
  }

  /* ------------------------------------------------------------------------
     Scope, shell & navigation
     ------------------------------------------------------------------------ */

  function updateUserChrome() {
    const user = state.me;
    if (!user) return;
    $("sidebar-avatar").textContent = initials(user.name);
    $("sidebar-user-name").textContent = user.name;
    $("sidebar-user-role").textContent = roleLabel(user.role);
    $("sidebar-user-company").textContent = isSuper()
      ? "All company workspaces"
      : user.company?.name || "No company assigned";
  }

  function syncScopeSelect() {
    const select = $("scope-company");
    if (!select) return;
    if (!isSuper()) {
      state.scopeCompanyId = "";
      return;
    }
    const items = state.companies.items;
    if (state.scopeCompanyId && !items.some((company) => company.id === state.scopeCompanyId)) {
      state.scopeCompanyId = "";
    }
    select.replaceChildren(
      option("", "All companies", state.scopeCompanyId === ""),
      ...items.map((company) =>
        option(
          company.id,
          company.isActive ? company.name : `${company.name} (inactive)`,
          company.id === state.scopeCompanyId,
        ),
      ),
    );
    select.value = state.scopeCompanyId;
  }

  function configureRoleUi() {
    const access = sectionAccess();
    document.querySelectorAll(".nav-item[data-section]").forEach((button) => {
      button.hidden = !access[button.dataset.section];
    });
    $("scope-control").hidden = !isSuper();
    syncScopeSelect();
    const canCreateTicket = hasPerm("tickets:create");
    $("overview-new-ticket").hidden = !canCreateTicket;
    $("new-ticket-button").hidden = !canCreateTicket;
    $("overview-view-tickets").hidden = !hasPerm("tickets:read");
    $("ticket-filter-assignee-field").hidden = !hasPerm("users:read");
    if (!hasPerm("users:read")) {
      $("ticket-filter-assignee").value = "";
      state.tickets.filters.assignedAgentId = "";
    }
    $("new-company-button").hidden = !isSuper();
    $("add-team-button").hidden = !hasPerm("users:manage");
    const auditAllowed = hasPerm("audit:read");
    $("activity-tab-audit").hidden = !auditAllowed;
    if (!auditAllowed && state.activity.tab === "audit") state.activity.tab = "activity";
    $("ticket-create-staff-fields").hidden = !isStaff();
    $("ticket-create-assignee-field").hidden = !hasPerm("tickets:assign");
    if (!isSuper()) {
      $("ticket-create-company-field").hidden = true;
    }
    const subtitle = $("companies-subtitle");
    if (subtitle) {
      subtitle.textContent = isSuper()
        ? "Onboard companies, edit profiles, and manage support settings."
        : state.me?.role === "company_admin"
          ? "View and edit your company profile and support settings."
          : "View your company profile and support settings.";
    }
    if (!access[state.section]) {
      state.section = defaultSection();
    }
  }

  function openSidebar() {
    $("sidebar").classList.add("is-open");
    $("sidebar-backdrop").hidden = false;
    $("menu-button").setAttribute("aria-expanded", "true");
  }

  function closeSidebar() {
    $("sidebar").classList.remove("is-open");
    $("sidebar-backdrop").hidden = true;
    $("menu-button").setAttribute("aria-expanded", "false");
  }

  function showSection(name, { skipLoad = false, skipHistory = false } = {}) {
    const access = sectionAccess();
    const target = access[name] ? name : defaultSection();
    state.section = target;
    document.querySelectorAll(".page-section").forEach((section) => {
      section.hidden = section.id !== `section-${target}`;
    });
    document.querySelectorAll(".nav-item[data-section]").forEach((button) => {
      const active = button.dataset.section === target;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    const meta = PAGE_META[target] || PAGE_META.overview;
    $("page-eyebrow").textContent = meta.eyebrow;
    $("page-title").textContent = meta.title;
    $("page-subtitle").textContent = meta.subtitle;
    if (!skipHistory) {
      try {
        window.history.replaceState(null, "", `#${target}`);
      } catch {
        // Ignore history errors in restricted environments.
      }
    }
    closeSidebar();
    if (!skipLoad) {
      window.scrollTo({ top: 0 });
      loadSectionData(target);
    }
  }

  function loadSectionData(name) {
    if (name === "overview") return loadOverview();
    if (name === "tickets") return loadTickets();
    if (name === "companies") return loadCompanyList();
    if (name === "team") return loadTeam();
    if (name === "activity") return loadActivity();
    return Promise.resolve();
  }

  async function reloadAllVisible() {
    if (state.section === "overview") {
      await loadOverview();
    } else {
      await Promise.all([loadOverview(), loadSectionData(state.section)]);
    }
  }

  /* ------------------------------------------------------------------------
     Overview
     ------------------------------------------------------------------------ */

  async function loadOverview() {
    const container = $("overview-content");
    const token = ++state.overviewRequest;
    if (!state.overview) container.replaceChildren(loadingState("Loading overview…"));
    try {
      const payload = await api(`/api/analytics/overview${queryString(scopeParams())}`);
      if (token !== state.overviewRequest) return;
      state.overview = payload.data;
      renderOverview(payload.data);
    } catch (error) {
      if (token !== state.overviewRequest || error.status === 401) return;
      container.replaceChildren(errorState(error.message, loadOverview));
    }
  }

  function breakdownRows(keys, counts, labels, total, barPrefix) {
    return keys.map((key) => {
      const count = Number(counts?.[key] ?? 0);
      const percent = total > 0 ? Math.round((count / total) * 100) : 0;
      const bar = el("div", { className: `breakdown-bar ${barPrefix}-${key}`, attrs: { "aria-hidden": "true" } });
      bar.style.width = `${percent}%`;
      return el("div", { className: "breakdown-row" }, [
        el("div", { className: "breakdown-row-head" }, [
          el("span", { className: "breakdown-label", text: labels[key] || humanize(key) }),
          el("span", { className: "breakdown-value", text: `${count} · ${percent}%` }),
        ]),
        el("div", { className: "breakdown-track" }, [bar]),
      ]);
    });
  }

  function renderOverview(data) {
    const container = $("overview-content");
    const fragment = document.createDocumentFragment();
    const scopeLabel = isSuper()
      ? state.scopeCompanyId
        ? companyNameById(state.scopeCompanyId) || "Selected company"
        : "All companies"
      : state.me?.company?.name || "Your company";

    fragment.appendChild(
      el("div", { className: "overview-meta" }, [
        badge(scopeLabel, "neutral"),
        el("span", { className: "muted small", text: `Updated ${formatDateTime(data.generatedAt)}` }),
      ]),
    );

    const primaryStats = [
      {
        label: "Total tickets",
        value: data.totalTickets,
        hint: `${data.resolutionRate}% resolution rate`,
        tone: "indigo",
      },
      {
        label: "Open tickets",
        value: data.openTickets,
        hint: "Waiting for an agent",
        tone: "sky",
      },
      {
        label: "Resolved tickets",
        value: data.resolvedTickets,
        hint: `${data.closedTickets} closed`,
        tone: "emerald",
      },
      {
        label: "Critical tickets",
        value: data.criticalTickets,
        hint: `${data.highPriorityTickets} high priority`,
        tone: "rose",
      },
      {
        label: "Pending tickets",
        value: data.pendingTickets,
        hint: `${data.inProgressTickets} in progress`,
        tone: "amber",
      },
    ];
    fragment.appendChild(
      el(
        "div",
        { className: "stats-grid" },
        primaryStats.map((stat) =>
          el("article", { className: `stat-card stat-${stat.tone}` }, [
            el("span", { className: "stat-label", text: stat.label }),
            el("strong", { className: "stat-value", text: stat.value }),
            el("span", { className: "stat-hint", text: stat.hint }),
          ]),
        ),
      ),
    );

    const miniStats = [
      ["In progress", data.inProgressTickets],
      ["Closed", data.closedTickets],
      ["Unassigned", data.unassignedTickets],
      ["High risk", data.highRiskTickets],
      ["Team members", data.teamMembers],
      ["Companies", data.totalCompanies],
    ];
    fragment.appendChild(
      el(
        "div",
        { className: "mini-stats" },
        miniStats.map(([label, value]) =>
          el("div", { className: "mini-stat" }, [
            el("span", { className: "mini-stat-label", text: label }),
            el("strong", { className: "mini-stat-value", text: value }),
          ]),
        ),
      ),
    );

    const breakdownGrid = el("div", { className: "breakdown-grid" });
    const statusPanel = el("section", { className: "card-panel" }, [
      el("header", { className: "panel-head" }, [
        el("h3", { className: "panel-title", text: "Tickets by status" }),
        el("span", { className: "muted small", text: `${data.totalTickets} total` }),
      ]),
      el(
        "div",
        { className: "breakdown-list" },
        breakdownRows(STATUSES, data.byStatus, STATUS_LABELS, data.totalTickets, "bar"),
      ),
    ]);
    const priorityPanel = el("section", { className: "card-panel" }, [
      el("header", { className: "panel-head" }, [
        el("h3", { className: "panel-title", text: "Tickets by priority" }),
        el("span", { className: "muted small", text: `${data.totalTickets} total` }),
      ]),
      el(
        "div",
        { className: "breakdown-list" },
        breakdownRows(PRIORITIES, data.byPriority, PRIORITY_LABELS, data.totalTickets, "bar"),
      ),
    ]);
    breakdownGrid.append(statusPanel, priorityPanel);
    fragment.appendChild(breakdownGrid);

    const recent = Array.isArray(data.recentActivity) ? data.recentActivity : [];
    const recentHeader = el("header", { className: "panel-head" }, [
      el("h3", { className: "panel-title", text: "Recent ticket activity" }),
    ]);
    if (hasPerm("activity:read")) {
      recentHeader.appendChild(
        el("button", {
          type: "button",
          className: "link-button",
          text: "View all activity",
          on: { click: () => showSection("activity") },
        }),
      );
    }
    const recentChildren = [recentHeader];
    if (recent.length === 0) {
      recentChildren.push(
        el("p", {
          className: "empty-inline",
          text: "No ticket activity yet. Create a ticket to start the timeline.",
        }),
      );
    } else {
      recentChildren.push(
        el(
          "div",
          { className: "activity-list" },
          recent.map((item) =>
            el(
              "button",
              {
                type: "button",
                className: "activity-row",
                title: "Open ticket details",
                on: { click: () => openTicketDetail(item.ticketId) },
              },
              [
                el("span", { className: "activity-dot", attrs: { "aria-hidden": "true" } }),
                el("span", { className: "activity-body" }, [
                  el("span", {
                    className: "activity-title",
                    text: `${item.ticketNumber ? `${item.ticketNumber} · ` : ""}${activitySummary(item)}`,
                  }),
                  el("span", {
                    className: "activity-meta",
                    text: `${item.actorName || "System"}${item.companyName ? ` · ${item.companyName}` : ""} · ${relativeTime(item.createdAt)}`,
                  }),
                ]),
              ],
            ),
          ),
        ),
      );
    }
    fragment.appendChild(el("section", { className: "card-panel recent-panel" }, recentChildren));
    container.replaceChildren(fragment);
  }

  function activitySummary(item) {
    const meta = item?.metadata || {};
    switch (item?.action) {
      case "ticket_created":
        return `Created with status ${statusLabel(meta.status)}`;
      case "status_changed":
        return `Status: ${statusLabel(meta.from)} → ${statusLabel(meta.to)}`;
      case "priority_changed":
        return `Priority: ${priorityLabel(meta.from)} → ${priorityLabel(meta.to)}`;
      case "category_changed":
        return `Category: ${meta.from || "—"} → ${meta.to || "—"}`;
      case "assigned":
        return meta.toName ? `Assigned to ${meta.toName}` : "Assigned to an agent";
      case "unassigned":
        return "Removed the assigned agent";
      case "updated":
        return Array.isArray(meta.fields) && meta.fields.length
          ? `Updated ${meta.fields.map(humanize).join(", ").toLowerCase()}`
          : "Ticket details updated";
      case "customer_replied":
        return "Customer sent a message";
      case "agent_replied":
        return "Agent sent a reply";
      case "internal_note_added":
        return "Internal note added";
      default:
        return humanize(item?.action) || "Activity";
    }
  }

  /* ------------------------------------------------------------------------
     Assignable agents
     ------------------------------------------------------------------------ */

  async function getAssignableAgents(companyId = null) {
    const key = isSuper() ? companyId || "__all__" : "__own__";
    if (state.assignableCache.has(key)) return state.assignableCache.get(key);
    const params = { assignable: "1", limit: 100 };
    if (isSuper() && companyId) params.companyId = companyId;
    const payload = await api(`/api/users${queryString(params)}`);
    const list = (payload.data || []).filter(
      (user) =>
        user.isActive && ["support_agent", "company_admin"].includes(user.role),
    );
    state.assignableCache.set(key, list);
    return list;
  }

  /* ------------------------------------------------------------------------
     Tickets
     ------------------------------------------------------------------------ */

  function ticketFilterHasValues() {
    const f = state.tickets.filters;
    return Boolean(f.q || f.status || f.priority || f.category || f.assignedAgentId);
  }

  function syncTicketControlsFromState() {
    const f = state.tickets.filters;
    $("ticket-search").value = f.q;
    $("ticket-filter-status").value = f.status;
    $("ticket-filter-priority").value = f.priority;
    $("ticket-filter-category").value = f.category;
    $("ticket-filter-sort").value = f.sort;
    if (hasPerm("users:read")) $("ticket-filter-assignee").value = f.assignedAgentId;
  }

  function readTicketFiltersFromForm() {
    const f = state.tickets.filters;
    f.q = $("ticket-search").value.trim();
    f.status = $("ticket-filter-status").value;
    f.priority = $("ticket-filter-priority").value;
    f.category = $("ticket-filter-category").value;
    f.sort = $("ticket-filter-sort").value || "updated_desc";
    if (hasPerm("users:read")) f.assignedAgentId = $("ticket-filter-assignee").value;
    f.page = 1;
  }

  function clearTicketFilters() {
    const limit = state.tickets.filters.limit;
    state.tickets.filters = {
      q: "",
      status: "",
      priority: "",
      category: "",
      assignedAgentId: "",
      sort: "updated_desc",
      page: 1,
      limit,
    };
    syncTicketControlsFromState();
    loadTickets();
  }

  async function populateAssigneeFilter() {
    if (!hasPerm("users:read")) return;
    const select = $("ticket-filter-assignee");
    const current = state.tickets.filters.assignedAgentId;
    let agents = [];
    try {
      agents = await getAssignableAgents(isSuper() && state.scopeCompanyId ? state.scopeCompanyId : null);
    } catch {
      agents = [];
    }
    const useCompanyLabel = isSuper() && !state.scopeCompanyId;
    replaceOptions(select, [
      option("", "All assignees"),
      option("unassigned", "Unassigned"),
      ...agents.map((agent) =>
        option(
          agent.id,
          useCompanyLabel && agent.company?.name ? `${agent.name} (${agent.company.name})` : agent.name,
        ),
      ),
    ]);
    if (current === "" || current === "unassigned") {
      select.value = current;
    } else if (agents.some((agent) => agent.id === current)) {
      select.value = current;
    } else {
      select.value = "";
      state.tickets.filters.assignedAgentId = "";
    }
  }

  async function loadTickets() {
    const container = $("ticket-list-container");
    const token = ++state.tickets.requestId;
    container.replaceChildren(loadingState("Loading tickets…"));
    $("ticket-pagination").hidden = true;
    await populateAssigneeFilter();
    if (token !== state.tickets.requestId) return;
    const f = state.tickets.filters;
    const params = scopeParams({
      page: f.page,
      limit: f.limit,
      q: f.q || undefined,
      status: f.status || undefined,
      priority: f.priority || undefined,
      category: f.category || undefined,
      assignedAgentId: f.assignedAgentId || undefined,
      sort: f.sort || undefined,
    });
    try {
      const payload = await api(`/api/tickets${queryString(params)}`);
      if (token !== state.tickets.requestId) return;
      state.tickets.items = payload.data || [];
      state.tickets.pagination = payload.pagination || null;
      const pagination = state.tickets.pagination;
      if (
        state.tickets.items.length === 0 &&
        pagination &&
        pagination.total > 0 &&
        f.page > pagination.totalPages
      ) {
        f.page = Math.max(1, pagination.totalPages);
        return loadTickets();
      }
      renderTickets();
    } catch (error) {
      if (token !== state.tickets.requestId || error.status === 401) return;
      container.replaceChildren(errorState(error.message, loadTickets));
      $("ticket-result-summary").textContent = "";
    }
  }

  function renderTickets() {
    const container = $("ticket-list-container");
    const items = state.tickets.items;
    const pagination = state.tickets.pagination;
    const f = state.tickets.filters;
    if (!items.length) {
      $("ticket-result-summary").textContent = "0 tickets";
      $("ticket-pagination").hidden = true;
      if (ticketFilterHasValues()) {
        container.replaceChildren(
          emptyState({
            icon: "⌕",
            title: "No tickets match your filters",
            message: "Try a different search term or clear the filters to see all tickets.",
            action: { label: "Clear filters", onClick: clearTicketFilters },
          }),
        );
      } else {
        container.replaceChildren(
          emptyState({
            icon: "◌",
            title: "No tickets yet",
            message: "Create the first support ticket for this workspace.",
            action: hasPerm("tickets:create")
              ? { label: "New ticket", onClick: openNewTicketDialog }
              : null,
          }),
        );
      }
      return;
    }

    const start = (pagination.page - 1) * pagination.limit + 1;
    const end = Math.min(pagination.total, start + items.length - 1);
    $("ticket-result-summary").textContent = `Showing ${start}–${end} of ${pagination.total} tickets`;

    const columns = ["Ticket", "Subject"];
    if (isSuper()) columns.push("Company");
    if (isStaff()) columns.push("Customer");
    columns.push("Priority", "Status", "Agent", "Updated", "Actions");
    const columnClasses = {
      Company: "col-company",
      Customer: "col-customer",
      Agent: "col-agent",
    };
    const headerCells = columns.map((label) =>
      el("th", {
        text: label,
        attrs: { scope: "col", className: label === "Actions" ? "actions-cell" : columnClasses[label] || "" },
      }),
    );
    const rows = items.map((ticket) => {
      const subjectCell = el("td", {}, [
        el("button", {
          type: "button",
          className: "link-button ticket-subject-button",
          text: ticket.subject,
          title: ticket.subject,
          on: { click: () => openTicketDetail(ticket.id) },
        }),
      ]);
      if (isStaff() && ["high", "critical"].includes(ticket.riskLevel)) {
        subjectCell.appendChild(
          el("span", { className: "ticket-sub-meta", text: `${humanize(ticket.riskLevel)} risk flag` }),
        );
      }
      const cells = [
        el("td", {}, [
          el("span", { className: "ticket-id", text: ticket.ticketNumber || `#${ticket.id}` }),
        ]),
        subjectCell,
      ];
      if (isSuper()) {
        cells.push(
          el("td", { className: "col-company" }, [
            el("span", { text: ticket.companyName || companyNameById(ticket.companyId) || "—" }),
          ]),
        );
      }
      if (isStaff()) {
        cells.push(
          el("td", { className: "col-customer" }, [
            el("div", { className: "cell-stack" }, [
              el("span", { className: "cell-main", text: ticket.customerName || "—" }),
              ticket.customerEmail
                ? el("span", { className: "cell-sub", text: ticket.customerEmail })
                : null,
            ]),
          ]),
        );
      }
      cells.push(
        el("td", {}, [priorityBadge(ticket.priority)]),
        el("td", {}, [statusBadge(ticket.status)]),
        el("td", { className: "col-agent" }, [
          ticket.assignedAgentName
            ? el("span", { text: ticket.assignedAgentName })
            : el("span", { className: "muted small", text: "Unassigned" }),
        ]),
        el("td", {}, [timeNode(ticket.updatedAt)]),
        el("td", { className: "actions-cell" }, [
          el("button", {
            type: "button",
            className: "btn btn-secondary btn-small",
            text: "View",
            on: { click: () => openTicketDetail(ticket.id) },
          }),
        ]),
      );
      return el("tr", {}, cells);
    });
    const table = el("table", { className: "data-table" }, [
      el("thead", {}, [el("tr", {}, headerCells)]),
      el("tbody", {}, rows),
    ]);
    container.replaceChildren(el("div", { className: "table-wrap" }, [table]));

    $("ticket-pagination").hidden = false;
    $("ticket-page-info").textContent = `Page ${pagination.page} of ${pagination.totalPages}`;
    $("ticket-prev").disabled = pagination.page <= 1;
    $("ticket-next").disabled = pagination.page >= pagination.totalPages;
    $("ticket-limit").value = String(f.limit);
  }

  /* ------------------------------------------------------------------------
     Ticket detail dialog
     ------------------------------------------------------------------------ */

  async function openTicketDetail(id) {
    state.activeTicketId = id;
    const dialog = $("ticket-dialog");
    $("ticket-detail-number").textContent = "Ticket";
    $("ticket-detail-title").textContent = "Loading ticket…";
    $("ticket-detail-content").replaceChildren(loadingState("Loading ticket details…"));
    if (!dialog.open) dialog.showModal();
    await loadTicketDetail(id);
  }

  async function loadTicketDetail(id, { showLoading = true } = {}) {
    const content = $("ticket-detail-content");
    if (showLoading) content.replaceChildren(loadingState("Loading ticket details…"));
    try {
      const payload = await api(`/api/tickets/${id}`);
      if (state.activeTicketId !== id) return;
      const ticket = payload.data;
      state.activeTicket = ticket;
      $("ticket-detail-number").textContent = ticket.ticketNumber || `Ticket #${ticket.id}`;
      $("ticket-detail-title").textContent = ticket.subject;
      let agents = [];
      if (isStaff() && hasPerm("tickets:assign")) {
        try {
          agents = await getAssignableAgents(ticket.companyId);
        } catch {
          agents = [];
        }
      }
      if (state.activeTicketId !== id) return;
      renderTicketDetail(ticket, agents);
    } catch (error) {
      if (state.activeTicketId !== id || error.status === 401) return;
      $("ticket-detail-number").textContent = "Ticket";
      $("ticket-detail-title").textContent = "Ticket unavailable";
      content.replaceChildren(
        errorState(
          error.status === 404
            ? "This ticket was not found, was deleted, or belongs to another workspace."
            : error.message,
          () => loadTicketDetail(id),
        ),
      );
    }
  }

  function renderTicketDetail(ticket, agents) {
    const content = $("ticket-detail-content");
    const fragment = document.createDocumentFragment();

    const topBadges = el("div", { className: "badge-row" }, [
      statusBadge(ticket.status),
      priorityBadge(ticket.priority),
      badge(ticket.category || "General", "neutral"),
    ]);
    if (isStaff() && ["high", "critical"].includes(ticket.riskLevel)) {
      topBadges.appendChild(badge(`${humanize(ticket.riskLevel)} risk`, ticket.riskLevel));
    }
    fragment.appendChild(el("div", { className: "ticket-detail-top" }, [topBadges]));

    const metaItems = [
      ["Company", ticket.companyName || companyNameById(ticket.companyId) || "—"],
      ["Customer", ticket.customerName || "—"],
      ["Assigned agent", ticket.assignedAgentName || "Unassigned"],
      ["Ticket ID", `#${ticket.id}`],
      ["Created", formatDateTime(ticket.createdAt)],
      ["Updated", formatDateTime(ticket.updatedAt)],
    ];
    if (ticket.customerEmail) metaItems.push(["Customer email", ticket.customerEmail]);
    if (ticket.resolvedAt) metaItems.push(["Resolved", formatDateTime(ticket.resolvedAt)]);
    if (ticket.closedAt) metaItems.push(["Closed", formatDateTime(ticket.closedAt)]);
    fragment.appendChild(
      el(
        "div",
        { className: "detail-meta-grid" },
        metaItems.map(([label, value]) =>
          el("div", { className: "detail-meta-item" }, [
            el("span", { className: "detail-label", text: label }),
            el("span", { className: "detail-value", text: value }),
          ]),
        ),
      ),
    );

    if (isStaff() && hasPerm("tickets:update")) {
      fragment.appendChild(buildTicketEditForm(ticket, agents));
    } else {
      fragment.appendChild(
        el("div", { className: "section-block" }, [
          el("h3", { className: "block-title", text: "Description" }),
          el("div", { className: "description-box", text: ticket.description }),
        ]),
      );
    }

    if (isStaff() && ticket.triage) {
      fragment.appendChild(buildTriagePanel(ticket));
    }

    fragment.appendChild(buildMessagesSection(ticket));
    if (Array.isArray(ticket.activity)) {
      fragment.appendChild(buildActivitySection(ticket.activity));
    }
    if (hasPerm("tickets:delete")) {
      fragment.appendChild(
        el("div", { className: "detail-danger" }, [
          el("div", {}, [
            el("strong", { text: "Delete ticket" }),
            el("p", {
              className: "muted small",
              text: "This permanently removes the ticket, its messages, and its activity history.",
            }),
          ]),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-small",
            text: "Delete ticket",
            on: {
              click: async () => {
                const confirmed = await openConfirm({
                  title: "Delete this ticket?",
                  message: `Delete ${ticket.ticketNumber} (“${ticket.subject}”)? This cannot be undone.`,
                  confirmLabel: "Delete ticket",
                });
                if (!confirmed) return;
                try {
                  await api(`/api/tickets/${ticket.id}`, { method: "DELETE" });
                  $("ticket-dialog").close();
                  toast(`Ticket ${ticket.ticketNumber} deleted.`);
                  state.overview = null;
                  await reloadAllVisible();
                } catch (error) {
                  if (error.status !== 401) toast(error.message, "error");
                }
              },
            },
          }),
        ]),
      );
    }

    content.replaceChildren(fragment);
  }

  function buildTicketEditForm(ticket, agents) {
    const form = el("form", {
      className: "detail-edit-form",
      id: "ticket-edit-form",
      attrs: { novalidate: true },
    });
    form.appendChild(el("h3", { className: "form-section-title", text: "Edit ticket" }));
    form.appendChild(el("div", { className: "form-alert", attrs: { role: "alert", hidden: true } }));

    const subjectField = el("div", { className: "form-field" }, [
      el("label", { htmlFor: "ticket-edit-subject", text: "Subject" }),
      el("input", {
        id: "ticket-edit-subject",
        name: "subject",
        type: "text",
        value: ticket.subject,
        attrs: { maxlength: 200, required: true },
      }),
      el("p", { className: "field-error", attrs: { "data-error-for": "subject", "aria-live": "polite" } }),
    ]);
    const descriptionField = el("div", { className: "form-field" }, [
      el("label", { htmlFor: "ticket-edit-description", text: "Description" }),
      el("textarea", {
        id: "ticket-edit-description",
        name: "description",
        text: ticket.description,
        attrs: { rows: 4, maxlength: 10000, required: true },
      }),
      el("p", {
        className: "field-error",
        attrs: { "data-error-for": "description", "aria-live": "polite" },
      }),
    ]);
    form.append(subjectField, descriptionField);

    const statusSelect = el(
      "select",
      { id: "ticket-edit-status", name: "status" },
      STATUSES.map((value) => option(value, statusLabel(value), value === ticket.status)),
    );
    const prioritySelect = el(
      "select",
      { id: "ticket-edit-priority", name: "priority" },
      PRIORITIES.map((value) => option(value, priorityLabel(value), value === ticket.priority)),
    );
    const categorySelect = el(
      "select",
      { id: "ticket-edit-category", name: "category" },
      CATEGORIES.map((value) => option(value, value, value === ticket.category)),
    );
    statusSelect.value = ticket.status;
    prioritySelect.value = ticket.priority;
    categorySelect.value = ticket.category;

    const grid = el("div", { className: "form-grid form-grid-3" }, [
      el("div", { className: "form-field" }, [
        el("label", { htmlFor: "ticket-edit-status", text: "Status" }),
        statusSelect,
        el("p", { className: "field-error", attrs: { "data-error-for": "status", "aria-live": "polite" } }),
      ]),
      el("div", { className: "form-field" }, [
        el("label", { htmlFor: "ticket-edit-priority", text: "Priority" }),
        prioritySelect,
        el("p", {
          className: "field-error",
          attrs: { "data-error-for": "priority", "aria-live": "polite" },
        }),
      ]),
      el("div", { className: "form-field" }, [
        el("label", { htmlFor: "ticket-edit-category", text: "Category" }),
        categorySelect,
        el("p", {
          className: "field-error",
          attrs: { "data-error-for": "category", "aria-live": "polite" },
        }),
      ]),
    ]);
    form.appendChild(grid);

    let assigneeSelect = null;
    if (hasPerm("tickets:assign")) {
      const options = [option("", "Unassigned")];
      for (const agent of agents) options.push(option(agent.id, agent.name));
      if (
        ticket.assignedAgentId &&
        !agents.some((agent) => agent.id === ticket.assignedAgentId)
      ) {
        options.push(
          option(
            ticket.assignedAgentId,
            `${ticket.assignedAgentName || "Current agent"} (inactive or unavailable)`,
          ),
        );
      }
      assigneeSelect = el("select", { id: "ticket-edit-assignee", name: "assignedAgentId" }, options);
      assigneeSelect.value = ticket.assignedAgentId || "";
      form.appendChild(
        el("div", { className: "form-field" }, [
          el("label", { htmlFor: "ticket-edit-assignee", text: "Assigned support agent" }),
          assigneeSelect,
          el("p", {
            className: "field-error",
            attrs: { "data-error-for": "assignedAgentId", "aria-live": "polite" },
          }),
        ]),
      );
    }

    const saveButton = el("button", {
      type: "submit",
      className: "btn btn-primary",
      text: "Save changes",
    });
    form.appendChild(el("div", { className: "form-actions-row" }, [saveButton]));

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      clearFormErrors(form);
      const payload = {};
      const subjectValue = form.elements.namedItem("subject").value.trim();
      const descriptionValue = form.elements.namedItem("description").value.trim();
      const statusValue = form.elements.namedItem("status").value;
      const priorityValue = form.elements.namedItem("priority").value;
      const categoryValue = form.elements.namedItem("category").value;
      if (subjectValue !== ticket.subject) payload.subject = subjectValue;
      if (descriptionValue !== ticket.description) payload.description = descriptionValue;
      if (statusValue !== ticket.status) payload.status = statusValue;
      if (priorityValue !== ticket.priority) payload.priority = priorityValue;
      if (categoryValue !== ticket.category) payload.category = categoryValue;
      if (assigneeSelect) {
        const assigneeValue = assigneeSelect.value;
        if (assigneeValue !== (ticket.assignedAgentId || "")) {
          payload.assignedAgentId = assigneeValue || null;
        }
      }
      if (Object.keys(payload).length === 0) {
        toast("No changes to save.", "info");
        return;
      }
      saveButton.disabled = true;
      saveButton.textContent = "Saving…";
      try {
        await api(`/api/tickets/${ticket.id}`, { method: "PATCH", body: payload });
        toast(`Ticket ${ticket.ticketNumber} updated.`);
        await Promise.all([loadTicketDetail(ticket.id, { showLoading: false }), reloadAllVisible()]);
      } catch (error) {
        if (error.status !== 401) applyFormError(form, error);
      } finally {
        saveButton.disabled = false;
        saveButton.textContent = "Save changes";
      }
    });
    return form;
  }

  function buildTriagePanel(ticket) {
    const triage = ticket.triage;
    const items = [
      ["Risk level", `${humanize(ticket.riskLevel)} (${ticket.riskScore ?? 0}/100)`],
      ["Request type", REQUEST_TYPE_LABELS[ticket.requestType] || humanize(ticket.requestType) || "Unknown"],
      ["Product area", triage.productArea || "General"],
      ["Company hint", triage.companySuggestion || "None"],
    ];
    if (triage.invalid) items.push(["Review flag", "Input flagged as invalid or prompt injection"]);
    if (Array.isArray(triage.riskRules) && triage.riskRules.length) {
      items.push(["Risk signals", triage.riskRules.map((rule) => rule.label || rule.id).join(", ")]);
    }
    return el("section", { className: "triage-panel", attrs: { "aria-label": "Server triage assessment" } }, [
      el("div", { className: "triage-header" }, [
        el("h3", { text: "Server triage assessment" }),
        badge("Internal only", "internal"),
      ]),
      el("p", { className: "triage-justification", text: triage.justification || "No justification was recorded." }),
      el(
        "div",
        { className: "triage-grid" },
        items.map(([label, value]) =>
          el("div", { className: "triage-item" }, [
            el("span", { className: "detail-label", text: label }),
            el("span", { className: "detail-value", text: value }),
          ]),
        ),
      ),
    ]);
  }

  function buildMessagesSection(ticket) {
    const messages = Array.isArray(ticket.messages) ? ticket.messages : [];
    const section = el("section", { className: "section-block", attrs: { "aria-label": "Ticket messages" } }, [
      el("h3", { className: "block-title", text: `Messages (${messages.length})` }),
    ]);
    if (messages.length === 0) {
      section.appendChild(el("p", { className: "empty-inline", text: "No messages yet." }));
    } else {
      const list = el("div", { className: "message-list" });
      for (const message of messages) {
        const senderLabel =
          message.senderName || (message.senderType === "customer" ? "Customer" : "Support team");
        const senderTypeLabel =
          message.senderType === "customer"
            ? "Customer"
            : message.senderType === "system"
              ? "System"
              : "Agent";
        const headChildren = [
          el("span", { className: "message-sender" }, [
            senderLabel,
            el("span", { className: "sender-type", text: senderTypeLabel }),
            message.isInternal ? badge("Internal note", "internal") : null,
          ]),
          timeNode(message.createdAt),
        ];
        list.appendChild(
          el("article", { className: `message${message.isInternal ? " is-internal" : ""}` }, [
            el("div", { className: "message-head" }, headChildren),
            el("p", { className: "message-body", text: message.body }),
          ]),
        );
      }
      section.appendChild(list);
    }

    const replyForm = el("form", {
      className: "message-form",
      id: "message-form",
      attrs: { novalidate: true },
    });
    replyForm.appendChild(el("div", { className: "form-alert", attrs: { role: "alert", hidden: true } }));
    replyForm.appendChild(
      el("div", { className: "form-field" }, [
        el("label", { htmlFor: "message-body", text: isStaff() ? "Reply or comment" : "Add a message" }),
        el("textarea", {
          id: "message-body",
          name: "body",
          attrs: { rows: 3, maxlength: 5000, placeholder: "Write your message…" },
        }),
        el("p", { className: "field-error", attrs: { "data-error-for": "body", "aria-live": "polite" } }),
      ]),
    );
    const actions = el("div", { className: "message-form-actions" });
    if (isStaff()) {
      actions.appendChild(
        el("label", { className: "checkbox", htmlFor: "message-internal" }, [
          el("input", { type: "checkbox", id: "message-internal", name: "isInternal" }),
          el("span", { text: "Internal note (hidden from customers)" }),
        ]),
      );
    } else {
      actions.appendChild(el("span", { className: "muted small", text: "Your reply is visible to the support team." }));
    }
    const sendButton = el("button", { type: "submit", className: "btn btn-primary", text: "Send message" });
    actions.appendChild(sendButton);
    replyForm.appendChild(actions);

    replyForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      clearFormErrors(replyForm);
      const bodyInput = replyForm.elements.namedItem("body");
      const text = bodyInput.value.trim();
      if (!text) {
        applyFormError(replyForm, {
          message: "Write a message before sending.",
          details: { body: "Message is required." },
        });
        bodyInput.focus();
        return;
      }
      const payload = { body: text };
      if (isStaff()) {
        const internalBox = replyForm.elements.namedItem("isInternal");
        payload.isInternal = Boolean(internalBox && internalBox.checked);
      }
      sendButton.disabled = true;
      sendButton.textContent = "Sending…";
      try {
        await api(`/api/tickets/${ticket.id}/messages`, { method: "POST", body: payload });
        toast("Message sent.");
        await Promise.all([loadTicketDetail(ticket.id, { showLoading: false }), reloadAllVisible()]);
      } catch (error) {
        if (error.status !== 401) applyFormError(replyForm, error);
        sendButton.disabled = false;
        sendButton.textContent = "Send message";
      }
    });
    section.appendChild(replyForm);
    return section;
  }

  function buildActivitySection(activity) {
    const section = el("section", { className: "section-block", attrs: { "aria-label": "Ticket activity timeline" } }, [
      el("h3", { className: "block-title", text: "Activity timeline" }),
    ]);
    if (!activity.length) {
      section.appendChild(el("p", { className: "empty-inline", text: "No activity recorded for this ticket." }));
      return section;
    }
    const timeline = el("div", { className: "timeline" });
    for (const item of activity) {
      timeline.appendChild(
        el("div", { className: "timeline-item" }, [
          el("span", { className: "timeline-dot", attrs: { "aria-hidden": "true" } }),
          el("div", { className: "timeline-body" }, [
            el("div", {
              className: "timeline-title",
              text: ACTIVITY_LABELS[item.action] || humanize(item.action),
            }),
            el("div", { className: "timeline-summary", text: activitySummary(item) }),
            el("div", {
              className: "timeline-meta",
              text: `${item.actorName || "System"}${item.actorEmail ? ` (${item.actorEmail})` : ""} · ${formatDateTime(item.createdAt)}`,
            }),
          ]),
        ]),
      );
    }
    section.appendChild(timeline);
    return section;
  }

  /* ------------------------------------------------------------------------
     New ticket dialog
     ------------------------------------------------------------------------ */

  async function openNewTicketDialog() {
    const form = $("ticket-create-form");
    form.reset();
    clearFormErrors(form);
    $("ticket-create-company-note").textContent = "";
    $("ticket-create-subject").value = "";
    $("ticket-create-description").value = "";
    $("ticket-create-customer-name").value = "";
    $("ticket-create-customer-email").value = "";

    const companyField = $("ticket-create-company-field");
    const companySelect = $("ticket-create-company");
    if (isSuper()) {
      companyField.hidden = false;
      const active = state.companies.items.filter((company) => company.isActive);
      replaceOptions(companySelect, [
        option("", active.length ? "Select a company…" : "No active companies — onboard one first"),
        ...active.map((company) => option(company.id, company.name)),
      ]);
      if (state.scopeCompanyId && active.some((company) => company.id === state.scopeCompanyId)) {
        companySelect.value = state.scopeCompanyId;
      }
      companySelect.disabled = false;
    } else {
      companyField.hidden = true;
      companySelect.disabled = true;
      $("ticket-create-company-note").textContent = `Company: ${state.me?.company?.name || "Your company"}`;
    }

    $("ticket-create-staff-fields").hidden = !isStaff();
    $("ticket-create-assignee-field").hidden = !hasPerm("tickets:assign");
    $("ticket-create-hint").textContent = isStaff()
      ? "Every new ticket is classified on the server. Leave Category and Priority on Auto to keep the suggested values."
      : "Every new ticket is classified on the server. Leave Category and Priority on Auto to keep the suggested values.";

    const dialog = $("ticket-create-dialog");
    if (!dialog.open) dialog.showModal();
    await updateCreateAssigneeOptions();
    const focusTarget = isSuper() ? companySelect : $("ticket-create-subject");
    if (focusTarget) focusTarget.focus();
  }

  async function updateCreateAssigneeOptions() {
    if (!hasPerm("tickets:assign")) return;
    const select = $("ticket-create-assignee");
    const token = ++state.createAssigneeToken;
    const previous = select.value;
    let companyId = null;
    if (isSuper()) {
      companyId = $("ticket-create-company").value;
      if (!companyId) {
        select.replaceChildren(option("", "Select a company first"));
        select.disabled = true;
        return;
      }
    }
    select.disabled = false;
    try {
      const agents = await getAssignableAgents(companyId);
      if (token !== state.createAssigneeToken) return;
      replaceOptions(select, [
        option("", "Unassigned (use company auto-assign setting)"),
        ...agents.map((agent) => option(agent.id, agent.name)),
      ]);
      if (agents.some((agent) => agent.id === previous)) select.value = previous;
    } catch {
      if (token !== state.createAssigneeToken) return;
      replaceOptions(select, [
        option("", "Unassigned (use company auto-assign setting)"),
      ]);
    }
  }

  async function submitTicketCreate(event) {
    event.preventDefault();
    const form = $("ticket-create-form");
    clearFormErrors(form);
    if (state.creatingTicket) return;
    const subject = $("ticket-create-subject").value.trim();
    const description = $("ticket-create-description").value.trim();
    const details = {};
    if (subject.length < 3) details.subject = "Subject must be at least 3 characters.";
    if (description.length < 10) details.description = "Description must be at least 10 characters.";
    const companyId = $("ticket-create-company").value;
    if (isSuper() && !companyId) details.companyId = "Select a company for this ticket.";
    if (Object.keys(details).length > 0) {
      applyFormError(form, { message: "Please fix the highlighted fields.", details });
      return;
    }
    const payload = { subject, description };
    if (isSuper()) payload.companyId = companyId;
    const category = $("ticket-create-category").value;
    const priority = $("ticket-create-priority").value;
    if (category) payload.category = category;
    if (priority) payload.priority = priority;
    if (isStaff()) {
      const customerName = $("ticket-create-customer-name").value.trim();
      const customerEmail = $("ticket-create-customer-email").value.trim();
      if (customerName) payload.customerName = customerName;
      if (customerEmail) payload.customerEmail = customerEmail;
    }
    if (hasPerm("tickets:assign")) {
      const assignee = $("ticket-create-assignee").value;
      if (assignee) payload.assignedAgentId = assignee;
    }
    const submitButton = $("ticket-create-submit");
    state.creatingTicket = true;
    submitButton.disabled = true;
    submitButton.textContent = "Creating…";
    try {
      const payloadResponse = await api("/api/tickets", { method: "POST", body: payload });
      const created = payloadResponse.data;
      $("ticket-create-dialog").close();
      toast(`Ticket ${created.ticketNumber} created.`);
      await reloadAllVisible();
      openTicketDetail(created.id);
    } catch (error) {
      if (error.status !== 401) applyFormError(form, error);
    } finally {
      state.creatingTicket = false;
      submitButton.disabled = false;
      submitButton.textContent = "Create ticket";
    }
  }

  /* ------------------------------------------------------------------------
     Companies
     ------------------------------------------------------------------------ */

  function canManageCompany(company) {
    if (isSuper()) return true;
    return state.me?.role === "company_admin" && company.id === state.me.companyId;
  }

  async function loadCompanyList() {
    const container = $("companies-content");
    if (!state.companies.loaded) container.replaceChildren(loadingState("Loading companies…"));
    try {
      const params = isSuper() ? { includeInactive: "1" } : {};
      const payload = await api(`/api/companies${queryString(params)}`);
      state.companies.items = payload.data || [];
      state.companies.loaded = true;
      syncScopeSelect();
      renderCompanies();
      return true;
    } catch (error) {
      if (error.status === 401) return false;
      if (state.section === "companies" || !state.companies.loaded) {
        container.replaceChildren(errorState(error.message, loadCompanyList));
      }
      return false;
    }
  }

  function renderCompanies() {
    if (!state.companies.loaded) return;
    const container = $("companies-content");
    const query = state.companies.search.trim().toLowerCase();
    const items = state.companies.items.filter((company) => {
      if (!query) return true;
      return (
        company.name.toLowerCase().includes(query) ||
        company.slug.toLowerCase().includes(query) ||
        String(company.domain || "").toLowerCase().includes(query)
      );
    });
    if (items.length === 0) {
      container.replaceChildren(
        emptyState({
          icon: "▦",
          title: query ? "No companies match your search" : "No companies yet",
          message: query
            ? "Try a different name, slug, or domain."
            : isSuper()
              ? "Onboard a new company workspace to get started."
              : "No company workspace is linked to your account.",
          action:
            !query && isSuper()
              ? { label: "Onboard company", onClick: () => openCompanyDialog(null) }
              : null,
        }),
      );
      return;
    }
    const grid = el("div", { className: "company-grid" });
    for (const company of items) {
      const settings = company.settings || {};
      const logo = el("div", { className: "company-logo" });
      const fallback = el("span", {
        className: "company-logo-fallback",
        text: initials(company.name),
        attrs: { "aria-hidden": "true" },
      });
      if (company.logoUrl) {
        const image = el("img", {
          className: "company-logo-img",
          attrs: { src: company.logoUrl, alt: "", loading: "lazy", referrerpolicy: "no-referrer" },
        });
        fallback.hidden = true;
        image.addEventListener("error", () => {
          image.remove();
          fallback.hidden = false;
        });
        logo.append(image, fallback);
      } else {
        logo.append(fallback);
      }
      const head = el("div", { className: "company-card-head" }, [
        logo,
        el("div", { className: "company-title-wrap" }, [
          el("h3", { className: "company-title", text: company.name }),
          el("p", {
            className: "company-meta",
            text: `${company.slug}${company.domain ? ` · ${company.domain}` : ""}`,
          }),
        ]),
        el("div", { className: "company-badges" }, [
          company.isActive ? badge("Active", "active") : badge("Inactive", "inactive"),
        ]),
      ]);
      const details = el("div", { className: "company-details" }, [
        el("div", { className: "detail-row" }, [
          el("span", { className: "detail-label", text: "Support email" }),
          el("span", {
            className: "detail-value",
            text: company.supportEmail || settings.supportEmail || "—",
          }),
        ]),
        el("div", { className: "detail-row" }, [
          el("span", { className: "detail-label", text: "SLA target" }),
          el("span", { className: "detail-value", text: `${settings.slaHours ?? 24} hours` }),
        ]),
        el("div", { className: "detail-row" }, [
          el("span", { className: "detail-label", text: "Default priority" }),
          el("span", { className: "detail-value", text: priorityLabel(settings.defaultPriority || "medium") }),
        ]),
        el("div", { className: "detail-row" }, [
          el("span", { className: "detail-label", text: "Auto-assign" }),
          el("span", { className: "detail-value", text: settings.autoAssign ? "On" : "Off" }),
        ]),
        el("div", { className: "detail-row" }, [
          el("span", { className: "detail-label", text: "Timezone" }),
          el("span", { className: "detail-value", text: settings.timezone || "UTC" }),
        ]),
      ]);
      const card = el("article", { className: "company-card" }, [head, details]);
      if (settings.welcomeMessage) {
        card.appendChild(
          el("p", { className: "company-welcome", text: `“${settings.welcomeMessage}”` }),
        );
      }
      if (canManageCompany(company)) {
        card.appendChild(
          el("div", { className: "company-card-actions" }, [
            el("button", {
              type: "button",
              className: "btn btn-secondary btn-small",
              text: "Edit company",
              on: { click: () => openCompanyDialog(company) },
            }),
          ]),
        );
      }
      grid.appendChild(card);
    }
    container.replaceChildren(grid);
  }

  function syncCompanyAdminFields() {
    const isEdit = Boolean(state.companyDialogId);
    const enabled = !isEdit && $("company-admin-enable").checked;
    const inputs = $("company-admin-fields").querySelectorAll("input");
    inputs.forEach((input) => {
      input.disabled = !enabled;
    });
    $("company-admin-fields").classList.toggle("is-disabled", !enabled);
  }

  function openCompanyDialog(company) {
    const form = $("company-form");
    form.reset();
    clearFormErrors(form);
    state.companyDialogId = company ? company.id : null;
    const isEdit = Boolean(company);
    $("company-dialog-title").textContent = isEdit ? "Edit company" : "Onboard new company";
    $("company-dialog-eyebrow").textContent = isEdit ? "Company settings" : "Company onboarding";
    $("company-slug").required = isEdit;
    $("company-slug-hint").textContent = isEdit
      ? "Lowercase letters, numbers, and hyphens."
      : "Optional — generated from the company name if left blank.";
    $("company-admin-section").hidden = isEdit;
    $("company-active-field").hidden = !(isEdit && isSuper());
    $("company-admin-enable").checked = !isEdit;

    const settings = company?.settings || {};
    $("company-name").value = company?.name || "";
    $("company-slug").value = company?.slug || "";
    $("company-domain").value = company?.domain || "";
    $("company-support-email").value = company?.supportEmail || settings.supportEmail || "";
    $("company-logo-url").value = company?.logoUrl || "";
    $("company-sla-hours").value = String(settings.slaHours ?? 24);
    $("company-default-priority").value = settings.defaultPriority || "medium";
    $("company-timezone").value = settings.timezone || "UTC";
    $("company-auto-assign").checked = Boolean(settings.autoAssign);
    $("company-welcome").value = settings.welcomeMessage || "";
    $("company-active").checked = company ? Boolean(company.isActive) : true;
    $("company-admin-name").value = "";
    $("company-admin-email").value = "";
    $("company-admin-password").value = "";
    syncCompanyAdminFields();
    const dialog = $("company-dialog");
    if (!dialog.open) dialog.showModal();
    $("company-name").focus();
  }

  async function submitCompanyForm(event) {
    event.preventDefault();
    const form = $("company-form");
    clearFormErrors(form);
    const isEdit = Boolean(state.companyDialogId);
    const name = $("company-name").value.trim();
    const slug = $("company-slug").value.trim().toLowerCase();
    const domain = $("company-domain").value.trim();
    const supportEmailValue = $("company-support-email").value.trim();
    const logoUrl = $("company-logo-url").value.trim();
    const slaRaw = $("company-sla-hours").value.trim();
    const slaHours = Number(slaRaw);
    const defaultPriority = $("company-default-priority").value;
    const timezone = $("company-timezone").value.trim();
    const autoAssign = $("company-auto-assign").checked;
    const welcomeMessage = $("company-welcome").value.trim();
    const details = {};
    if (name.length < 2) details.name = "Company name must be at least 2 characters.";
    if (slug && !/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(slug)) {
      details.slug = "Use lowercase letters, numbers, and hyphens.";
    }
    if (isEdit && !slug) details.slug = "Slug is required.";
    if (!Number.isInteger(slaHours) || slaHours < 1 || slaHours > 720) {
      details.slaHours = "SLA hours must be a whole number between 1 and 720.";
    }
    const adminEnabled = !isEdit && $("company-admin-enable").checked;
    let adminPayload = null;
    if (adminEnabled) {
      const adminName = $("company-admin-name").value.trim();
      const adminEmail = $("company-admin-email").value.trim();
      const adminPassword = $("company-admin-password").value;
      if (adminName.length < 2) details["admin.name"] = "Admin name must be at least 2 characters.";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(adminEmail)) {
        details["admin.email"] = "Enter a valid admin email address.";
      }
      if (adminPassword.length < 8 || !/[A-Za-z]/.test(adminPassword) || !/[0-9]/.test(adminPassword)) {
        details["admin.password"] = "Use 8+ characters with at least one letter and one number.";
      }
      if (Object.keys(details).length === 0) {
        adminPayload = { name: adminName, email: adminEmail, password: adminPassword };
      }
    }
    if (Object.keys(details).length > 0) {
      applyFormError(form, { message: "Please fix the highlighted fields.", details });
      return;
    }
    const settingsPayload = {
      supportEmail: supportEmailValue,
      slaHours,
      defaultPriority,
      timezone: timezone || "UTC",
      autoAssign,
      welcomeMessage,
    };
    const payload = {
      name,
      domain,
      logoUrl,
      settings: settingsPayload,
    };
    if (supportEmailValue) payload.supportEmail = supportEmailValue;
    if (slug) payload.slug = slug;
    if (isEdit) {
      if (isSuper()) payload.isActive = $("company-active").checked;
    } else if (adminPayload) {
      payload.admin = adminPayload;
    }
    const submitButton = $("company-submit");
    submitButton.disabled = true;
    submitButton.textContent = "Saving…";
    try {
      if (isEdit) {
        await api(`/api/companies/${state.companyDialogId}`, { method: "PATCH", body: payload });
        toast("Company settings updated.");
      } else {
        const response = await api("/api/companies", { method: "POST", body: payload });
        toast(
          response.data?.admin
            ? `${response.data.company.name} onboarded with its first Company Admin.`
            : `${response.data?.company?.name || "Company"} onboarded.`,
        );
      }
      $("company-dialog").close();
      state.assignableCache.clear();
      await loadCompanyList();
      await loadOverview();
      if (state.section === "team") await loadTeam();
      if (state.section === "tickets") await loadTickets();
    } catch (error) {
      if (error.status !== 401) applyFormError(form, error);
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = "Save company";
    }
  }

  /* ------------------------------------------------------------------------
     Team
     ------------------------------------------------------------------------ */

  function readTeamFiltersFromForm(resetPage = true) {
    const f = state.team.filters;
    f.q = $("team-search").value.trim();
    f.role = $("team-filter-role").value;
    if (resetPage) f.page = 1;
  }

  function clearTeamFilters() {
    state.team.filters.q = "";
    state.team.filters.role = "";
    state.team.filters.page = 1;
    $("team-search").value = "";
    $("team-filter-role").value = "";
    loadTeam();
  }

  async function loadTeam() {
    if (!hasPerm("users:read")) return;
    const container = $("team-list-container");
    const token = ++state.team.requestId;
    container.replaceChildren(loadingState("Loading team…"));
    $("team-pagination").hidden = true;
    const f = state.team.filters;
    const params = scopeParams({
      page: f.page,
      limit: f.limit,
      q: f.q || undefined,
      role: f.role || undefined,
    });
    try {
      const payload = await api(`/api/users${queryString(params)}`);
      if (token !== state.team.requestId) return;
      state.team.items = payload.data || [];
      state.team.pagination = payload.pagination || null;
      const pagination = state.team.pagination;
      if (
        state.team.items.length === 0 &&
        pagination &&
        pagination.total > 0 &&
        f.page > pagination.totalPages
      ) {
        f.page = Math.max(1, pagination.totalPages);
        return loadTeam();
      }
      renderTeam();
    } catch (error) {
      if (token !== state.team.requestId || error.status === 401) return;
      container.replaceChildren(errorState(error.message, loadTeam));
      $("team-result-summary").textContent = "";
    }
  }

  function canEditUser(target) {
    if (!hasPerm("users:manage")) return false;
    if (target.id === state.me?.id) return false;
    if (isSuper()) return true;
    if (state.me?.role === "company_admin") {
      return (
        target.companyId === state.me.companyId &&
        ["support_agent", "customer"].includes(target.role)
      );
    }
    return false;
  }

  function renderTeam() {
    const container = $("team-list-container");
    const items = state.team.items;
    const pagination = state.team.pagination;
    const f = state.team.filters;
    if (!items.length) {
      $("team-result-summary").textContent = "0 team members";
      $("team-pagination").hidden = true;
      const filtered = Boolean(f.q || f.role);
      container.replaceChildren(
        emptyState({
          icon: "◎",
          title: filtered ? "No team members match your filters" : "No team members yet",
          message: filtered
            ? "Try a different search term or role."
            : hasPerm("users:manage")
              ? "Invite an agent or admin to start handling tickets."
              : "There are no users in this workspace yet.",
          action: filtered
            ? { label: "Clear filters", onClick: clearTeamFilters }
            : hasPerm("users:manage")
              ? { label: "Add team member", onClick: () => openUserDialog(null) }
              : null,
        }),
      );
      return;
    }
    const start = (pagination.page - 1) * pagination.limit + 1;
    const end = Math.min(pagination.total, start + items.length - 1);
    $("team-result-summary").textContent = `Showing ${start}–${end} of ${pagination.total} users`;

    const headerLabels = ["Member", "Role"];
    if (isSuper()) headerLabels.push("Company");
    headerLabels.push("Status", "Last login", "Actions");
    const rows = items.map((user) => {
      const cells = [
        el("td", {}, [
          el("div", { className: "person-cell" }, [
            avatarEl(user.name, true),
            el("div", { className: "cell-stack" }, [
              el("span", { className: "cell-main", text: user.name }),
              el("span", { className: "cell-sub", text: user.email }),
            ]),
          ]),
        ]),
        el("td", {}, [roleBadge(user.role)]),
      ];
      if (isSuper()) {
        cells.push(
          el("td", { className: "col-company" }, [
            el("span", { text: user.company?.name || "Platform (no company)" }),
          ]),
        );
      }
      cells.push(
        el("td", {}, [
          user.isActive ? badge("Active", "active") : badge("Disabled", "inactive"),
        ]),
        el("td", {}, [
          user.lastLoginAt ? timeNode(user.lastLoginAt) : el("span", { className: "muted small", text: "Never" }),
        ]),
      );
      const actions = el("div", { className: "row-actions" });
      if (canEditUser(user)) {
        actions.appendChild(
          el("button", {
            type: "button",
            className: "btn btn-secondary btn-small",
            text: "Edit",
            on: { click: () => openUserDialog(user) },
          }),
        );
      }
      if (
        hasPerm("tickets:read") &&
        ["support_agent", "company_admin"].includes(user.role)
      ) {
        actions.appendChild(
          el("button", {
            type: "button",
            className: "btn btn-ghost btn-small",
            text: "Assigned tickets",
            title: `View tickets assigned to ${user.name}`,
            on: { click: () => viewAssignedTickets(user) },
          }),
        );
      }
      cells.push(el("td", { className: "actions-cell" }, [actions]));
      return el("tr", {}, cells);
    });
    const table = el("table", { className: "data-table" }, [
      el(
        "thead",
        {},
        [
          el(
            "tr",
            {},
            headerLabels.map((label) =>
              el("th", {
                text: label,
                attrs: {
                  scope: "col",
                  className:
                    label === "Actions"
                      ? "actions-cell"
                      : label === "Company"
                        ? "col-company"
                        : "",
                },
              }),
            ),
          ),
        ],
      ),
      el("tbody", {}, rows),
    ]);
    container.replaceChildren(el("div", { className: "table-wrap" }, [table]));
    $("team-pagination").hidden = false;
    $("team-page-info").textContent = `Page ${pagination.page} of ${pagination.totalPages}`;
    $("team-prev").disabled = pagination.page <= 1;
    $("team-next").disabled = pagination.page >= pagination.totalPages;
  }

  function viewAssignedTickets(user) {
    const filters = state.tickets.filters;
    filters.q = "";
    filters.status = "";
    filters.priority = "";
    filters.category = "";
    filters.assignedAgentId = user.id;
    filters.sort = "updated_desc";
    filters.page = 1;
    syncTicketControlsFromState();
    if (state.section === "tickets") loadTickets();
    else showSection("tickets");
  }

  function populateUserCompanyOptions(selectedId, includeInactive = false) {
    const select = $("user-company");
    const active = state.companies.items.filter((company) => company.isActive);
    const options = [option("", "Select a company…")];
    for (const company of active) options.push(option(company.id, company.name));
    if (includeInactive && selectedId && !active.some((company) => company.id === selectedId)) {
      const existing = state.companies.items.find((company) => company.id === selectedId);
      options.push(
        option(selectedId, `${existing?.name || "Current company"} (inactive)`),
      );
    }
    replaceOptions(select, options);
    select.value = selectedId || "";
  }

  function syncUserCompanyField() {
    const role = $("user-role").value;
    const selectField = $("user-company-field");
    const staticNote = $("user-company-static");
    if (isSuper()) {
      if (role === "super_admin") {
        selectField.hidden = true;
        staticNote.hidden = false;
        staticNote.textContent = "Super Admins manage every company and do not belong to a single company.";
      } else {
        selectField.hidden = false;
        staticNote.hidden = true;
        staticNote.textContent = "";
      }
    } else {
      selectField.hidden = true;
      staticNote.hidden = false;
      staticNote.textContent = `Company: ${state.me?.company?.name || "Your company"}`;
    }
  }

  function openUserDialog(user) {
    const form = $("user-form");
    form.reset();
    clearFormErrors(form);
    state.userDialogId = user ? user.id : null;
    const isEdit = Boolean(user);
    $("user-dialog-title").textContent = isEdit ? "Edit team member" : "Add team member";
    const roleSelect = $("user-role");
    const allowedRoles = isSuper() ? ROLE_NAMES : ["support_agent", "customer"];
    replaceOptions(
      roleSelect,
      allowedRoles.map((role) => option(role, roleLabel(role))),
    );
    $("user-email").readOnly = isEdit;
    $("user-email").required = !isEdit;
    $("user-email-hint").textContent = isEdit
      ? "Email addresses cannot be changed after the account is created."
      : "The email address is used to sign in.";
    $("user-password-label").textContent = isEdit ? "New password (optional)" : "Password";
    $("user-password").required = !isEdit;
    $("user-password").value = "";
    $("user-password").placeholder = isEdit
      ? "Leave blank to keep the current password"
      : "At least 8 characters with a letter and a number";
    $("user-password-hint").textContent = isEdit
      ? "Optional. Leave blank to keep the current password. Otherwise use 8–128 characters with a letter and a number."
      : "Use 8–128 characters with at least one letter and one number.";
    $("user-active-field").hidden = !isEdit;

    if (isEdit) {
      $("user-name").value = user.name;
      $("user-email").value = user.email;
      roleSelect.value = allowedRoles.includes(user.role) ? user.role : allowedRoles[0];
      $("user-active").checked = Boolean(user.isActive);
      populateUserCompanyOptions(user.companyId || "", true);
    } else {
      $("user-name").value = "";
      $("user-email").value = "";
      roleSelect.value = allowedRoles.includes("support_agent") ? "support_agent" : allowedRoles[0];
      $("user-active").checked = true;
      const defaultCompany =
        isSuper() && state.scopeCompanyId
          ? state.scopeCompanyId
          : isSuper()
            ? ""
            : state.me?.companyId || "";
      populateUserCompanyOptions(defaultCompany, false);
    }
    syncUserCompanyField();
    const dialog = $("user-dialog");
    if (!dialog.open) dialog.showModal();
    $("user-name").focus();
  }

  async function submitUserForm(event) {
    event.preventDefault();
    const form = $("user-form");
    clearFormErrors(form);
    const isEdit = Boolean(state.userDialogId);
    const name = $("user-name").value.trim();
    const email = $("user-email").value.trim();
    const password = $("user-password").value;
    const role = $("user-role").value;
    const companyId = $("user-company").value;
    const isActive = $("user-active").checked;
    const details = {};
    if (name.length < 2) details.name = "Name must be at least 2 characters.";
    if (!isEdit && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      details.email = "Enter a valid email address.";
    }
    if (!isEdit && (!password || password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password))) {
      details.password = "Use 8+ characters with at least one letter and one number.";
    }
    if (isEdit && password && (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password))) {
      details.password = "Use 8–128 characters with at least one letter and one number.";
    }
    const needsCompany = isSuper() && role !== "super_admin";
    if (needsCompany && !companyId) details.companyId = "Select a company for this role.";
    if (Object.keys(details).length > 0) {
      applyFormError(form, { message: "Please fix the highlighted fields.", details });
      return;
    }
    const payload = { name, role };
    if (isEdit) {
      if (password) payload.password = password;
      payload.isActive = isActive;
      if (isSuper()) {
        if (role !== "super_admin") payload.companyId = companyId;
      }
    } else {
      payload.email = email;
      payload.password = password;
      if (needsCompany) payload.companyId = companyId;
    }
    const submitButton = $("user-submit");
    submitButton.disabled = true;
    submitButton.textContent = "Saving…";
    try {
      if (isEdit) {
        await api(`/api/users/${state.userDialogId}`, { method: "PATCH", body: payload });
        toast("Team member updated.");
      } else {
        await api("/api/users", { method: "POST", body: payload });
        toast("Team member added.");
      }
      $("user-dialog").close();
      state.assignableCache.clear();
      await loadTeam();
      await loadOverview();
    } catch (error) {
      if (error.status !== 401) applyFormError(form, error);
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = "Save member";
    }
  }

  /* ------------------------------------------------------------------------
     Activity & audit log
     ------------------------------------------------------------------------ */

  function syncActivityTabs() {
    const isAudit = state.activity.tab === "audit";
    const activityTab = $("activity-tab-activity");
    const auditTab = $("activity-tab-audit");
    activityTab.classList.toggle("is-active", !isAudit);
    auditTab.classList.toggle("is-active", isAudit);
    activityTab.setAttribute("aria-selected", String(!isAudit));
    auditTab.setAttribute("aria-selected", String(isAudit));
  }

  function setActivityTab(tab) {
    if (tab === "audit" && !hasPerm("audit:read")) return;
    state.activity.tab = tab === "audit" ? "audit" : "activity";
    syncActivityTabs();
    if (state.section === "activity") loadActivity();
  }

  function auditMetadataSummary(metadata) {
    if (!metadata || typeof metadata !== "object") return "—";
    const parts = [];
    for (const [key, value] of Object.entries(metadata)) {
      if (value === null || value === undefined || value === "") continue;
      let rendered;
      if (Array.isArray(value)) rendered = value.map((item) => humanize(item)).join(", ");
      else if (typeof value === "object") rendered = JSON.stringify(value);
      else if (typeof value === "boolean") rendered = value ? "yes" : "no";
      else rendered = String(value);
      parts.push(`${humanize(key)}: ${rendered}`);
    }
    const summary = parts.join(" · ");
    return summary.length > 180 ? `${summary.slice(0, 177)}…` : summary || "—";
  }

  async function loadActivity() {
    const container = $("activity-content");
    const token = ++state.activity.requestId;
    container.replaceChildren(loadingState("Loading activity…"));
    const isAudit = state.activity.tab === "audit";
    const path = isAudit ? "/api/audit-logs" : "/api/activity";
    const params = scopeParams({ limit: isAudit ? 100 : 50 });
    try {
      const payload = await api(`${path}${queryString(params)}`);
      if (token !== state.activity.requestId) return;
      const items = payload.data || [];
      if (token !== state.activity.requestId) return;
      if (isAudit) renderAuditLog(items);
      else renderActivityFeed(items);
    } catch (error) {
      if (token !== state.activity.requestId || error.status === 401) return;
      container.replaceChildren(errorState(error.message, loadActivity));
    }
  }

  function renderActivityFeed(items) {
    const container = $("activity-content");
    if (!items.length) {
      container.replaceChildren(
        emptyState({
          icon: "≋",
          title: "No ticket activity yet",
          message: "Ticket updates, notes, and replies will appear here as your team works.",
        }),
      );
      return;
    }
    const timeline = el("div", { className: "timeline" });
    for (const item of items) {
      const title = item.ticketNumber
        ? el("button", {
            type: "button",
            className: "link-button",
            text: `${item.ticketNumber} — ${item.ticketSubject || "Ticket"}`,
            title: "Open ticket details",
            on: { click: () => openTicketDetail(item.ticketId) },
          })
        : el("span", { text: activitySummary(item) });
      timeline.appendChild(
        el("div", { className: "timeline-item" }, [
          el("span", { className: "timeline-dot", attrs: { "aria-hidden": "true" } }),
          el("div", { className: "timeline-body" }, [
            el("div", { className: "timeline-title" }, [title]),
            item.ticketNumber
              ? el("div", { className: "timeline-summary", text: activitySummary(item) })
              : null,
            el("div", {
              className: "timeline-meta",
              text: `${item.actorName || "System"}${item.companyName ? ` · ${item.companyName}` : ""} · ${formatDateTime(item.createdAt)}`,
            }),
          ]),
        ]),
      );
    }
    container.replaceChildren(el("div", { className: "activity-feed" }, [timeline]));
  }

  function renderAuditLog(items) {
    const container = $("activity-content");
    if (!items.length) {
      container.replaceChildren(
        emptyState({
          icon: "▤",
          title: "No audit entries yet",
          message: "Sensitive actions such as sign-ins, user changes, and company updates are recorded here.",
        }),
      );
      return;
    }
    const headerCells = ["Time", "Action", "Resource", "Actor", "Company", "Details"].map((label) =>
      el("th", { text: label, attrs: { scope: "col" } }),
    );
    const rows = items.map((entry) =>
      el("tr", {}, [
        el("td", {}, [el("span", { className: "small", text: formatDateTime(entry.createdAt) })]),
        el("td", {}, [el("span", { className: "audit-action", text: entry.action })]),
        el("td", {}, [
          el("span", {
            text: `${humanize(entry.resourceType)}${entry.resourceId ? ` #${entry.resourceId}` : ""}`,
          }),
        ]),
        el("td", {}, [el("span", { text: entry.actorRole ? roleLabel(entry.actorRole) : "System" })]),
        el("td", {}, [
          el("span", { text: entry.companyId ? companyNameById(entry.companyId) || entry.companyId : "Platform" }),
        ]),
        el("td", {}, [
          el("span", { className: "small muted", text: auditMetadataSummary(entry.metadata) }),
        ]),
      ]),
    );
    container.replaceChildren(
      el("div", { className: "table-wrap" }, [
        el("table", { className: "data-table audit-table" }, [
          el("thead", {}, [el("tr", {}, headerCells)]),
          el("tbody", {}, rows),
        ]),
      ]),
    );
  }

  /* ------------------------------------------------------------------------
     Confirmation dialog
     ------------------------------------------------------------------------ */

  let confirmResolver = null;

  function openConfirm({ title, message, confirmLabel = "Confirm" }) {
    const dialog = $("confirm-dialog");
    if (confirmResolver) confirmResolver(false);
    $("confirm-title").textContent = title;
    $("confirm-message").textContent = message;
    $("confirm-ok").textContent = confirmLabel;
    if (!dialog.open) dialog.showModal();
    $("confirm-cancel").focus();
    return new Promise((resolve) => {
      confirmResolver = resolve;
    });
  }

  function settleConfirm(value) {
    const dialog = $("confirm-dialog");
    const resolver = confirmResolver;
    confirmResolver = null;
    if (dialog.open) dialog.close();
    if (resolver) resolver(value);
  }

  /* ------------------------------------------------------------------------
     Event wiring
     ------------------------------------------------------------------------ */

  function bindStaticEvents() {
    $("theme-toggle").addEventListener("click", () => {
      applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
    });

    $("menu-button").addEventListener("click", openSidebar);
    $("sidebar-close").addEventListener("click", closeSidebar);
    $("sidebar-backdrop").addEventListener("click", closeSidebar);

    document.querySelectorAll(".nav-item[data-section]").forEach((button) => {
      button.addEventListener("click", () => {
        const target = button.dataset.section;
        closeSidebar();
        if (target === state.section) return;
        showSection(target);
      });
    });

    $("logout-button").addEventListener("click", async () => {
      const button = $("logout-button");
      button.disabled = true;
      try {
        await api("/api/auth/logout", { method: "POST", body: {} });
        window.location.assign("/login");
      } catch (error) {
        if (error.status !== 401) {
          toast(error.message, "error");
          button.disabled = false;
        }
      }
    });

    $("refresh-button").addEventListener("click", async () => {
      const button = $("refresh-button");
      button.disabled = true;
      try {
        state.assignableCache.clear();
        state.overview = null;
        if (state.section === "overview") {
          await loadOverview();
        } else {
          await loadSectionData(state.section);
          await loadOverview();
        }
        toast("Dashboard refreshed.", "info");
      } finally {
        button.disabled = false;
      }
    });

    $("scope-company").addEventListener("change", async (event) => {
      state.scopeCompanyId = event.target.value;
      state.tickets.filters.assignedAgentId = "";
      state.tickets.filters.page = 1;
      state.team.filters.page = 1;
      state.overview = null;
      if (state.section === "overview") await loadOverview();
      else {
        await loadSectionData(state.section);
        await loadOverview();
      }
    });

    $("overview-view-tickets").addEventListener("click", () => showSection("tickets"));
    $("overview-new-ticket").addEventListener("click", openNewTicketDialog);
    $("new-ticket-button").addEventListener("click", openNewTicketDialog);

    $("ticket-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      readTicketFiltersFromForm();
      loadTickets();
    });
    $("ticket-search").addEventListener("input", () => {
      window.clearTimeout(state.debounceTimers.ticketSearch);
      state.debounceTimers.ticketSearch = window.setTimeout(() => {
        state.tickets.filters.q = $("ticket-search").value.trim();
        state.tickets.filters.page = 1;
        loadTickets();
      }, 320);
    });
    for (const id of [
      "ticket-filter-status",
      "ticket-filter-priority",
      "ticket-filter-category",
      "ticket-filter-assignee",
      "ticket-filter-sort",
    ]) {
      $(id).addEventListener("change", () => {
        readTicketFiltersFromForm();
        loadTickets();
      });
    }
    $("clear-ticket-filters").addEventListener("click", clearTicketFilters);
    $("ticket-prev").addEventListener("click", () => {
      if (state.tickets.filters.page <= 1) return;
      state.tickets.filters.page -= 1;
      loadTickets();
    });
    $("ticket-next").addEventListener("click", () => {
      const pagination = state.tickets.pagination;
      if (!pagination || state.tickets.filters.page >= pagination.totalPages) return;
      state.tickets.filters.page += 1;
      loadTickets();
    });
    $("ticket-limit").addEventListener("change", (event) => {
      state.tickets.filters.limit = Number(event.target.value) || 10;
      state.tickets.filters.page = 1;
      loadTickets();
    });

    $("ticket-create-company").addEventListener("change", updateCreateAssigneeOptions);
    $("ticket-create-form").addEventListener("submit", submitTicketCreate);

    $("company-search").addEventListener("input", (event) => {
      state.companies.search = event.target.value;
      renderCompanies();
    });
    $("new-company-button").addEventListener("click", () => openCompanyDialog(null));
    $("company-admin-enable").addEventListener("change", syncCompanyAdminFields);
    $("company-form").addEventListener("submit", submitCompanyForm);

    $("team-filters").addEventListener("submit", (event) => {
      event.preventDefault();
      readTeamFiltersFromForm();
      loadTeam();
    });
    $("team-search").addEventListener("input", () => {
      window.clearTimeout(state.debounceTimers.teamSearch);
      state.debounceTimers.teamSearch = window.setTimeout(() => {
        state.team.filters.q = $("team-search").value.trim();
        state.team.filters.page = 1;
        loadTeam();
      }, 320);
    });
    $("team-filter-role").addEventListener("change", () => {
      readTeamFiltersFromForm();
      loadTeam();
    });
    $("clear-team-filters").addEventListener("click", clearTeamFilters);
    $("team-prev").addEventListener("click", () => {
      if (state.team.filters.page <= 1) return;
      state.team.filters.page -= 1;
      loadTeam();
    });
    $("team-next").addEventListener("click", () => {
      const pagination = state.team.pagination;
      if (!pagination || state.team.filters.page >= pagination.totalPages) return;
      state.team.filters.page += 1;
      loadTeam();
    });
    $("add-team-button").addEventListener("click", () => openUserDialog(null));
    $("user-role").addEventListener("change", syncUserCompanyField);
    $("user-form").addEventListener("submit", submitUserForm);

    $("activity-tab-activity").addEventListener("click", () => setActivityTab("activity"));
    $("activity-tab-audit").addEventListener("click", () => setActivityTab("audit"));

    document.querySelectorAll("[data-close-dialog]").forEach((button) => {
      button.addEventListener("click", () => {
        const dialog = button.closest("dialog");
        if (dialog) dialog.close();
      });
    });
    document.querySelectorAll("dialog").forEach((dialog) => {
      dialog.addEventListener("click", (event) => {
        if (event.target !== dialog) return;
        if (dialog.id === "confirm-dialog") settleConfirm(false);
        else dialog.close();
      });
    });
    $("ticket-dialog").addEventListener("close", () => {
      state.activeTicketId = null;
    });

    $("confirm-ok").addEventListener("click", () => settleConfirm(true));
    $("confirm-cancel").addEventListener("click", () => settleConfirm(false));
    $("confirm-close").addEventListener("click", () => settleConfirm(false));
    $("confirm-dialog").addEventListener("cancel", (event) => {
      event.preventDefault();
      settleConfirm(false);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && $("sidebar").classList.contains("is-open")) {
        closeSidebar();
        $("menu-button").focus();
      }
    });

    window.addEventListener("hashchange", () => {
      if (!state.initialised) return;
      const target = sectionFromHash();
      if (target !== state.section) showSection(target);
    });
  }

  /* ------------------------------------------------------------------------
     Startup
     ------------------------------------------------------------------------ */

  async function init() {
    applyTheme(initialTheme());
    bindStaticEvents();
    try {
      const payload = await api("/api/auth/me");
      state.me = payload.data.user;
      state.permissions = new Set(payload.data.permissions || []);
      state.can = payload.data.can || {};
    } catch (error) {
      if (error.status !== 401) {
        $("overview-content").replaceChildren(errorState(error.message, () => window.location.reload()));
        $("page-title").textContent = "Dashboard unavailable";
      }
      return;
    }
    updateUserChrome();
    await loadCompanyList();
    configureRoleUi();
    const target = sectionFromHash();
    showSection(target, { skipLoad: true, skipHistory: true });
    state.initialised = true;
    await loadSectionData(target);
  }

  init();
})();
