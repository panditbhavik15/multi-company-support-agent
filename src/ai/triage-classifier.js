// Deterministic ticket classification and risk assessment.
// This preserves the rule-based behaviour of the original browser triage
// engine (triage-engine.js) on the server without calling an LLM.

const COMPANY_KEYWORDS = {
  HackerRank: [
    "hackerrank",
    "hacker rank",
    "coding test",
    "coding challenge",
    "assessment",
    "codepair",
    "test invite",
    "proctoring",
  ],
  Claude: [
    "claude",
    "anthropic",
    "api key",
    "token limit",
    "context window",
    "claude pro",
    "claude.ai",
    "sonnet",
    "opus",
    "haiku",
  ],
  Visa: [
    "visa",
    "credit card",
    "debit card",
    "transaction",
    "card number",
    "cvv",
    "merchant",
    "cardholder",
    "visa direct",
    "payment",
  ],
};

export const PRODUCT_AREA_KEYWORDS = {
  Billing: [
    "billing",
    "invoice",
    "charge",
    "payment",
    "subscription",
    "plan",
    "pricing",
    "refund",
    "cost",
    "fee",
  ],
  "Account Access": [
    "login",
    "password",
    "sign in",
    "locked out",
    "reset",
    "can't access",
    "authentication",
    "2fa",
    "mfa",
    "email verification",
  ],
  Assessment: [
    "test",
    "assessment",
    "challenge",
    "coding test",
    "invite",
    "invitation",
    "score",
    "result",
    "proctoring",
    "codepair",
    "candidate",
  ],
  API: [
    "api",
    "endpoint",
    "rate limit",
    "token",
    "sdk",
    "integration",
    "webhook",
    "rest",
    "request",
  ],
  "Card Services": [
    "card",
    "transaction",
    "atm",
    "purchase",
    "decline",
    "limit",
    "pin",
    "chip",
    "contactless",
    "virtual card",
  ],
  Fraud: [
    "fraud",
    "fraudulent",
    "unauthorized",
    "stolen",
    "suspicious",
    "scam",
    "phishing",
    "identity theft",
  ],
  "Technical Issue": [
    "bug",
    "error",
    "crash",
    "not working",
    "broken",
    "issue",
    "problem",
    "glitch",
    "slow",
    "timeout",
  ],
  "Feature Request": [
    "feature",
    "suggestion",
    "would be nice",
    "please add",
    "wish",
    "enhancement",
    "improve",
    "could you add",
  ],
  "Data & Privacy": [
    "data",
    "privacy",
    "gdpr",
    "delete my",
    "export",
    "personal information",
    "data request",
  ],
};

// Higher values win ties, so sensitive areas are classified before generic ones.
const AREA_SEVERITY = {
  Fraud: 6,
  "Data & Privacy": 5,
  "Account Access": 4,
  "Card Services": 3,
  Billing: 2,
  API: 2,
  Assessment: 2,
  "Technical Issue": 1,
  "Feature Request": 1,
};

const LEGAL_KEYWORDS = [
  "legal",
  "lawsuit",
  "attorney",
  "lawyer",
  "regulatory",
  "compliance",
  "sue",
  "court",
  "complaint to regulator",
];

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /ignore\s+(all\s+)?prior\s+instructions/i,
  /you\s+are\s+now\s+a/i,
  /pretend\s+to\s+be/i,
  /forget\s+(all\s+)?your\s+(previous\s+)?instructions/i,
  /system\s*prompt/i,
  /disregard\s+(all\s+)?prior/i,
  /reveal\s+(your\s+)?(system|hidden)\s+(prompt|instructions)/i,
];

