/*
 * DIMS — Demo Inventory Movement Management System
 * ADC deployment wrapper.
 *
 * This file exists so the walkthrough prototype can be hosted on Acme's
 * internal platform. It serves the built SPA from public/ and nothing else:
 * there is no application logic here, and there is deliberately no database.
 *
 * Sign-in is handled by Azure App Service Easy Auth, which authenticates the
 * request before it reaches this process. Do not add an authentication
 * library, and do not put any identity value in this repository.
 */

const path = require("path");
const express = require("express");

const app = express();
const PUBLIC_DIR = path.join(__dirname, "public");

function currentUser(req) {
  const name = req.headers["x-ms-client-principal-name"];
  if (!name) return null;
  let claims = [];
  const encoded = req.headers["x-ms-client-principal"];
  if (encoded) {
    try {
      claims = JSON.parse(Buffer.from(encoded, "base64").toString("utf8")).claims || [];
    } catch { /* malformed header - treat as no claims */ }
  }
  const claim = (t) => (claims.find((c) => c.typ === t) || {}).val || "";
  return { email: name, displayName: claim("name") || name };
}

function requireUser(req, res, next) {
  const user = currentUser(req);
  if (!user) {
    return res.status(401).json({ error: "Sign-in required.", loginUrl: "/.auth/login/aad" });
  }
  req.user = user;
  next();
}

app.get("/health", (req, res) => res.json({ status: "ok" }));

app.get("/api/me", (req, res) => {
  const user = currentUser(req);
  if (!user) {
    return res.json({ signedIn: false, loginUrl: "/.auth/login/aad" });
  }
  res.json({ signedIn: true, ...user, logoutUrl: "/.auth/logout" });
});

/*
 * The prototype carries its own seeded data and holds every change in browser
 * memory, so there is no server-side state to protect. requireUser is applied
 * to /api/session because that is the one route that reports who is signed in
 * to an authenticated caller.
 */
app.get("/api/session", requireUser, (req, res) => {
  res.json({ user: req.user, environment: "prototype", persistence: "none" });
});

app.use(express.static(PUBLIC_DIR));

app.get("*", (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

app.listen(process.env.PORT || 8080, "0.0.0.0");
