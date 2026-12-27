// Shared input validation helpers. Validation errors are returned as
// field-level details with HTTP 422 and never expose stack traces.

import { DEFAULT_COMPANY_SETTINGS, TICKET_PRIORITIES } from "../domain/constants.js";
import { HttpError } from "./http.js";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "../security/passwords.js";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

export class Validator {
  constructor(input) {
    this.input = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    this.errors = {};
  }

  fail(field, message) {
    if (!this.errors[field]) this.errors[field] = message;
  }

  has(field) {
    return Object.prototype.hasOwnProperty.call(this.input, field) && this.input[field] !== undefined;
  }

  string(field, { required = false, min = 0, max = 255, trim = true, label = field, allowEmpty = false } = {}) {
    if (!this.has(field) || this.input[field] === null) {
      if (required) this.fail(field, `${label} is required.`);
      return undefined;
    }
    const raw = this.input[field];
    if (typeof raw !== "string") {
      this.fail(field, `${label} must be text.`);
      return undefined;
    }
    const value = trim ? raw.trim() : raw;
    if (value.length === 0) {
      if (required) {
        this.fail(field, `${label} is required.`);
        return undefined;
      }
      if (!allowEmpty) return "";
      return "";
    }
    if (value.length < min) this.fail(field, `${label} must be at least ${min} characters.`);
    if (value.length > max) this.fail(field, `${label} must be at most ${max} characters.`);
    return value;
  }

  email(field, { required = false, label = field } = {}) {
    if (!this.has(field) || this.input[field] === null || this.input[field] === "") {
      if (required) this.fail(field, `${label} is required.`);
      return undefined;
    }
    const value = this.string(field, { required, max: 254, label });
    if (value === undefined) return undefined;
    if (value && !EMAIL_PATTERN.test(value)) {
      this.fail(field, `${label} must be a valid email address.`);
      return undefined;
    }
    return value ? value.toLowerCase() : "";
  }

  enum(field, values, { required = false, label = field } = {}) {
    if (!this.has(field) || this.input[field] === null || this.input[field] === "") {
      if (required) this.fail(field, `${label} is required.`);
      return undefined;
    }
    const raw = this.input[field];
    if (typeof raw !== "string" || !values.includes(raw)) {
      this.fail(field, `${label} must be one of: ${values.join(", ")}.`);
      return undefined;
    }
    return raw;
  }

  boolean(field, { required = false, label = field } = {}) {
    if (!this.has(field) || this.input[field] === null) {
      if (required) this.fail(field, `${label} is required.`);
      return undefined;
    }
    if (typeof this.input[field] !== "boolean") {
      this.fail(field, `${label} must be true or false.`);
      return undefined;
    }
    return this.input[field];
  }

  integer(field, { required = false, min = -Infinity, max = Infinity, label = field } = {}) {
    if (!this.has(field) || this.input[field] === null) {
      if (required) this.fail(field, `${label} is required.`);
      return undefined;
    }
    const value = this.input[field];
    if (typeof value !== "number" || !Number.isInteger(value)) {
      this.fail(field, `${label} must be a whole number.`);
      return undefined;
    }
    if (value < min || value > max) {
      this.fail(field, `${label} must be between ${min} and ${max}.`);
      return undefined;
    }
    return value;
  }

  url(field, { required = false, label = field, max = 500 } = {}) {
    if (!this.has(field) || this.input[field] === null || this.input[field] === "") {
      if (required) this.fail(field, `${label} is required.`);
      return undefined;
    }
    const value = this.string(field, { required, max, label });
    if (value === undefined) return undefined;
    if (value && !/^https?:\/\/[^\s]+$/i.test(value)) {
      this.fail(field, `${label} must start with http:// or https://.`);
      return undefined;
    }
    return value || "";
  }

  object(field, { required = false, label = field } = {}) {
    if (!this.has(field) || this.input[field] === null) {
      if (required) this.fail(field, `${label} is required.`);
      return undefined;
    }
    const raw = this.input[field];
    if (typeof raw !== "object" || Array.isArray(raw)) {
      this.fail(field, `${label} must be an object.`);
      return undefined;
    }
    return raw;
  }

  slug(field, { required = false, label = "Slug" } = {}) {
    const value = this.string(field, { required, min: 2, max: 60, label });
    if (value === undefined) return undefined;
    if (value && !SLUG_PATTERN.test(value.toLowerCase())) {
      this.fail(field, `${label} can use lowercase letters, numbers, and hyphens only.`);
      return undefined;
    }
    return value ? value.toLowerCase() : "";
  }