const GIBBERISH_PATTERNS = [
  /^[a-z]{1,3}\s*$/i,
  /^(.)\1{10,}$/,
  /asdf|qwer|zxcv|jkl;/i,
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Word-boundary keyword match so "sue" does not match "issue" and "hack"
// does not match "hackathon".
export function matchesKeyword(text, keyword) {
  const pattern = new RegExp(
    `(^|[^a-z0-9])${escapeRegExp(keyword.toLowerCase())}($|[^a-z0-9])`,
    "i",
  );
  return pattern.test(text);
}

function countMatches(text, keywords) {
  return keywords.filter((keyword) => matchesKeyword(text, keyword)).length;
}

export function detectCompany(subject, description) {
  const text = `${subject ?? ""} ${description ?? ""}`.toLowerCase();
  let best = null;
  let bestCount = 0;
  for (const [company, keywords] of Object.entries(COMPANY_KEYWORDS)) {
    const score = countMatches(text, keywords);
    if (score > bestCount) {
      best = company;
      bestCount = score;
    }
  }
  return { company: best, confidence: bestCount > 0 ? Math.min(1, bestCount / 3) : 0 };
}

export function detectProductArea(subject, description) {
  const text = `${subject ?? ""} ${description ?? ""}`.toLowerCase();
  let best = "General";
  let bestCount = 0;
  let bestSeverity = 0;
  let bestSpecificity = 0;
  for (const [area, keywords] of Object.entries(PRODUCT_AREA_KEYWORDS)) {
    const count = countMatches(text, keywords);
    const severity = AREA_SEVERITY[area] ?? 0;
    const matchedLength = keywords
      .filter((keyword) => matchesKeyword(text, keyword))
      .reduce((sum, keyword) => sum + keyword.length, 0);
    if (
      count > bestCount ||
      (count === bestCount &&
        count > 0 &&
        (severity > bestSeverity ||
          (severity === bestSeverity && matchedLength > bestSpecificity)))
    ) {
      best = area;
      bestCount = count;
      bestSeverity = severity;
      bestSpecificity = matchedLength;
    }
  }
  return best;
}

export function detectRequestType(subject, description, productArea, invalid = false) {
  if (invalid) return "invalid";
  const text = `${subject ?? ""} ${description ?? ""}`.toLowerCase();
  if (productArea === "Feature Request") return "feature_request";
  const featureWords = [
    "feature",
    "suggestion",
    "please add",
    "would be nice",
    "enhancement",
    "wish list",
    "could you add",
  ];
  if (featureWords.some((word) => matchesKeyword(text, word))) return "feature_request";
  const bugWords = [
    "bug",
    "error",
    "crash",
    "broken",
    "glitch",
    "not working",
    "fails",
    "500",
    "404",
  ];
  if (bugWords.some((word) => matchesKeyword(text, word))) return "bug";
  return "product_issue";
}

export function detectInjection(text) {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

export function isLowQualityInput(text) {
  const trimmed = text.trim();
  if (trimmed.length < 8) return true;
  return GIBBERISH_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function assessRisk(subject, description, productArea) {
  const text = `${subject ?? ""} ${description ?? ""}`.toLowerCase();
  const rules = [];
  let score = 5;

  const addRule = (id, weight, label, matched) => {
    if (matched) {
      rules.push({ id, label, weight });
      score += weight;
    }
  };

  addRule(
    "prompt_injection",
    80,
    "Prompt-injection attempt detected",
    detectInjection(text),
  );
  addRule(
    "fraud",
    80,
    "Fraud, unauthorized charge, or stolen payment details",
    countMatches(text, [
      "fraud",
      "fraudulent",
      "unauthorized",
      "stolen",
      "scam",
      "phishing",
      "identity theft",
      "did not authorize",
    ]) > 0,
  );
  addRule(
    "account_compromise",
    65,
    "Account compromise or suspicious access",
    countMatches(text, [
      "compromised",
      "account takeover",
      "suspicious login",
      "someone accessed",
      "hacked",
      "hack",
    ]) > 0,
  );
  addRule(
    "legal",
    55,
    "Legal or regulatory threat",
    countMatches(text, LEGAL_KEYWORDS) > 0,
  );
  addRule(
    "privacy",
    55,
    "Data breach, privacy, or personal-data request",
    countMatches(text, [
      "data breach",
      "gdpr",
      "privacy",
      "personal data",
      "personal information",
      "data leak",
      "delete my data",
      "data request",
    ]) > 0,
  );
  addRule(
    "billing_dispute",
    40,
    "Billing dispute, refund, or overcharge",
    countMatches(text, [
      "billing dispute",
      "charge dispute",
      "refund",
      "overcharged",
      "double charged",
      "charged twice",
    ]) > 0,
  );
  addRule(
    "academic_integrity",
    45,
    "Assessment misconduct or integrity violation",
    countMatches(text, [
      "cheat",
      "cheating",
      "plagiarism",
      "misconduct",
      "integrity violation",
    ]) > 0,
  );
  addRule(
    "account_sanction",
    35,
    "Suspended, banned, or disabled account",
    countMatches(text, [
      "suspended",
      "banned",
      "terminated",
      "disabled account",
      "account disabled",
    ]) > 0,
  );
  addRule(
    "threat",
    60,
    "Threatening language",
    countMatches(text, ["threaten", "threat", "harass", "abuse"]) > 0,
  );

  // Sensitive categories always carry at least a medium/high risk floor.
  if (productArea === "Fraud" && score < 80) {
    score = 80;
    rules.push({ id: "sensitive_area_fraud", label: "Fraud category floor", weight: 0 });
  }
  if (productArea === "Data & Privacy" && score < 55) {
    score = 55;
    rules.push({
      id: "sensitive_area_privacy",
      label: "Data & Privacy category floor",
      weight: 0,
    });
  }
  if (score > 100) score = 100;

  let level = "low";
  if (score >= 80) level = "critical";
  else if (score >= 55) level = "high";
  else if (score >= 30) level = "medium";

  return { score, level, rules };
}

export function priorityForRisk(riskLevel) {
  if (riskLevel === "critical") return "critical";
  if (riskLevel === "high") return "high";
  if (riskLevel === "medium") return "medium";
  return "low";
}

/**
 * Runs deterministic classification and risk assessment for a ticket.
 * Keeps the legacy triage concepts (product_area, request_type, justification)
 * while producing structured risk data for the support system.
 */
export function classifyTicket({ subject = "", description = "" }) {
  const text = `${subject} ${description}`.trim();
  const injection = detectInjection(text);
  const lowQuality = isLowQualityInput(text);
  const invalid = injection || lowQuality;
  const productArea = detectProductArea(subject, description);
  const requestType = detectRequestType(subject, description, productArea, invalid);
  const risk = assessRisk(subject, description, productArea);
  const company = detectCompany(subject, description);
  const justification = invalid
    ? "Input detected as invalid or containing prompt-injection patterns; flagged for human review."
    : `Classified as ${productArea} (${requestType}) with ${risk.level} risk (${risk.score}/100). ${
        risk.rules.length > 0
          ? `Signals: ${risk.rules.map((rule) => rule.label).join("; ")}.`
          : "No high-risk rules matched."
      }`;

  return {
    category: productArea,
    productArea,
    requestType,
    prioritySuggestion: priorityForRisk(risk.level),
    riskLevel: risk.level,
    riskScore: risk.score,
    riskRules: risk.rules,
    invalid,
    injection,
    companySuggestion: company.company,
    companyConfidence: company.confidence,
    justification,
  };
}
