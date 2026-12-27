/* TriageIQ — login and registration page controller. */
(() => {
  "use strict";

  const THEME_KEY = "triageiq-theme";
  const root = document.documentElement;

  function applyTheme(theme) {
    const value = theme === "dark" ? "dark" : "light";
    root.setAttribute("data-theme", value);
    const icon = document.getElementById("theme-toggle-icon");
    const label = document.getElementById("theme-toggle-label");
    const button = document.getElementById("theme-toggle");
    if (icon) icon.textContent = value === "dark" ? "☀" : "☾";
    if (label) label.textContent = value === "dark" ? "Light mode" : "Dark mode";
    if (button) button.setAttribute("aria-pressed", value === "dark" ? "true" : "false");
    try {
      localStorage.setItem(THEME_KEY, value);
    } catch {
      // Storage can be unavailable in privacy modes; the theme still applies.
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

  applyTheme(initialTheme());

  const state = {
    bootstrap: false,
    companies: [],
    mode: "login",
    busy: false,
  };

  const tabLogin = document.getElementById("tab-login");
  const tabRegister = document.getElementById("tab-register");
  const loginForm = document.getElementById("login-form");
  const registerForm = document.getElementById("register-form");
  const alertBox = document.getElementById("auth-alert");
  const bootstrapBanner = document.getElementById("bootstrap-banner");
  const companyField = document.getElementById("register-company-field");
  const companySelect = document.getElementById("register-company");
  const heading = document.getElementById("auth-heading");
  const subheading = document.getElementById("auth-subheading");
  const eyebrow = document.getElementById("auth-mode-eyebrow");
  const roleNote = document.getElementById("register-role-note");

  function setAlert(message) {
    if (!message) {
      alertBox.hidden = true;
      alertBox.textContent = "";
      return;
    }
    alertBox.textContent = message;
    alertBox.hidden = false;
  }

  function clearErrors(form) {
    form.querySelectorAll(".field-error").forEach((node) => {
      node.textContent = "";
    });
    form.querySelectorAll("[aria-invalid]").forEach((node) => {
      node.removeAttribute("aria-invalid");
    });
  }

  function showErrors(form, error) {
    clearErrors(form);
    setAlert(error.message || "Something went wrong. Try again.");
    const details = error.details || {};
    for (const [field, message] of Object.entries(details)) {
      const errorNode = form.querySelector(`[data-error-for="${field}"]`);
      if (errorNode) errorNode.textContent = message;
      const input = form.querySelector(`[name="${field}"]`);
      if (input) {
        input.setAttribute("aria-invalid", "true");
        if (!errorNode && !alertBox.textContent.includes(message)) {
          alertBox.textContent = `${alertBox.textContent} ${message}`;
        }
      }
    }
  }

  function setMode(mode) {
    state.mode = mode === "register" ? "register" : "login";
    const isRegister = state.mode === "register";
    loginForm.hidden = isRegister;
    registerForm.hidden = !isRegister;
    tabLogin.classList.toggle("is-active", !isRegister);
    tabRegister.classList.toggle("is-active", isRegister);
    tabLogin.setAttribute("aria-selected", String(!isRegister));
    tabRegister.setAttribute("aria-selected", String(isRegister));
    eyebrow.textContent = isRegister
      ? state.bootstrap
        ? "Platform setup"
        : "Join your workspace"
      : "Welcome back";
    heading.textContent = isRegister
      ? state.bootstrap
        ? "Create the Super Admin account"
        : "Create your account"
      : "Sign in to TriageIQ";
    subheading.textContent = isRegister
      ? state.bootstrap
        ? "This first account manages companies, users, and all workspaces."
        : "Customer accounts need an active company workspace."
      : "Use your workspace email and password.";
    setAlert("");
    clearErrors(isRegister ? registerForm : loginForm);
  }

  async function loadOptions() {
    try {
      const response = await fetch("/api/auth/registration-options", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || "Could not load registration options.");
      state.bootstrap = Boolean(payload.data.bootstrap);
      state.companies = Array.isArray(payload.data.companies) ? payload.data.companies : [];
    } catch {
      state.bootstrap = false;
      state.companies = [];
      setAlert("Could not reach the server. Check that TriageIQ is running and reload this page.");
    }

    bootstrapBanner.hidden = !state.bootstrap;
    tabRegister.textContent = state.bootstrap ? "Set up platform" : "Create account";
    companyField.hidden = state.bootstrap;
    roleNote.hidden = state.bootstrap;
    companySelect.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = state.companies.length ? "Select your company…" : "No active companies yet";
    companySelect.appendChild(placeholder);
    for (const company of state.companies) {
      const option = document.createElement("option");
      option.value = company.id;
      option.textContent = company.name;
      companySelect.appendChild(option);
    }
    if (!state.bootstrap && state.companies.length === 1) {
      companySelect.value = state.companies[0].id;
    }
    setMode(state.bootstrap ? "register" : "login");
  }

  async function submitForm(form, path, buildBody) {
    if (state.busy) return;
    clearErrors(form);
    setAlert("");
    const body = buildBody(form);
    if (!body) return;
    state.busy = true;
    const submitButton = form.querySelector('button[type="submit"]');
    const originalLabel = submitButton.textContent;
    submitButton.disabled = true;
    submitButton.textContent = "Please wait…";
    try {
      const response = await fetch(path, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) {
        const error = new Error(payload?.error?.message || "Something went wrong. Try again.");
        error.details = payload?.error?.details || {};
        throw error;
      }
      window.location.assign("/dashboard");
    } catch (error) {
      if (error instanceof TypeError) {
        setAlert("Could not reach the server. Check that TriageIQ is running and try again.");
      } else {
        showErrors(form, error);
      }
      submitButton.disabled = false;
      submitButton.textContent = originalLabel;
    } finally {
      state.busy = false;
    }
  }

  loginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    submitForm(loginForm, "/api/auth/login", (form) => {
      const email = form.elements.email.value.trim();
      const password = form.elements.password.value;
      if (!email || !password) {
        showErrors(form, {
          message: "Enter your email and password.",
          details: {
            ...(email ? {} : { email: "Email is required." }),
            ...(password ? {} : { password: "Password is required." }),
          },
        });
        return null;
      }
      return { email, password };
    });
  });

  registerForm.addEventListener("submit", (event) => {
    event.preventDefault();
    submitForm(registerForm, "/api/auth/register", (form) => {
      const name = form.elements.name.value.trim();
      const email = form.elements.email.value.trim();
      const password = form.elements.password.value;
      const companyId = state.bootstrap ? "" : form.elements.companyId.value;
      const details = {};
      if (name.length < 2) details.name = "Name must be at least 2 characters.";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) details.email = "Enter a valid email address.";
      if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
        details.password = "Use 8+ characters with at least one letter and one number.";
      }
      if (!state.bootstrap && !companyId) details.companyId = "Select your company workspace.";
      if (Object.keys(details).length > 0) {
        showErrors(form, { message: "Please fix the highlighted fields.", details });
        return null;
      }
      const body = { name, email, password };
      if (!state.bootstrap) body.companyId = companyId;
      return body;
    });
  });

  tabLogin.addEventListener("click", () => setMode("login"));
  tabRegister.addEventListener("click", () => setMode("register"));

  document.getElementById("theme-toggle").addEventListener("click", () => {
    applyTheme(root.getAttribute("data-theme") === "dark" ? "light" : "dark");
  });

  loadOptions();
})();