  password(field, { required = false, label = "Password" } = {}) {
    if (!this.has(field) || this.input[field] === null || this.input[field] === "") {
      if (required) this.fail(field, `${label} is required.`);
      return undefined;
    }
    const raw = this.input[field];
    if (typeof raw !== "string") {
      this.fail(field, `${label} must be text.`);
      return undefined;
    }
    if (raw.length < PASSWORD_MIN_LENGTH) {
      this.fail(field, `${label} must be at least ${PASSWORD_MIN_LENGTH} characters.`);
    } else if (raw.length > PASSWORD_MAX_LENGTH) {
      this.fail(field, `${label} must be at most ${PASSWORD_MAX_LENGTH} characters.`);
    } else if (!/[A-Za-z]/.test(raw) || !/[0-9]/.test(raw)) {
      this.fail(field, `${label} must contain at least one letter and one number.`);
    }
    return raw;
  }

  assert() {
    if (Object.keys(this.errors).length > 0) {
      throw new HttpError(422, "VALIDATION_ERROR", "Please fix the highlighted fields.", {
        details: this.errors,
      });
    }
  }
}

export function assertKnownFields(input, allowed) {
  const errors = {};
  for (const key of Object.keys(input ?? {})) {
    if (!allowed.includes(key)) errors[key] = "Unknown field.";
  }
  if (Object.keys(errors).length > 0) {
    throw new HttpError(422, "VALIDATION_ERROR", "Unknown field in request.", { details: errors });
  }
}

export function queryInteger(value, fallback, { min = 1, max = 100, field = "value" } = {}) {
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new HttpError(422, "VALIDATION_ERROR", `${field} must be a whole number between ${min} and ${max}.`, {
      details: { [field]: `${field} must be a whole number between ${min} and ${max}.` },
    });
  }
  return parsed;
}

export function queryEnum(value, values, field) {
  if (value === null || value === undefined || value === "") return undefined;
  if (!values.includes(value)) {
    throw new HttpError(422, "VALIDATION_ERROR", `${field} is not valid.`, {
      details: { [field]: `${field} must be one of: ${values.join(", ")}.` },
    });
  }
  return value;
}

export function queryBoolean(value) {
  if (value === null || value === undefined || value === "") return false;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

export function validateCompanySettings(raw, existing = {}) {
  if (raw === undefined) return { settings: existing, errors: {} };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { settings: existing, errors: { settings: "Settings must be an object." } };
  }
  const errors = {};
  const allowed = Object.keys(DEFAULT_COMPANY_SETTINGS);
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) errors[key] = "Unknown setting.";
  }
  const merged = { ...DEFAULT_COMPANY_SETTINGS, ...existing };
  for (const key of allowed) {
    if (!(key in raw)) continue;
    const value = raw[key];
    if (key === "supportEmail") {
      if (typeof value !== "string" || (value.trim() && !EMAIL_PATTERN.test(value.trim()))) {
        errors.supportEmail = "Support email must be a valid email address.";
      } else {
        merged.supportEmail = value.trim().toLowerCase();
      }
    } else if (key === "timezone") {
      if (typeof value !== "string" || value.trim().length < 1 || value.trim().length > 64) {
        errors.timezone = "Timezone must be 1 to 64 characters.";
      } else {
        merged.timezone = value.trim();
      }
    } else if (key === "slaHours") {
      if (!Number.isInteger(value) || value < 1 || value > 720) {
        errors.slaHours = "SLA hours must be a whole number between 1 and 720.";
      } else {
        merged.slaHours = value;
      }
    } else if (key === "defaultPriority") {
      if (!TICKET_PRIORITIES.includes(value)) {
        errors.defaultPriority = `Default priority must be one of: ${TICKET_PRIORITIES.join(", ")}.`;
      } else {
        merged.defaultPriority = value;
      }
    } else if (key === "autoAssign") {
      if (typeof value !== "boolean") errors.autoAssign = "Auto-assign must be true or false.";
      else merged.autoAssign = value;
    } else if (key === "welcomeMessage") {
      if (typeof value !== "string" || value.length > 500) {
        errors.welcomeMessage = "Welcome message must be at most 500 characters.";
      } else {
        merged.welcomeMessage = value.trim();
      }
    }
  }
  return { settings: merged, errors };
}

export function assertNoErrors(errors) {
  if (Object.keys(errors).length > 0) {
    throw new HttpError(422, "VALIDATION_ERROR", "Please fix the highlighted fields.", {
      details: errors,
    });
  }
}
