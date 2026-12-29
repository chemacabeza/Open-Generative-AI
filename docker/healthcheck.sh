#!/bin/sh
# Healthy means that the page and the server's own data both answer.
exec node -e '
const base = `http://127.0.0.1:${process.env.PORT || 4321}`;
const get = async (path) => { const r = await fetch(base + path, { signal: AbortSignal.timeout(6000) }); if (!r.ok) throw new Error(`${path} answered ${r.status}`); return r; };
(async () => {
  const [page, jobs, local] = await Promise.all([get("/").then((r) => r.text()), get("/api/jobs?limit=1").then((r) => r.json()), get("/api/local").then((r) => r.json())]);
  if (!page.includes("Open Generative AI")) throw new Error("the page is not the studio");
  if (typeof jobs.total !== "number" || !Array.isArray(local.devices)) throw new Error("unexpected answer");
})().then(() => process.exit(0), (error) => { console.error(error.message); process.exit(1); });
'
